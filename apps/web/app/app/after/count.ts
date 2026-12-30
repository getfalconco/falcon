/**
 * Counts what came after events of one kind: a workflow with one event, one size and one purchase, run by the counting
 * of the Workflows page (evidence.ts). Whoever builds it there gets the same trades. Only for the server and only for
 * those who may see what is worked out from prices (lib/auth/price-views.ts); the caller asks that.
 */
import type { Size } from "../engine";
import { counting, middleOf } from "../workflows/evidence";
import { ENOUGH } from "../workflows/limits";
import type { Flow } from "../workflows/model";
import { lastClose, sizeOf, type Pack } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";
import { LONGEST, inTurns } from "../workflows/run/answer";
import { HORIZONS, KINDS, type After, type Kind } from "./kinds";

/** The workflow behind a number, with everything else as the Workflows page sets a new box: "Buy", 5% each. */
export function flowOf(kind: Kind, size: Size | null, days: number): Flow {
  return {
    boxes: [
      { id: "event-1", ...KINDS[kind].box },
      ...(size ? [{ id: "condition-1", kind: "condition" as const, join: "and" as const, rules: [{ rule: "size" as const, is: size }] }] : []),
      { id: "action-1", kind: "action", do: "buy", size: 5, days, lossLimit: null },
    ],
    lines: size
      ? [
          { from: "event-1", to: "condition-1" },
          { from: "condition-1", to: "action-1" },
        ]
      : [{ from: "event-1", to: "action-1" }],
  };
}

type Group = Omit<After, "wider">;
/** The page shows a tenth of a percent, and nothing more exact leaves the server. */
const tenth = (n: number) => Math.round(n * 1000) / 1000;
const NOTHING_LISTED = { trades: 0, others: 0, stopped: 0 };

function* groupOf(kind: Kind, size: Size | null, pack: Pack): Generator<void, Group> {
  const { days, periods } = pack;
  const { from, through } = periods?.[KINDS[kind].box.event] ?? { from: days[0], through: days[days.length - 1] };
  const rows: Group["rows"] = [];
  let times = 0;
  for (const horizon of HORIZONS) {
    const counted = yield* counting(flowOf(kind, size, horizon), pack, NOTHING_LISTED);
    // Without data for this kind there is no such box.
    times = counted.run.boxes["action-1"]?.arrived ?? 0;
    const found = yield* middleOf(counted, pack);
    if (!found || found.cases < ENOUGH) {
      rows.push({ days: horizon, cases: found?.cases ?? 0 });
      continue;
    }
    const { cases, middle, low, high, costs, clear } = found;
    rows.push({ days: horizon, cases, shown: { middle: tenth(middle), low: tenth(low), high: tenth(high), costs: tenth(costs), clear } });
  }
  return { kind, size, times, from: from > days[0] ? from : days[0], through: through < days[days.length - 1] ? through : days[days.length - 1], rows };
}

type Kept = { data: string; groups: Map<string, Promise<Group>>; last: Promise<unknown> };
// The page and the route are built apart, so this is kept for the whole process, like the pack (pack-files.ts).
const shared = globalThis as { falconAfter?: Kept };
const nobodyStops = new AbortController().signal;

/** Each group is counted once for each state of the data, when somebody asks for it first, and one after the other. There are never more than kinds times sizes. */
function groupNow(kind: Kind, size: Size | null, pack: FilesPack): Promise<Group> {
  const data = `${pack.built} ${pack.recorded.length}`;
  if (shared.falconAfter?.data !== data) shared.falconAfter = { data, groups: new Map(), last: Promise.resolve() };
  const kept = shared.falconAfter;
  const key = `${kind} ${size}`;
  const had = kept.groups.get(key);
  if (had) return had;
  const group = kept.last.then(() => inTurns(groupOf(kind, size, pack), performance.now(), nobodyStops, LONGEST));
  kept.groups.set(key, group);
  // One that failed is tried again, and does not hold up the next.
  kept.last = group.catch(() => kept.groups.delete(key));
  return group;
}

const enough = ({ rows }: Group) => rows.every((r) => r.cases >= ENOUGH);

/** Of companies like this one, or of all when those are too few. `at`: the moment whose size counts, by what was known then. */
export async function countAfter(kind: Kind, place: number, at: number, pack: FilesPack): Promise<After> {
  const day = lastClose(pack, at);
  const size = place < 0 || day < 0 ? null : sizeOf(pack, place, day);
  if (size === null) return { ...(await groupNow(kind, null, pack)), wider: "unknown" };
  const group = await groupNow(kind, size, pack);
  return enough(group) ? group : { ...(await groupNow(kind, null, pack)), wider: "few" };
}
