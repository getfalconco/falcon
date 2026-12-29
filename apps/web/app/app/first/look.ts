/**
 * What a workflow did in the past, in a few numbers, by the one counting of the Workflows page (evidence.ts). Only for the
 * server. Counted once for each state of the data, and kept with the other counts (together-count.ts).
 */
import { dayOf } from "../events/days";
import { companyName } from "../names";
import { counting, middleOf, type Run } from "../workflows/evidence";
import { judged } from "../workflows/limits";
import type { Flow } from "../workflows/model";
import type { Pack } from "../workflows/pack";
import type { RealPack } from "../workflows/pack-files";
import { countOnce } from "../workflows/together-count";
import type { Last, Look, Past } from "./ready";

/** Only the newest event is told by name. */
const ONE = { trades: 1, others: 1, stopped: 0 };
/** Nothing more exact leaves the server. */
const tenth = (n: number) => Math.round(n * 1000) / 1000;

function lastOf({ entries }: Run): Last | null {
  const event = entries.at(-1);
  if (!event) return null;
  const { ticker, lockedAt } = event.event;
  return { ticker, name: companyName(event.company, ticker), day: dayOf(new Date(lockedAt)) };
}

export function* looking(flow: Flow, pack: Pack): Generator<void, Look> {
  const counted = yield* counting(flow, pack, ONE);
  const { run, positions } = counted;
  const look = {
    times: flow.boxes.reduce((sum, b) => sum + (b.kind === "action" ? (run.boxes[b.id]?.arrived ?? 0) : 0), 0),
    // With several kinds of events, from when all of them are there.
    from: [run.first, ...flow.boxes.flatMap((b) => (b.kind === "event" && pack.periods?.[b.event] ? [pack.periods[b.event]!.from] : []))].sort().at(-1)!,
    through: run.last,
    last: lastOf(run),
  };
  if (!judged(run.total)) return { ...look, past: null };
  const results = positions.flatMap((p) => (p.closed !== null && !p.lost ? [p.profit / p.invested] : []));
  const middle = yield* middleOf(counted, pack);
  const past: Past = { trades: results.length, lost: results.filter((r) => r < 0).length, average: tenth(run.total.result!), worst: tenth(Math.min(...results)), clear: middle?.clear ?? null, left: run.left };
  return { ...look, past };
}

export const lookBack = (person: string, flow: Flow, pack: RealPack): Promise<Look> => countOnce(person, "look", flow, pack, () => looking(flow, pack));

/** The newest event that came to an action of this workflow, whoever built it. */
export const lastTime = (person: string, flow: Flow, pack: RealPack): Promise<Last | null> =>
  countOnce(person, "last", flow, pack, function* () {
    return lastOf((yield* counting(flow, pack, ONE)).run);
  });
