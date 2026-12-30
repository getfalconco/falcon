/**
 * Trades by hand in the account, on the server: rows of `demo_decisions` and `demo_decision_notes`. Every moment is the
 * database's, and it lets nobody change what was decided and why, read another user's rows or write there. The user is
 * named here as well, so that a mistake there does not show one. The reason is the user's own text: no error, log or
 * message ever carries it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Query } from "@/lib/falcon/db";
import { titleOf } from "../events/plain-words";
import { secPage } from "../events/types";
import type { Time } from "../workflows/saved";
import type { Answer, Decision, Wish, Wrong } from "./decision";

const TABLE = "demo_decisions";
const NOTES = "demo_decision_notes";
/** What the data API and the database say while the migration has not run. */
const NOT_THERE = ["PGRST205", "42P01"];
const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} (${error.code})`);
const iso = (moment: string) => new Date(moment).toISOString();
const orNull = (moment: string | null) => moment && iso(moment);

/** Whether the tables are there. */
export async function areThere(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from(TABLE).select("id").limit(1);
  if (error && !NOT_THERE.includes(error.code)) throw failed("look for the decisions", error);
  return !error;
}

type Row = { id: string; user_id: string; cik: number; side: "buy" | "short"; size: number; days: number; reason: string; wrong_kind: Wrong["kind"] | null; wrong_value: number | null; accession: string | null; decided_at: string; taken_back_at: string | null; closed_at: string | null; answer: Answer | null; answered_at: string | null };
type NoteRow = { user_id: string; decision: string; body: string; written_at: string };

/** The data API gives at most so many rows at once. */
const PAGE = 1000;
type Page = PromiseLike<{ data: unknown[] | null; error: { code: string } | null }>;
/** Null while the table is not there. */
async function every<T extends { user_id: string }>(userId: string, page: (from: number, to: number) => Page): Promise<T[] | null> {
  const all: T[] = [];
  for (;;) {
    const { data, error } = await page(all.length, all.length + PAGE - 1);
    if (error && NOT_THERE.includes(error.code)) return null;
    if (error || !data) throw failed("read the decisions", error ?? {});
    all.push(...(data as T[]));
    if (data.length < PAGE) break;
  }
  if (all.some((row) => row.user_id !== userId)) throw new Error("A decision belongs to another user");
  return all;
}

/** All of a user's decisions, the first one first, or null while the tables are not there: then the pages show nothing about them. */
export async function loadDecisions(db: SupabaseClient, userId: string): Promise<Decision[] | null> {
  const [rows, notes] = await Promise.all([
    every<Row>(userId, (from, to) => db.from(TABLE).select("id, user_id, cik, side, size, days, reason, wrong_kind, wrong_value, accession, decided_at, taken_back_at, closed_at, answer, answered_at").eq("user_id", userId).order("decided_at").order("id").range(from, to)),
    every<NoteRow>(userId, (from, to) => db.from(NOTES).select("user_id, decision, body, written_at").eq("user_id", userId).order("written_at").order("id").range(from, to)),
  ]);
  return (
    rows &&
    rows.map((r) => ({
      ...{ id: r.id, cik: String(r.cik), side: r.side, size: Number(r.size), days: r.days, reason: r.reason, accession: r.accession },
      wrong: r.wrong_kind === null ? null : r.wrong_kind === "price" ? { kind: r.wrong_kind, percent: Number(r.wrong_value) } : { kind: r.wrong_kind },
      ...{ decidedAt: iso(r.decided_at), takenBackAt: orNull(r.taken_back_at), closedAt: orNull(r.closed_at), answer: r.answer, answeredAt: orNull(r.answered_at) },
      notes: (notes ?? []).filter((n) => n.decision === r.id).map((n) => ({ text: n.body, at: iso(n.written_at) })),
    }))
  );
}

/** Why the database refused a new row. */
const REFUSED: Record<string, string> = {
  FAL04: "There is no room for more than 1,000 decisions.",
  FAL05: "You made 20 decisions in the last 24 hours. Try again later.",
  FAL06: "There is no room for more than 20 notes under one decision.",
  "23503": "There is no such decision.",
};
const refusalOf = (what: string, error: { code: string }) => {
  if (!REFUSED[error.code]) throw failed(what, error);
  return REFUSED[error.code];
};

/** Keeps a decision, at the database's moment. The words of the problem when it was refused. */
export async function decide(db: SupabaseClient, { cik, side, size, days, reason, wrong, accession }: Wish): Promise<string | null> {
  const { error } = await db.from(TABLE).insert({ cik: Number(cik), side, size, days, reason, wrong_kind: wrong?.kind ?? null, wrong_value: wrong?.kind === "price" ? wrong.percent : null, accession });
  return error && refusalOf("keep a decision", error);
}

export async function addNote(db: SupabaseClient, decision: string, body: string): Promise<string | null> {
  const { error } = await db.from(NOTES).insert({ decision, body });
  return error && refusalOf("keep a note", error);
}

const CALLS = { back: "take_back_demo_decision", close: "close_demo_decision", answer: "answer_demo_decision" } as const;
/** What can still be done with a decision. False: the database did not do it, for it is too late or too early, or it was done before. */
export async function act(db: SupabaseClient, what: keyof typeof CALLS, decision: string, held?: Answer): Promise<boolean> {
  const { data, error } = await db.rpc(CALLS[what], { decision, ...(held && { held }) });
  if (error) throw failed("change a decision", error);
  return data === true;
}

/** The name and the last ticker of these companies, by SEC's numbers. */
export async function readNames(query: Query, ciks: string[]): Promise<Map<string, { name: string; ticker: string }>> {
  if (ciks.length === 0) return new Map();
  const rows = await query<{ cik: string; name: string; ticker: string }>("select c.cik::text as cik, c.name, coalesce(c.ticker, c.ticker_history -> -1 ->> 'ticker', '') as ticker from falcon.companies c where c.cik = any($1::bigint[])", [ciks]);
  return new Map(rows.map(({ cik, name, ticker }) => [cik, { name, ticker }]));
}

export type Filed = { cik: string; title: string; day: string; url: string | null };
/** The filings that decisions were made on, with the title that the Events page gives them. */
export async function readFilings(query: Query, accessions: string[]): Promise<Map<string, Filed>> {
  if (accessions.length === 0) return new Map();
  const rows = await query<Parameters<typeof titleOf>[0] & { accession: string; cik: string; url: string; day: string }>(
    "select t.accession, t.cik::text as cik, t.type, t.form, t.items, t.evidence, t.url, (t.accepted_at at time zone 'America/New_York')::date::text as day from falcon.events t where t.accession = any($1::text[])",
    [accessions],
  );
  return new Map(rows.map((r) => [r.accession, { cik: r.cik, title: titleOf(r), day: r.day, url: secPage(r.url) }]));
}

/**
 * All that trades: the times the workflows were on and the decisions, the first one first. A decision that was taken
 * back is no trade, and one in a company without prices cannot be counted.
 */
export function withDecisions(times: Time[], decisions: Omit<Decision, "wrong" | "accession" | "answer" | "answeredAt" | "notes">[], placeOf: (cik: string) => number): Time[] {
  const byHand = decisions.flatMap((d): Time[] => {
    const company = placeOf(d.cik);
    if (d.takenBackAt !== null || company < 0) return [];
    const flow = { boxes: [{ id: "trade", kind: "action" as const, do: d.side, size: d.size, days: d.days, lossLimit: null }], lines: [] };
    return [{ workflow: d.id, name: "You", deleted: false, version: 1, flow, since: d.decidedAt, ...(d.closedAt !== null && { until: d.closedAt }), hand: { company, reason: d.reason } }];
  });
  // Stable: workflows first at the same moment.
  return [...times, ...byHand].sort((a, b) => a.since.localeCompare(b.since));
}
