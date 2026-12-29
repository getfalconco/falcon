/**
 * "Why did it not buy?": what became of every signal of a workflow, noted down while it is counted (`follower` in
 * evidence.ts). Nothing is worked out here: each reason comes from the very place that stopped the event.
 *
 * - A signal is an event the workflow starts from, once for each workflow, however many boxes it comes to. One from
 *   before the workflow was turned on, or after it was turned off, is none.
 * - Each signal is one of three: it led to a trade, it was stopped, or it still waits for an open to come. So those that
 *   are decided are always trades plus stopped ones.
 * - Where an event goes several ways, a trade on one of them counts, and otherwise the last thing that stopped it. A
 *   notice or a "close" only counts when nothing else happened, for both open nothing.
 */
import type { StopCode } from "./account";
import { isTrade, type Box, type Flow, type Output, type Rule, type TradeBox } from "./model";
import { inTime, type Happening } from "./pack";

/** The account's own rules, and what the boxes stop. "rule": a condition not met, "data": one that cannot be decided. */
export type Why = StopCode | "rule" | "data" | "top" | "once" | "both" | "notice" | "close" | "end";

/** So many of each reason can be listed, the newest. All of them are counted. */
export const LISTED = 1_000;
/** So many of each are compared with the trades, spread evenly over the time. */
export const COMPARED = 1_500;

/** A trade that was made, or would have been: what it was to be, and the open it was for. */
export type Case = { company: number; box: TradeBox; day: number };
/** One that was stopped, and the words for it. `plain`: without what was measured on prices, for whoever may not see that. */
export type Stopped = { h: Happening; say: () => string; plain?: () => string; /** The number of the workflow that had the stock, when it was another one. */ holder?: number };
/** `box` and `rules`: what stopped them. For the rules of the account there is none. */
export type Reason = { why: Why; box?: Box; rules?: Rule[]; count: number; /** Oldest first. */ newest: Stopped[]; cases: Case[] };

/** What came of all signals that are decided. `again`: trades beyond the first of one signal. `waiting` ones are not among the signals. */
export type Stops = { signals: number; trades: number; again: number; waiting: number; /** The most frequent first. */ reasons: Reason[]; /** Of the trades. */ cases: Case[] };

type Of = Pick<Reason, "why" | "box" | "rules"> & { recent: Stop[] };
type Stop = { h: Happening; /** Gone when it is too old to be listed. */ said?: Omit<Stopped, "h">; of: Of; then: Case | null };
/** 3: it traded. 2: it waits. 1: something stopped it. 0: it was only a notice or a "close". */
type Fate = { rank: 0 | 1 | 2 | 3; stop?: Stop };

/** Every so many, so that no more than `most` are left. */
export const spread = <T>(all: T[], most: number) => (all.length <= most ? all : Array.from({ length: most }, (_, i) => all[Math.floor((i * all.length) / most)]));

export const OFF = "It was turned off before that open";

export class Tally {
  /** Null: it is still on its way. */
  private readonly fates = new Map<Happening, Fate | null>();
  private readonly reasons = new Map<string, Of>();
  private readonly nexts = new Map<string, { box: TradeBox; wait: number } | null>();
  private readonly traded: Case[] = [];
  private again = 0;

  constructor(
    private readonly flow: Flow,
    private readonly until = Infinity,
  ) {}

  signal(h: Happening) {
    if (h.at <= this.until && !this.fates.has(h)) this.fates.set(h, null);
  }

  /** What an event that a box stopped would have opened, when that can only be one thing. */
  private next(box: Box, output?: Output): { box: TradeBox; wait: number } | null {
    if (isTrade(box)) return { box, wait: 0 };
    const key = `${box.id} ${output ?? ""}`;
    let next = this.nexts.get(key);
    if (next !== undefined) return next;
    const ways = this.flow.lines
      .filter((l) => l.from === box.id && (output === undefined || l.output === output))
      .map((l) => this.flow.boxes.find((b) => b.id === l.to)!)
      // A notice or a "close" opens nothing, so it is no other way.
      .filter((b) => b.kind !== "action" || isTrade(b))
      .map((b) => ({ then: this.next(b), wait: b.kind === "logic" && b.do === "wait" ? b.days : 0 }))
      .map(({ then, wait }) => then && { box: then.box, wait: then.wait + wait });
    const first = ways[0] ?? null;
    next = ways.every((w) => w && first && w.wait === first.wait && w.box.do === first.box.do && w.box.days === first.box.days) ? first : null;
    this.nexts.set(key, next);
    return next;
  }

  private reason(why: Why, box?: Box, rules?: Rule[]): Of {
    const key = `${why} ${box?.id ?? ""} ${JSON.stringify(rules ?? "")}`;
    let of = this.reasons.get(key);
    if (!of) this.reasons.set(key, (of = { why, ...(box && { box }), ...(rules && { rules }), recent: [] }));
    return of;
  }

  /** `rules`: those of the box that stopped it. `holder`: see Stopped. `output`: the way it would have had to go, at a split. */
  stop(h: Happening, day: number, why: Why, box: Box, say: () => string, { rules, plain, holder, output }: { rules?: Rule[]; plain?: () => string; holder?: number; output?: Output } = {}) {
    const fate = this.fates.get(h);
    if (fate === undefined) return;
    const rank = why === "notice" || why === "close" ? 0 : 1;
    if (fate && fate.rank > rank) return;
    const of = this.reason(why, isTrade(box) || why === "off" ? undefined : box, rules);
    const next = this.next(box, output);
    const stop: Stop = { h, said: { say, plain, holder }, of, then: next && { company: h.company, box: next.box, day: day + next.wait } };
    this.fates.set(h, { rank, stop });
    // Else the words of hundreds of thousands would be kept.
    if (of.recent.push(stop) > 2 * LISTED) for (const old of of.recent.splice(0, LISTED)) old.said = undefined;
  }

  trade(h: Happening, day: number, box: TradeBox) {
    if (this.fates.get(h)?.rank === 3) this.again++;
    this.fates.set(h, { rank: 3 });
    this.traded.push({ company: h.company, box, day });
  }

  wait(h: Happening) {
    const fate = this.fates.get(h);
    if (fate === null || (fate && fate.rank < 3)) this.fates.set(h, { rank: 2 });
  }

  /** After the last day. `off`: it was turned off before the open that comes next, so nothing waits any more. */
  end(off: boolean): Stops {
    let [trades, waiting] = [0, 0];
    const stopped = new Map<Of, Stop[]>();
    for (const [h, fate] of this.fates) {
      if (fate?.rank === 3) trades++;
      else if (!fate?.stop && !off) waiting++;
      else {
        const stop = fate?.stop ?? { h, said: { say: () => OFF }, of: this.reason("off"), then: null };
        const all = stopped.get(stop.of);
        if (all) all.push(stop);
        else stopped.set(stop.of, [stop]);
      }
    }
    const reasons = [...stopped].map(([{ recent: _, ...of }, all]): Reason => {
      all.sort((a, b) => inTime(a.h, b.h));
      return { ...of, count: all.length, newest: all.slice(-LISTED).flatMap(({ h, said }) => (said ? [{ h, ...said }] : [])), cases: spread(all.flatMap((s) => s.then ?? []), COMPARED) };
    });
    return { signals: this.fates.size - waiting, trades, again: this.again, waiting, reasons: reasons.sort((a, b) => b.count - a.count), cases: spread(this.traded, COMPARED) };
  }
}
