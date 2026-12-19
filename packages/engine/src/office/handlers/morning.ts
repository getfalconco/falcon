/**
 * The morning note (spec 7A), queue "morning": one job per member a day
 * (layer user, dedupe `morning|user:<id>|...|<day>`; the feed item's key is
 * `morning_note:<day>`), after the company layer has written the night's
 * documents.
 *
 * What goes in, all figures from code:
 *   - the member's portfolio lines: the Daily summary's facts for their own
 *     holdings (the period's move, the holdings that moved and why, what is
 *     coming up), worded by ONE model call in the member's language with
 *     every figure a placeholder code fills (the website's
 *     lib/today/portfolio-summary pipeline, given to this handler with
 *     setMorningSource; without it the note carries the office lines only);
 *   - the office's lines, in code's words: theses the member confirmed since
 *     the last note ("I saved your reason for MP and I'm now watching this:
 *     ..."), thesis checks that put a reason in question, and alerts held by
 *     quiet hours.
 *
 * The member's settings decide the rest: language, length (short: the
 * period, the two biggest holding stories and what is next; detailed:
 * everything), topics (macro keeps the market context, earnings keeps the
 * calendar), the delivery time (feed item `show_at`: the feed shows it from
 * then on) and the notification flag (channel "push"; the browser shows a
 * generic notification only when the member granted permission; no email).
 */

import { FACT_TOKEN, FactBook } from "../../fund/facts.ts";
import type { InputRef, Usage } from "../../fund/types.ts";
import type { OfficeConfig } from "../budget.ts";
import type { Db } from "../db.ts";
import { readDoc, renderDoc, reviewDoc, writeDraft } from "../docs.ts";
import { officeCodeCompliance } from "./compliance.ts";
import { postFeedItem } from "../feed.ts";
import { nyDay } from "../keys.ts";
import { enqueueJob, type JobHandler } from "../queue.ts";
import type { EnqueueOutcome } from "../types.ts";
import { finishRun, startRun } from "../runs.ts";
import type { OfficeDoc } from "../types.ts";
import { inQuietHours, memberMeta, morningDeliverAt, noteSettingsOf, type NoteLang, type NoteSettings } from "./notes.ts";

/* ------------------------------------------------------------------ the portfolio part */

export type PortfolioPart = { text: string; source?: string };
export type PortfolioLine = { key: string; kind: "perf" | "holding" | "next" | "context" | "quiet" | "rest" | "next_empty" | string; parts: PortfolioPart[]; ticker?: string; written: "model" | "template" | "code" };

/** The member's portfolio lines for the note, as the website's summary pipeline builds them. */
export type PortfolioNote = {
  lines: PortfolioLine[];
  /** When the figures were read. */
  asOf: string;
  tickers: string[];
  model: string | null;
  usage: Usage | null;
  inputs: InputRef[];
};

export type MorningSource = (x: { userId: string; settings: NoteSettings; nowMs: number; signal: AbortSignal }) => Promise<PortfolioNote | null>;

let source: MorningSource | null = null;

/** Gives the handler the portfolio part (the website sets it; tests set a fake). */
export function setMorningSource(fn: MorningSource | null): void {
  source = fn;
}

/* ------------------------------------------------------------------ choosing lines */

/** The portfolio lines a member's settings keep, in order. Pure. */
export function pickLines(lines: readonly PortfolioLine[], s: Pick<NoteSettings, "length" | "topics">): PortfolioLine[] {
  let holdings = 0;
  const short = s.length === "short";
  return lines.filter((l) => {
    if (l.kind === "perf" || l.kind === "quiet") return true;
    if (l.kind === "holding") return !short || ++holdings <= 2;
    if (l.kind === "rest") return !short;
    if (l.kind === "context") return s.topics.includes("macro");
    if (l.kind === "next" || l.kind === "next_empty") return s.topics.includes("earnings");
    return !short;
  });
}

/** A line's text with every figure-bearing part made a fact ({F3}); code's parts only, the model never wrote a digit. Pure. */
export function tokenizeLine(line: PortfolioLine, book: FactBook, asOf: string): string {
  return line.parts
    .map((p) => (p.source || /\d/.test(p.text) ? `{${book.add(line.ticker ? `${line.ticker} ${line.kind}` : line.kind, p.text.trim(), "text", p.source ?? "Falcon code (Daily summary)", asOf)}}${/\s$/.test(p.text) ? " " : ""}` : p.text))
    .join("")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Moves a document's cited facts into the note's book and rewrites its tokens. Pure. */
export function carryFacts(text: string, d: Pick<OfficeDoc, "facts">, book: FactBook): string {
  return text.replace(FACT_TOKEN, (m, id: string) => {
    const f = d.facts.find((x) => x.id === id);
    return f ? `{${book.add(f.label, f.value, f.unit, f.source, f.asOf)}}` : m;
  });
}

const WORDS = {
  en: {
    title: "Morning note",
    saved: (t: string, rule: string) => `I saved your reason for ${t} and I'm now watching this: ${rule}.`,
    savedNoRule: (t: string) => `I saved your reason for ${t}.`,
    held: "While your quiet hours were on:",
    empty: "Nothing new on your holdings overnight.",
  },
  tr: {
    title: "Sabah notu",
    saved: (t: string, rule: string) => `${t} için nedenini kaydettim, artık şunu izliyorum: ${rule}.`,
    savedNoRule: (t: string) => `${t} için nedenini kaydettim.`,
    held: "Sessiz saatlerin sırasında:",
    empty: "Gece boyunca hisselerinde yeni bir şey yok.",
  },
} satisfies Record<NoteLang, unknown>;

export type OfficeLines = { theses: { ticker: string; rule: string | null; at: string }[]; checks: OfficeDoc[]; held: OfficeDoc[] };

/** What the office did for the member since `since`: confirmed theses, checks that question a reason, alerts held by quiet hours. */
export async function officeLinesSince(db: Db, userId: string, since: string): Promise<OfficeLines> {
  const t = await db.query<{ ticker: string; sell_rule: string | null; at: string }>(
    "select ticker, sell_rule, to_char(coalesce(confirmed_at, created_at) at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') as at from public.user_theses where user_id = $1 and status = 'active' and coalesce(confirmed_at, created_at) > $2::timestamptz order by ticker",
    [userId, since],
  );
  const docs = await db.query<{ id: string }>(
    `select id from public.office_docs where user_id = $1 and status = 'cleared' and created_at > $2::timestamptz
       and ((kind = 'thesis_check' and body->>'state' in ('at_risk', 'broken')) or (kind = 'alert' and (body->>'held')::boolean is true))
     order by created_at limit 8`,
    [userId, since],
  );
  const read = (await Promise.all(docs.rows.map((r) => readDoc(db, r.id, { userId, system: false }, 0)))).flatMap((x) => (x ? [x.doc] : []));
  return { theses: t.rows.map((r) => ({ ticker: r.ticker, rule: r.sell_rule, at: r.at })), checks: read.filter((d) => d.kind === "thesis_check"), held: read.filter((d) => d.kind === "alert") };
}

export type NoteDraft = { title: string; text: string; facts: FactBook["facts"]; inputs: string[]; sourceTexts: string[]; tickers: string[] };

/** The note's text (paragraphs, figures as {F3}) and facts from the portfolio part and the office's lines. Pure. */
export function composeNote(lang: NoteLang, settings: Pick<NoteSettings, "length" | "topics">, portfolio: PortfolioNote | null, office: OfficeLines, nowIso: string): NoteDraft {
  const w = WORDS[lang];
  const book = new FactBook();
  const paragraphs: string[] = [];
  const inputs: string[] = [];
  const sourceTexts: string[] = [];
  for (const t of office.theses) {
    if (t.rule) paragraphs.push(w.saved(t.ticker, `{${book.add(`${t.ticker} rule`, t.rule, "text", "your confirmed rule", t.at)}}`));
    else paragraphs.push(w.savedNoRule(t.ticker));
  }
  for (const d of office.checks) {
    paragraphs.push(`${carryFacts(d.title, d, book)}. ${carryFacts(d.summary, d, book)}`.replace(/\.\./g, "."));
    inputs.push(d.id);
  }
  const lines = portfolio ? pickLines(portfolio.lines, settings) : [];
  for (const l of lines) {
    const text = tokenizeLine(l, book, portfolio!.asOf);
    if (text) paragraphs.push(text);
  }
  for (const d of office.held) {
    const text = typeof d.body.text === "string" ? d.body.text : d.summary;
    paragraphs.push(`${w.held} ${carryFacts(text, d, book)}`);
    sourceTexts.push(text);
    inputs.push(d.id);
  }
  if (!paragraphs.length) paragraphs.push(w.empty);
  void nowIso;
  return { title: w.title, text: paragraphs.join("\n\n"), facts: book.facts, inputs, sourceTexts, tickers: portfolio?.tickers ?? [] };
}

/* ------------------------------------------------------------------ enqueue and run */

/** Queues today's note for one member (source "schedule" is refused while OFFICE_SCHEDULES is off; an admin run uses "user"). */
export async function enqueueMorningNote(db: Db, userId: string, config: OfficeConfig, o: { source?: "schedule" | "user"; deliverNow?: boolean; day?: string } = {}): Promise<EnqueueOutcome> {
  return enqueueJob(db, { queue: "morning", source: o.source ?? "schedule", layer: "user", userId, day: o.day, payload: { deliverNow: o.deliverNow === true } }, { config });
}

export const morningHandler: JobHandler = {
  queue: "morning",
  async step({ db, job, signal }) {
    const userId = job.userId;
    if (!userId) return { kind: "fail", error: "a morning note needs its member", retryable: false };
    const day = job.day || nyDay(Date.now());
    const key = `morning_note:${day}`;
    // Safe to repeat: today's note already posted (or written by this job) is the result.
    const posted = await db.query<{ doc_id: string | null }>("select doc_id from public.feed_items where user_id = $1 and dedupe_key = $2", [userId, key]);
    if (posted.rows[0]) return { kind: "done", resultDocId: posted.rows[0].doc_id };
    const meta = await memberMeta(db, userId);
    if (!meta) return { kind: "fail", error: "member not found", retryable: false };
    const settings = noteSettingsOf(meta);
    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const last = await db.query<{ at: string | null }>("select to_char(max(show_at) at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') as at from public.feed_items where user_id = $1 and kind = 'morning_note'", [userId]);
    const since = last.rows[0]?.at ?? new Date(nowMs - 3 * 86_400_000).toISOString();
    const run = await startRun(db, { agent: "falcon_morning_note", layer: "face", trigger: job.source === "schedule" ? "schedule" : "system", userId, jobId: job.id, inputs: [{ kind: "doc", id: `member_settings:${day}`, label: "the member's note settings", asOf: startedAt }] });
    let portfolio: PortfolioNote | null = null;
    try {
      portfolio = source ? await source({ userId, settings, nowMs, signal }) : null;
      const office = await officeLinesSince(db, userId, since);
      const note = composeNote(settings.language, settings, portfolio, office, startedAt);
      const draft = await writeDraft(db, {
        kind: "morning_note",
        scope: "user",
        userId,
        tickers: note.tickers,
        inputs: note.inputs,
        facts: note.facts,
        title: note.title,
        summary: note.text.split("\n\n")[0] ?? "",
        body: { text: note.text, language: settings.language, length: settings.length, written: portfolio?.model ? "model" : "template" },
        agent: "falcon_morning_note",
        runId: run.id,
        jobId: job.id,
        costUsd: portfolio?.usage?.costUsd ?? 0,
        day,
        knownAt: portfolio?.asOf && Date.parse(portfolio.asOf) <= nowMs ? portfolio.asOf : startedAt,
      });
      const { doc, verdict } = await reviewDoc(db, draft, new Date(Date.now()).toISOString(), officeCodeCompliance(), note.sourceTexts);
      await finishRun(db, run.id, { status: doc.status === "cleared" ? "ok" : "failed", model: portfolio?.model ?? null, usage: portfolio?.usage ?? undefined, inputs: portfolio?.inputs ?? [], notes: [`lines ${note.text.split("\n\n").length}`, `facts ${note.facts.length}`], error: doc.status === "cleared" ? null : verdict.issues.map((i) => i.detail).join("; ").slice(0, 400) });
      if (doc.status !== "cleared") return { kind: "fail", error: "the morning note was blocked by compliance", retryable: false, costUsd: portfolio?.usage?.costUsd ?? 0 };
      const showAt = job.payload.deliverNow === true ? new Date().toISOString() : morningDeliverAt(nowMs, settings);
      const shown = renderDoc(doc);
      await postFeedItem(db, {
        userId,
        kind: "morning_note",
        title: shown.title,
        body: typeof shown.body.text === "string" ? shown.body.text : shown.summary,
        data: { notify: settings.channels.includes("push") && !inQuietHours(Date.parse(showAt), settings), language: settings.language },
        docId: doc.id,
        jobId: job.id,
        dedupeKey: key,
        showAt,
      });
      return { kind: "done", resultDocId: doc.id, docIds: [doc.id], costUsd: portfolio?.usage?.costUsd ?? 0 };
    } catch (err) {
      await finishRun(db, run.id, { status: "failed", model: portfolio?.model ?? null, usage: portfolio?.usage ?? undefined, error: err instanceof Error ? err.message : String(err) }).catch(() => undefined);
      throw err;
    }
  },
};
