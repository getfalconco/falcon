/** What the route does once it knows who asks: reads the question strictly, and counts within limits. */
import { isAppHost } from "@/lib/app-host";
import { isLocalApp } from "@/lib/auth/paths";
import { MOST, counting, settledDays, type Entry, type Part, type Priced, type Run } from "../evidence";
import { cannotConnect } from "../flow";
import { asShown, seenAsShown } from "../follow";
import { isDay, isMoment, readFlowOnly, type Flow, type Results } from "../model";
import type { RealPack } from "../pack-files";

/** The largest flow anybody draws is far below these. Notes are the only long text in one. */
export const MOST_BYTES = 60_000;
const MOST_BOXES = 60;
const MOST_LINES = 200;
const MOST_RULES = 20;
/** A count that takes longer is given up. */
export const LONGEST = 20_000;
/** One person's counts at the same time. The list asks for two at once. */
export const AT_ONCE = 2;
/** Everybody's together in one process. More of them only make all of them slower; the page asks again by itself. */
export const ALL_AT_ONCE = 8;

/**
 * A flow alone is counted on all days. `before`: only up to that moment. `since`: what it did from that moment on, up to
 * `until` if it was turned off. `shown`: also what it had done by the close of that day, to compare with.
 */
export type Question = { flow: Flow; before?: string; since?: string; until?: string; shown?: string };

/** Two clocks may differ by so much. */
const AHEAD = 5 * 60_000;

/** The words of the first problem, for a program that sent it: the page itself never sends a wrong one. */
export function readQuestion(text: string, now = Date.now()): Question | { problem: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { problem: "It is not complete JSON" };
  }
  const { flow, before, since, until, shown } = (value ?? {}) as { flow?: { boxes?: unknown; lines?: unknown }; before?: unknown; since?: unknown; until?: unknown; shown?: unknown };
  // Before the reader compares every line with all others.
  const long = (list: unknown, most: number) => Array.isArray(list) && list.length > most;
  if (long(flow?.boxes, MOST_BOXES) || long(flow?.lines, MOST_LINES)) return { problem: `It has more than ${MOST_BOXES} boxes or ${MOST_LINES} lines` };
  const reading = readFlowOnly(flow, cannotConnect);
  if ("flow" in reading && reading.flow.boxes.some((b) => b.kind === "condition" && b.rules.length > MOST_RULES)) return { problem: `A box has more than ${MOST_RULES} rules` };
  if ("problem" in reading) return reading;
  const past = (moment: unknown): moment is string | undefined => moment === undefined || (isMoment(moment) && Date.parse(moment) <= now + AHEAD);
  if (!past(before) || !past(since) || !past(until)) return { problem: "It names a moment that has not been" };
  if (shown !== undefined && !isDay(shown)) return { problem: "What was shown is not a day" };
  if (since === undefined ? until !== undefined || shown !== undefined : before !== undefined) return { problem: "These moments do not go together" };
  return { ...reading, ...(before && { before }), ...(since && { since }), ...(until && { until }), ...(shown && { shown }) };
}

/** Thrown when nobody waits for the answer any more, or it took too long. */
export class Stopped extends Error {
  constructor(readonly late: boolean) {
    super(late ? "It took too long" : "Nobody waits for it");
  }
}

/** So long the server works on a count before it looks after everything else. */
const TURN = 12;

/** The part of the time that was asked for. */
export const partOf = ({ before, since, until }: Omit<Question, "flow">, flow: Flow, pack: RealPack): Part =>
  since === undefined ? (before === undefined ? {} : { before: Date.parse(before) }) : { after: Date.parse(since), to: settledDays(flow, pack), ...(until !== undefined && { until: Date.parse(until) }) };

/** Counts what was asked. All of it together has to be done in time. */
export async function count({ flow, shown, ...moments }: Question, pack: RealPack, signal: AbortSignal, longest = LONGEST): Promise<Run<Priced>> {
  const started = performance.now();
  const counted = async (part: Part, most = MOST) => (await inTurns(counting(flow, pack, most, part), started, signal, longest)).run;
  const part = partOf(moments, flow, pack);
  const { to } = part;
  const run = await counted(part);
  const days = pack.days.indexOf(shown ?? "") + 1;
  if (to === undefined || days === 0 || days > to) return run;
  const { seen } = days === to ? run : await counted({ ...part, to: days }, { trades: 0, others: 0, stopped: 0 });
  return seen ? { ...run, then: seen } : run;
}

/** In short turns, so that the server goes on answering, and stops as soon as the signal says so. */
export async function inTurns<T>(work: Generator<void, T>, started: number, signal: AbortSignal, longest: number): Promise<T> {
  for (;;) {
    const turn = performance.now();
    while (performance.now() - turn < TURN) {
      const { done, value } = work.next();
      if (done) return value;
    }
    await new Promise((resolve) => setImmediate(resolve));
    if (signal.aborted) throw new Stopped(false);
    if (performance.now() - started > longest) throw new Stopped(true);
  }
}

/**
 * What of a count may leave the server: no price, no number of shares and no amount they follow from. Results go as exact
 * as the page shows them, for the exact quotient of two prices tells both of them.
 */
export function sent(run: Run<Priced>): Run {
  const entry = ({ trade: t, ...rest }: Entry<Priced>): Entry =>
    t ? { ...rest, trade: { opened: t.opened, ...(t.closed && { closed: t.closed }), profit: Math.round(t.profit), result: asShown(t.result), similar: asShown(t.similar) } } : rest;
  const results = (r: Results): Results => ({ ...r, result: asShown(r.result), against: asShown(r.against) });
  return {
    ...run,
    boxes: Object.fromEntries(Object.entries(run.boxes).map(([id, count]) => [id, { ...count, results: results(count.results) }])),
    entries: run.entries.map(entry),
    total: results(run.total),
    portfolioReturn: asShown(run.portfolioReturn),
    maxDrawdown: asShown(run.maxDrawdown),
    ways: run.ways.map((way) => ({ ...way, steps: way.steps.map(({ entry: e, ...step }) => (e ? { ...step, entry: entry(e) } : step)) })),
    ...(run.seen && { seen: seenAsShown(run.seen) }),
    ...(run.then && { then: seenAsShown(run.then) }),
  };
}

/** The latest answers, as they were sent: the list asks for the same ones on every visit. They hold nothing of a person. */
const answers = new Map<string, string>();
const KEPT = 40;

/** The answer as JSON, from before if this very question was answered on this data. */
export async function answer({ flow, ...moments }: Question, pack: RealPack, signal: AbortSignal): Promise<string> {
  const what: Question = { flow: { boxes: flow.boxes.filter((b) => b.kind !== "note").map(({ at: _, ...box }) => box), lines: flow.lines }, ...moments };
  const key = `${pack.built} ${pack.recorded.length} ${JSON.stringify(what)}`;
  const text = answers.get(key) ?? JSON.stringify(sent(await count(what, pack, signal)));
  answers.delete(key);
  answers.set(key, text);
  if (answers.size > KEPT) answers.delete(answers.keys().next().value!);
  return text;
}

// The Portfolio page counts as well and is built apart, so the line is kept for the whole process, like the pack (pack-files.ts).
const running = ((globalThis as { falconLine?: Map<string, number> }).falconLine ??= new Map());
/** Runs `work` unless this person, or everybody together, already has as many as allowed. */
export async function inLine<T>(person: string, work: () => Promise<T>): Promise<T | null> {
  const now = running.get(person) ?? 0;
  const all = [...running.values()].reduce((sum, n) => sum + n, 0);
  if (now >= AT_ONCE || all >= ALL_AT_ONCE) return null;
  running.set(person, now + 1);
  try {
    return await work();
  } finally {
    const left = running.get(person)! - 1;
    if (left > 0) running.set(person, left);
    else running.delete(person);
  }
}

/** The body as text, or null as soon as it is longer than allowed. */
export async function readBody(request: Request, most = MOST_BYTES): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > most) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Whether a request comes from a page of the app itself. A browser always says where a POST comes from. */
export function fromApp(headers: Pick<Headers, "get">, host: string | null): boolean {
  const origin = headers.get("origin");
  if (!origin || !host || !URL.canParse(origin)) return false;
  const { host: from, protocol } = new URL(origin);
  return from === host.toLowerCase() && isAppHost(host) && (protocol === "https:" || isLocalApp(host));
}
