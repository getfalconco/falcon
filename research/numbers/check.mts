/**
 * How often "The numbers" call something clear that is not, on the real cases, and what other days of the week would
 * have said. Prints totals only. From packages/data-jobs, with a pack that has insider.json with `person`:
 *
 *   node --max-old-space-size=2500 --import tsx ../../research/numbers/check.mts <pack folder> [rounds]
 */
import { readPack } from "../../apps/web/app/app/workflows/pack-files";
import { clearOf, weekOf } from "../../apps/web/app/app/workflows/evidence";
import { casesOf, placesOf, weekEnds, type Case } from "../../apps/web/app/app/numbers/count";
import { KEYS, type Key } from "../../apps/web/app/app/numbers/file";
import { officersOf, valuesOf } from "../../apps/web/app/app/numbers/values";
import { closeOf } from "../../apps/web/app/app/workflows/pack";

const pack = await readPack(process.argv[2]!);
const rounds = Number(process.argv[3] ?? 40);
let seed = 7;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

const ends = weekEnds(pack.days);
// Before costs, so that a stock drawn by lot is neither ahead nor behind.
const cases = casesOf(pack, ends).map((day) => day.map((c): Case | null => c && { ...c, difference: c.difference + c.costs, costs: 0 }));

/** The ten groups of a reading: how many were called clear. */
function called(valueOn: (d: number) => number[], from = 0): number {
  const like: Case[][] = Array.from({ length: 10 }, () => []);
  for (let d = from; d < ends.length; d++) placesOf("rsi", valueOn(d)).places.forEach((p, c) => p && cases[d]![c] && like[p.group]!.push(cases[d]![c]!));
  return like.filter((all) => all.length >= 30 && clearOf(all, KEYS.length).clear !== null).length;
}

/* Drawn by lot, and staying much the same from week to week as real readings do */
for (const keeps of [0, 0.95]) {
  let clear = 0;
  for (let r = 0; r < rounds; r++) {
    let value = pack.tickers.map(() => normal());
    clear += called(() => (value = value.map((v) => keeps * v + Math.sqrt(1 - keeps ** 2) * normal())));
  }
  console.log(`by lot, ${keeps} of last week's kept: ${clear} of ${rounds * 10} groups called clear (${((100 * clear) / rounds / 10).toFixed(2)}%)`);
}
/* What a stock did in one week drawn by lot, for good: the same stocks move together ever after */
{
  let clear = 0;
  for (let r = 0; r < rounds; r++) {
    const day = 5 + Math.floor(random() * 145);
    const value = pack.tickers.map((_, c) => (c === pack.benchmark ? NaN : closeOf(pack, c, day) / closeOf(pack, c, day - 5) - 1));
    clear += called(() => value, ends.findIndex((d) => d > day));
  }
  console.log(`the move of one old week: ${clear} of ${rounds * 10} groups called clear (${((100 * clear) / rounds / 10).toFixed(2)}%)`);
}

/* The other days of the week in place of the last one */
const officers = officersOf(pack);
for (let weekday = 1; weekday <= 5; weekday++) {
  const days = pack.days.flatMap((d, i) => (new Date(d).getUTCDay() === weekday && i + 21 < pack.days.length ? [i] : []));
  const values = pack.tickers.map((_, c) => (c === pack.benchmark ? null : valuesOf(pack, c, days, officers)));
  const on = casesOf(pack, days);
  const line = KEYS.map((key: Key) => {
    const like: Case[][] = Array.from({ length: 10 }, () => []);
    days.forEach((_, d) => placesOf(key, values.map((v) => (v ? v[d]![key] : NaN))).places.forEach((p, c) => p && on[d]![c] && like[p.group]!.push(on[d]![c]!)));
    return `${key} ${like.filter((l) => l.length).map((l) => { const { middle, clear } = clearOf(l, KEYS.length); return `${(100 * middle).toFixed(1)}${clear ? ` ${clear}` : ""}`; }).join(" ")}`;
  });
  console.log(["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"][weekday], weekOf(pack.days[days.at(-1)!]!) - weekOf(pack.days[days[0]!]!) + 1, "weeks\n  " + line.join("\n  "));
}
