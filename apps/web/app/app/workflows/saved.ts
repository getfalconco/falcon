/**
 * Workflows in the account, on the server. One row of `demo_workflows` for each, with the JSON of model.ts except for the
 * times it was on. Those are rows of `demo_workflow_times`, and only the database writes their moments, by its own clock
 * (supabase/migrations/20261229200000_demo_workflows.sql): asking its REST address without this file changes none either.
 *
 * The database lets nobody read or write another user's rows. The user is named here as well, so that a mistake there
 * does not show one.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { cannotConnect, missing } from "./flow";
import { openedBetween, shown } from "./follow";
import { readPeriodOnly, readWorkflow, type Flow, type Period, type Workflow } from "./model";
import { readQuestion } from "./run/answer";
import { isId, workText, type Refusal, type Reply, type Request, type Saved, type SavedEntry } from "./saving";

const TABLE = "demo_workflows";
const TIMES = "demo_workflow_times";

type Row = { id: string; data: unknown; revision: number };
type TimeRow = { workflow_id: string; version: number; since: string; until: string | null; shown: object | null };

const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} (${error.code})`);
const iso = (moment: string) => new Date(moment).toISOString();

/** The data API gives at most so many rows at once. */
const PAGE = 1000;
type Page = PromiseLike<{ data: unknown[] | null; error: { code?: string } | null }>;
async function every<T>(what: string, page: (from: number, to: number) => Page): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const { data, error } = await page(all.length, all.length + PAGE - 1);
    if (error || !data) throw failed(what, error ?? {});
    all.push(...(data as T[]));
    if (data.length < PAGE) return all;
  }
}

function timesOf(db: SupabaseClient, userId: string, id?: string) {
  return every<TimeRow>("read when workflows were on", (from, to) => {
    const all = db.from(TIMES).select("workflow_id, version, since, until, shown").eq("user_id", userId);
    return (id === undefined ? all : all.eq("workflow_id", id)).order("since").order("workflow_id").range(from, to);
  });
}

/** Its moments, and with them what was shown, as long as that can be read: a user can write there. */
function periodOf({ since, until, shown }: Pick<TimeRow, "since" | "until" | "shown">): Period {
  const moments = { since: iso(since), ...(until !== null && { until: iso(until) }) };
  return readPeriodOnly({ ...shown, until: undefined, ...moments }) ?? moments;
}

/** The workflow of a row with its times. Checked like any saved file: a user can write the row without the app. */
function entryOf({ id, data, revision }: Row, times: TimeRow[]): SavedEntry {
  const mine = times.filter((t) => t.workflow_id === id);
  const withTimes = (value: unknown) => {
    if (typeof value !== "object" || value === null) return value;
    const followed = mine.filter((t) => t.version === (value as { version?: unknown }).version).map(periodOf).filter((p) => p.until === undefined || openedBetween(p.since, p.until));
    return { ...value, followed: followed.length > 0 ? followed : undefined };
  };
  const { history } = data as { history?: unknown };
  const reading = readWorkflow(JSON.stringify({ ...(withTimes(data) as object), history: Array.isArray(history) ? history.map(withTimes) : history }), cannotConnect);
  if ("problem" in reading) return { id, ...reading };
  const { workflow } = reading;
  if (workflow.id !== id) return { id, problem: "Its id does not match the place it was saved in" };
  return { id, revision, workflow: workflow.on && missing(workflow.flow).length > 0 ? { ...workflow, on: false } : workflow };
}

/** All of a user's workflows, in the order they were made in. */
export async function loadWorkflows(db: SupabaseClient, userId: string): Promise<SavedEntry[]> {
  const [rows, times] = await Promise.all([
    every<Row & { user_id: string }>("read the workflows", (from, to) => db.from(TABLE).select("user_id, id, data, revision").eq("user_id", userId).order("id").range(from, to)),
    timesOf(db, userId),
  ]);
  if (rows.some((r) => r.user_id !== userId)) throw new Error("A workflow belongs to another user");
  return rows.map((row) => entryOf(row, times)).sort((a, b) => a.id.localeCompare(b.id, "en"));
}

/** One time a workflow was on: a version of it, from `since` to `until`, or until now. `hand`: it is no workflow but a trade by hand (../decisions/store.ts), with the user's own reason. */
export type Time = { workflow: string; /** Its latest name. */ name: string; deleted: boolean; version: number; flow: Flow; since: string; until?: string; hand?: { company: number; reason: string } };

/**
 * Every time any workflow of a user was on, the first one first, also of deleted workflows and earlier versions. This is
 * all that trades may be counted from: moments and boxes are the database's own and never change afterwards. A time in
 * which the market never opened is left out, and so is one whose boxes could not be counted.
 */
export async function loadTimes(db: SupabaseClient, userId: string): Promise<Time[]> {
  const [times, rows] = await Promise.all([
    every<FullTime & { user_id: string }>("read when workflows were on", (from, to) => db.from(TIMES).select("user_id, workflow_id, name, version, flow, since, until").eq("user_id", userId).order("since").order("workflow_id").range(from, to)),
    every<{ id: string }>("read the workflows", (from, to) => db.from(TABLE).select("id").eq("user_id", userId).order("id").range(from, to)),
  ]);
  if (times.some((t) => t.user_id !== userId)) throw new Error("A workflow belongs to another user");
  return timesFrom(times, rows.map((r) => r.id));
}

type FullTime = Omit<TimeRow, "shown"> & { name: string; flow: unknown };
/** The same from rows that were read already: the job that sends emails has them from a function of its own (lib/emails). `ids`: the workflows that are still there. */
export function timesFrom(times: FullTime[], ids: string[]): Time[] {
  const here = new Set(ids);
  return times.flatMap(({ workflow_id: workflow, name, version, flow, ...row }) => {
    const [since, until] = [iso(row.since), row.until === null ? undefined : iso(row.until)];
    const reading = readQuestion(JSON.stringify({ flow }));
    if ("problem" in reading || missing(reading.flow).length > 0 || (until !== undefined && !openedBetween(since, until))) return [];
    return [{ workflow, name, deleted: !here.has(workflow), version, flow: reading.flow, since, ...(until !== undefined && { until }) }];
  });
}

/** What a browser sent, read like a saved file, without the moments it says. Null: it is none. */
function readSent(value: unknown): Workflow | null {
  const reading = readWorkflow(JSON.stringify(value) ?? "", cannotConnect);
  if ("problem" in reading || !isId(reading.workflow.id)) return null;
  const { followed: _, ...w } = reading.workflow;
  return { ...w, on: w.on && missing(w.flow).length === 0, history: w.history.map(({ followed: _, ...h }) => h) };
}

const REFUSED: Record<string, Refusal> = { FAL01: "many", FAL02: "often", "23514": "long" };
const refusal = (what: string, error: { code?: string }): { problem: Refusal } => {
  const problem = REFUSED[error.code ?? ""];
  if (!problem) throw failed(what, error);
  return { problem };
};

async function rowOf(db: SupabaseClient, userId: string, id: string): Promise<Row | null> {
  const { data, error } = await db.from(TABLE).select("id, data, revision").eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw failed("read the workflow", error);
  return data;
}

/** What was saved, with the moments the database set. */
async function savedOf(db: SupabaseClient, userId: string, row: Row): Promise<Saved> {
  const entry = entryOf(row, await timesOf(db, userId, row.id));
  if ("problem" in entry) throw new Error(`The saved workflow cannot be read: ${entry.problem}`);
  return { workflow: entry.workflow, revision: entry.revision };
}

/** The account has another one than the one that was sent. The same work is no conflict: an answer got lost on its way. */
async function instead(db: SupabaseClient, userId: string, row: Row | null, sent: Workflow): Promise<Reply> {
  if (!row) return { newer: null };
  const saved = await savedOf(db, userId, row);
  return workText(saved.workflow) === workText(sent) ? { saved } : { newer: saved };
}

async function create(db: SupabaseClient, userId: string, sent: Workflow, now: string): Promise<Reply> {
  // Earlier versions come along from the browser it was made in, whose clock may have been ahead.
  const data = { ...sent, history: sent.history.map((h) => ({ ...h, until: h.until < now ? h.until : now })) };
  const { data: rows, error } = await db.from(TABLE).insert({ user_id: userId, id: sent.id, data }).select("revision");
  if (error?.code === "23505") return instead(db, userId, await rowOf(db, userId, sent.id), sent);
  if (error) return refusal("save the workflow", error);
  return { saved: await savedOf(db, userId, { id: sent.id, data, revision: rows[0].revision }) };
}

/** `base`: the revision the change was made from. Earlier versions stay as they were saved, and new ones end now. */
async function change(db: SupabaseClient, userId: string, sent: Workflow, base: number, now: string): Promise<Reply> {
  const row = await rowOf(db, userId, sent.id);
  if (!row || row.revision !== base) return instead(db, userId, row, sent);
  const before = readWorkflow(JSON.stringify(row.data), cannotConnect);
  const old = "workflow" in before ? before.workflow : null;
  if (old && (sent.version < old.version || old.history.some((h) => !sent.history.some((s) => s.version === h.version)))) return { problem: "wrong" };
  const data = { ...sent, history: sent.history.map((h) => old?.history.find((o) => o.version === h.version) ?? { ...h, until: now }) };
  const { data: rows, error } = await db.from(TABLE).update({ data }).eq("user_id", userId).eq("id", sent.id).eq("revision", base).select("revision");
  if (error) return refusal("save the workflow", error);
  // Somebody was faster between the two.
  if (rows.length === 0) return instead(db, userId, await rowOf(db, userId, sent.id), sent);
  return { saved: await savedOf(db, userId, { id: sent.id, data, revision: rows[0].revision }) };
}

/** As much as the database takes, with room for how it writes JSON. */
const MOST_SHOWN = 170_000;
/** What was shown, as it is saved: without the oldest corrections when all of them would be too much. */
export function fitting({ seen, corrected = [], done }: Period) {
  const data = () => ({ seen, ...(corrected.length > 0 && { corrected }), ...(done && { done }) });
  while (corrected.length > 0 && JSON.stringify(data()).length > MOST_SHOWN) corrected = corrected.slice(1);
  return data();
}

/** Notes what the page showed of a time on, and what was corrected since. Only words come of it: no result is ever read from here. */
async function note(db: SupabaseClient, userId: string, { id, since, asked, run }: Request & { do: "shown" }, now: string): Promise<Reply> {
  const { data: row, error } = await db.from(TIMES).select("since, until, shown").eq("user_id", userId).eq("workflow_id", id).eq("since", since).maybeSingle();
  if (error) throw failed("read what was shown", error);
  if (!row) return { ok: true };
  const was = periodOf(row);
  const seenOf = (seen: unknown) => (seen ? readPeriodOnly({ since: was.since, seen })?.seen : undefined);
  const [seen, then] = [seenOf(run.seen), seenOf(run.then)];
  // Another page has shown more meanwhile, so this one compared with something older.
  if (!seen || was.seen?.through !== asked) return { ok: true };
  const next = shown(was, { seen, then, done: run.done === true && was.until !== undefined ? true : undefined }, now);
  if (next === was) return { ok: true };
  const { error: unsaved } = await db.from(TIMES).update({ shown: fitting(next) }).eq("user_id", userId).eq("workflow_id", id).eq("since", since);
  if (unsaved) throw failed("save what was shown", unsaved);
  return { ok: true };
}

/** Does what a page asked for, or null when it is nothing that can be asked. Throws when the database does not answer. */
export async function act(db: SupabaseClient, userId: string, asked: unknown, now = new Date().toISOString()): Promise<Reply | null> {
  const request = (typeof asked === "object" && asked !== null ? asked : {}) as Partial<Request> & Record<string, unknown>;
  if (request.do === "create" || request.do === "save") {
    const sent = readSent(request.workflow);
    if (!sent) return { problem: "wrong" };
    if (request.do === "create") return create(db, userId, sent, now);
    return Number.isSafeInteger(request.base) ? change(db, userId, sent, request.base as number, now) : null;
  }
  if (typeof request.id !== "string" || !isId(request.id)) return null;
  if (request.do === "delete") {
    const { error } = await db.from(TABLE).delete().eq("user_id", userId).eq("id", request.id);
    if (error) throw failed("delete the workflow", error);
    return { ok: true };
  }
  const { since, run } = request as Partial<Request & { do: "shown" }>;
  if (request.do !== "shown" || typeof run !== "object" || run === null || !readPeriodOnly({ since })) return null;
  return note(db, userId, request as Request & { do: "shown" }, now);
}
