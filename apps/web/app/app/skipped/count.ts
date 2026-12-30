/**
 * Counts why signals led to no trade, when somebody opens that list. It is the count of the page itself, run once more
 * with a note at every stop (workflows/stops.ts), so it says the same trades. Only for the server; the caller says
 * whether somebody may see what is worked out from prices.
 */
import { companyName } from "../names";
import { tenth } from "../overview";
import { against } from "../workflows/compare";
import { settledDays, stopsOf } from "../workflows/evidence";
import { RULES_OFFERED, namesOf } from "../workflows/flow";
import type { Flow } from "../workflows/model";
import { idOf, inTime, type Pack } from "../workflows/pack";
import type { RealPack } from "../workflows/pack-files";
import { reasonOf } from "../workflows/reasons";
import { LONGEST, inTurns, partOf, type Question } from "../workflows/run/answer";
import type { Time } from "../workflows/saved";
import { LISTED, spread, COMPARED, type Case, type Reason, type Stopped, type Stops } from "../workflows/stops";
import { daysOfAll, together } from "../workflows/together";
import { whenFree } from "../workflows/together-count";
import { FIRST, MORE, NAMES, type Comparison, type ReasonOf, type Row, type Skips } from "./words";

type Listed = Pick<Stopped, "h" | "say" | "plain"> & { by: string };
type Found = ReasonOf & { newest: Listed[]; stopped: Case[]; trades: Case[] };
export type Counted = Pick<Skips, "signals" | "trades" | "again" | "waiting"> & { reasons: Found[]; /** How many days were counted. */ end: number; several: boolean; compared?: Promise<Comparison> };

const nameOf = ({ why, rules = [] }: Reason) => {
  if (why !== "rule" && why !== "data") return NAMES[why];
  const names = [...new Set(rules.map((r) => RULES_OFFERED.find((o) => o.rule === r.rule)!.name))];
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]}${why === "data" ? ", data missing" : ""}`;
};

/** One workflow, or all of an account: there the same rule in two versions of a workflow is one reason. `whose`: the name of the time with this number, of all that trade. */
export function gather(all: { stops: Stops; flow: Flow; workflow: string; name: string }[], end: number, whose: (time: number) => string = () => ""): Counted {
  const several = new Set(all.map((a) => a.workflow)).size > 1;
  const found = new Map<string, Omit<Found, "stopped" | "trades"> & { stopped: Case[]; from: Set<string> }>();
  for (const { stops, flow, workflow, name } of all)
    for (const reason of stops.reasons) {
      const { box } = reason;
      // Two boxes that ask the same are told apart.
      const twin = box && stops.reasons.some((r) => r.box && r.box.id !== box.id && nameOf(r) === nameOf(reason));
      const own = `${nameOf(reason)}${twin ? `, ${namesOf(flow)[box.id]}` : ""}`;
      const key = reason.box ? `${own} ${workflow}` : own;
      let one = found.get(key);
      if (!one) found.set(key, (one = { key, name: own, at: !!reason.box, ...(reason.box && several && { by: name }), count: 0, newest: [], stopped: [], from: new Set() }));
      one.count += reason.count;
      one.newest.push(...reason.newest.map(({ h, say, plain, holder }) => ({ h, say: holder === undefined ? say : () => `${say()}: ${whose(holder)} opened it`, plain, by: name })));
      one.stopped.push(...reason.cases);
      one.from.add(workflow);
    }
  // Compared with the trades of the same workflows. The same list for the same ones, so that each is followed once.
  const trades = new Map<string, Case[]>();
  const tradesOf = (from: Set<string>) => {
    const key = [...from].sort().join();
    if (!trades.has(key)) trades.set(key, spread(all.flatMap((a) => (from.has(a.workflow) ? a.stops.cases : [])), COMPARED));
    return trades.get(key)!;
  };
  const sum = (of: "signals" | "trades" | "again" | "waiting") => all.reduce((n, a) => n + a.stops[of], 0);
  return {
    ...{ signals: sum("signals"), trades: sum("trades"), again: sum("again"), waiting: sum("waiting"), end, several },
    reasons: [...found.values()]
      .map(({ from, stopped, newest, ...one }) => ({ ...one, newest: newest.sort((a, b) => inTime(a.h, b.h)).slice(-LISTED), stopped: spread(stopped, COMPARED), trades: tradesOf(from) }))
      .sort((a, b) => b.count - a.count),
  };
}

/** `prices`: whether the words may hold what was measured on prices. */
export function pageOf(counted: Counted, pack: Pack, { reason, skip = 0 }: { reason?: string; skip?: number }, prices: boolean): Skips {
  const { reasons, several, signals, trades, again, waiting } = counted;
  const chosen = reason === undefined ? reasons : reasons.filter((r) => r.key === reason);
  // Of each reason there are the newest, so the newest of all are among them.
  const listed = chosen.length === 1 ? chosen[0].newest : chosen.flatMap((r) => r.newest).sort((a, b) => inTime(a.h, b.h)).slice(-LISTED);
  const rows = listed.toReversed().slice(skip, skip + (skip === 0 ? FIRST : MORE));
  return {
    ...{ signals, trades, again, waiting, total: listed.length },
    reasons: reasons.map(({ key, name, at, by, count }) => ({ key, name, at, ...(by !== undefined && { by }), count })),
    rows: rows.map(({ h, say, plain, by }): Row => {
      const { text, url } = reasonOf(pack, h, prices);
      const ticker = pack.tickers[h.company];
      return { id: `${idOf(pack, h)} ${by}`, ticker, company: companyName(pack.names[h.company], ticker), day: new Date(h.at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), event: text, ...(url && { url }), text: (prices ? say : (plain ?? say))(), ...(several && { by }) };
    }),
    ...(prices && reasons.length > 0 && { compare: true as const }),
  };
}

type Kept = { data: string; counts: Map<string, Promise<Counted>> };
/** They hold on to the pack they were counted on, so with another one all of them go. This file can be loaded more than once, so this is kept for the whole process. */
const shared = globalThis as { falconSkipped?: Kept };
const KEPT = 6;
const nobodyStops = new AbortController().signal;

function once(pack: RealPack, key: string, count: () => Promise<Counted>): Promise<Counted> {
  const data = `${pack.built} ${pack.recorded.length}`;
  if (shared.falconSkipped?.data !== data) shared.falconSkipped = { data, counts: new Map() };
  const { counts } = shared.falconSkipped;
  const counted = counts.get(key) ?? count();
  counts.delete(key);
  counts.set(key, counted);
  if (counts.size > KEPT) counts.delete(counts.keys().next().value!);
  counted.catch(() => counts.get(key) === counted && counts.delete(key));
  return counted;
}
const work = <T>(person: string, count: () => Generator<void, T>) => whenFree(person, LONGEST, (started) => inTurns(count(), started, nobodyStops, LONGEST));

/** One workflow by itself, for the part of the time the Workflows page shows. */
export function countOne(person: string, { flow, ...moments }: Question, pack: RealPack): Promise<Counted> {
  const boxes: Flow = { boxes: flow.boxes.filter((b) => b.kind !== "note").map(({ at: _, ...box }) => box), lines: flow.lines };
  const { shown: _, ...when } = moments;
  const part = partOf(when, flow, pack);
  return once(pack, JSON.stringify([boxes, when]), async () => gather([{ stops: await work(person, () => stopsOf(boxes, pack, part)), flow, workflow: "", name: "" }], Math.min(part.to ?? pack.days.length, settledDays(boxes, pack))));
}

/** All workflows of an account together, as on the Portfolio page. A trade by hand is no signal, but it takes a place. */
export function countAll(person: string, times: Time[], pack: RealPack): Promise<Counted> {
  return once(pack, JSON.stringify(times.map(({ flow, since, until, hand, workflow, name }) => [flow, since, until, hand?.company, workflow, name])), async () => {
    const stops = new Map<number, Stops>();
    await work(person, () => together(times, pack, undefined, stops));
    return gather([...stops].map(([time, stops]) => ({ stops, flow: times[time].flow, workflow: times[time].workflow, name: times[time].name })), daysOfAll(times, pack), (time) => (times[time].hand ? "you" : times[time].name));
  });
}

/** Counted once for each list, when somebody who may see it opens that. */
export function compare(person: string, counted: Counted, pack: RealPack): Promise<Comparison> {
  counted.compared ??= work(person, () => against(counted.reasons, pack, counted.end)).then((results) =>
    Object.fromEntries(counted.reasons.map(({ key }, i) => [key, { cases: results[i].cases, trades: results[i].trades, ...(results[i].ahead !== undefined && { ahead: results[i].ahead === null ? null : tenth(results[i].ahead!) }) }])),
  );
  counted.compared.catch(() => (counted.compared = undefined));
  return counted.compared;
}
