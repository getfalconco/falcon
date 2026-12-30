// Run: pnpm --filter web test
// "The numbers": the eight readings by hand, what a case is, and how often chance alone is called clear. All invented.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DAYS, market } from "../company/invented";
import { alone } from "../workflows/account";
import { clearOf, comparedOf, draws, evaluate, moves, studentsT, type Compared } from "../workflows/evidence";
import { at, flow, small } from "../workflows/fixtures/small";
import type { Pack } from "../workflows/pack";
import { readPack, type FilesPack } from "../workflows/pack-files";
import { buildNumbers } from "./build";
import { casesOf, countNumbers, placesOf, weekEnds } from "./count";
import { isNumbers, KEYS, NUMBERS, type NumbersFile } from "./file";
import { numbersOf } from "./read";
import type { Reading } from "./types";
import { officersOf, valuesOf } from "./values";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
/** Chance that is the same every time. */
function chance(seed: number) {
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { random, normal: () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()) };
}
const nobody = () => NaN;

/* The readings */

test("averages, trend, fall and volume by hand", () => {
  // 100 for 280 days, then 120, 90 and 108.
  const last = 282;
  const close = (d: number) => (d < 280 ? 100 : [120, 90, 108][d - 280] ?? 100);
  const pack = market([{ close }], DAYS.slice(0, last + 1));
  (pack.volume as Float32Array).set([4e6, 4e6, 4e6], last - 2);
  const [v] = valuesOf(pack, 0, [last], nobody);
  near(v.average50, 108 / ((47 * 100 + 318) / 50) - 1);
  near(v.average200, 108 / ((197 * 100 + 318) / 200) - 1);
  near(v.trend, 0, 1e-9);
  near(v.fall, 90 / 120 - 1);
  near(v.volume, (2 * 1 + 3 * 4) / 5 / ((57 * 1 + 3 * 4) / 60));
  // Three moves in a year: +20%, -25% and +20%, the others 0.
  const logs = [Math.log(1.2), Math.log(0.75), Math.log(1.2)];
  const sum = logs.reduce((a, b) => a + b, 0);
  near(v.volatility, Math.sqrt(((logs.reduce((a, b) => a + b * b, 0) - (sum * sum) / 252) / 251) * 252), 1e-6);
  // The last month is not in the trend: 21 closes back it was 110, and 252 back 88.
  const other = market([{ close: (d) => (d === last - 21 ? 110 : d === last - 252 ? 88 : 100) }], DAYS.slice(0, last + 1));
  near(valuesOf(other, 0, [last], nobody)[0].trend, 0.25);
});

test("RSI by Wilder's own way: 14 changes, then 13 parts of the old and one of the new", () => {
  // Seven times up by 2 and down by 1: the average rise is 1, the average fall 0.5. Then up 3, then down 4.
  const closes = [100];
  for (let i = 0; i < 7; i++) closes.push(closes.at(-1)! + 2, closes.at(-1)! + 1);
  closes.push(110, 106);
  const pack = market([{ close: (d) => closes[d] }], DAYS.slice(0, closes.length));
  const [early, first, second, third] = valuesOf(pack, 0, [13, 14, 15, 16], nobody).map((v) => v.rsi);
  assert.ok(Number.isNaN(early), "14 closes have 13 changes");
  near(first, 100 - 100 / (1 + 1 / 0.5), 1e-4);
  near(second, 100 - 100 / (1 + (13 * 1 + 3) / (13 * 0.5)), 1e-4);
  near(third, 100 - 100 / (1 + (13 * (16 / 14)) / (13 * (6.5 / 14) + 4)), 1e-4);
});

test("too little history, days without a trade and a split nobody confirmed leave it unknown", () => {
  const last = 299;
  const days = DAYS.slice(0, last + 1);
  const close = (d: number) => 50 + (d % 7);
  const known = (pack: Pack, company = 0) => KEYS.filter((k) => !Number.isNaN(valuesOf(pack, company, [last], () => 0)[0][k]));
  assert.deepEqual(known(market([{ close }], days)), [...KEYS]);
  assert.deepEqual(known(market([{ close, first: last - 100 }], days)), ["average50", "rsi", "volume", "officers"], "a new company");
  assert.deepEqual(known(market([{ close, breaks: [last - 20] }], days)), ["rsi", "officers"], "after a break it begins anew");
  assert.deepEqual(known(market([{ close: (d) => (d === last ? NaN : close(d)) }], days)), [], "no close on the day itself");
  assert.deepEqual(known(market([{ close: (d) => (d > last - 10 && d < last - 6 ? NaN : close(d)) }], days)), ["average200", "average50", "trend", "volatility", "volume", "fall", "officers"], "three days without a trade are too many of 15");
  assert.deepEqual(known(market([{ close: (d) => (d > last - 60 && d < last - 20 ? NaN : close(d)) }], days)), ["rsi", "officers"], "a stock that was halted for weeks");
});

const sold = (day: number, person: number, more: object = {}) => ({ type: "insider" as const, company: 0, at: Date.parse(`${DAYS[day]}T22:00:00-04:00`), about: { side: "sold" as const, role: "Officer" as const, planned: false, value: 1e5, person, ...more } });
test("officers who sold: each once, without plans, by the moment it was public", () => {
  const recorded = [sold(30, 1), sold(100, 2), sold(110, 2), sold(110, 3, { role: "CEO" }), sold(112, 4, { planned: true }), sold(112, 5, { role: "Director" }), sold(112, 6, { side: "bought" }), sold(150, 7)];
  const pack = { ...market([{ close: () => 10 }, { close: () => 10 }, { close: () => 10 }]), recorded, reportedSince: [0, null, Date.parse(DAYS[120])] } as Pack;
  const officers = officersOf(pack);
  assert.equal(officers(0, 149), 2, "the first is more than 60 days ago");
  assert.equal(officers(0, 150), 2, "what is reported in the evening is not known at the close");
  assert.equal(officers(0, 151), 3);
  assert.equal(officers(0, 200), 1);
  assert.ok(Number.isNaN(officers(0, 59)), "the data does not reach back that far");
  assert.ok(Number.isNaN(officers(1, 151)), "nobody there ever reported: not known, and not none");
  assert.ok(Number.isNaN(officers(2, 151)), "its people have not reported for 60 days yet");
  assert.equal(officers(2, 185), 0);
  const behind = officersOf({ ...pack, periods: { insider: { from: DAYS[0], through: DAYS[150] } } });
  assert.ok(Number.isNaN(behind(0, 152)) && !Number.isNaN(behind(0, 151)), "the data ends before the day");
  assert.ok(Number.isNaN(officersOf({ ...pack, recorded: recorded.map((r) => ({ ...r, about: { ...r.about, person: undefined } })) } as Pack)(0, 151)), "a pack that does not say who");
});

test("tenths: by how many are below, and a crowd of zeros is no tenth", () => {
  const { stocks, places } = placesOf("rsi", [...Array.from({ length: 200 }, (_, i) => 199 - i), NaN]);
  assert.equal(stocks, 200);
  assert.deepEqual([places[199], places[0], places[100], places[200]], [{ below: 0, same: 0, group: 0 }, { below: 199, same: 0, group: 9 }, { below: 99, same: 0, group: 4 }, null]);
  for (let g = 0; g < 10; g++) assert.equal(places.filter((p) => p?.group === g).length, 20);
  const officers = placesOf("officers", [...Array<number>(160).fill(0), ...Array<number>(20).fill(1), ...Array<number>(10).fill(2), 3, 3, 4, 5, 6, 3, 3, 3, 3, 9]).places;
  assert.deepEqual([officers[0], officers[160], officers[180], officers[190], officers[199]], [{ below: 0, same: 159, group: 0 }, { below: 160, same: 19, group: 1 }, { below: 180, same: 9, group: 2 }, { below: 190, same: 5, group: 3 }, { below: 199, same: 0, group: 3 }]);
  assert.ok(placesOf("rsi", [1, 2, 3]).places.every((p) => p === null), "of three stocks nobody says of 100");
});

/* A case */

test("a trade by itself is the trade of a workflow with one event", () => {
  const steady = (from: number, to: number) => Array.from({ length: 10 }, (_, d): [number, number] => (d < 3 ? [from, from] : [to, to]));
  const packs = [
    small([["AAA", at(0, 10)]], { prices: { AAA: steady(100, 110), BBB: steady(50, 58), CCC: steady(20, 20.2) }, more: ["DDD", "EEE"] }),
    // It doubles, so a part of it is sold on the way, and it has no price on the day it should be sold.
    small([["AAA", at(0, 10)]], { prices: { AAA: Array.from({ length: 10 }, (_, d): [number, number] => (d === 6 ? [NaN, NaN] : d < 3 ? [100, 100] : [200 + d, 201 + d])) }, more: ["DDD"] }),
    small([["AAA", at(0, 10)]], { ended: { AAA: { day: 4, why: "cash", value: 120 } }, more: ["DDD"] }),
    small([["AAA", at(0, 10)]], { ended: { AAA: { day: 4, why: "bankrupt", value: null } }, more: ["DDD"] }),
    small([["AAA", at(0, 10)]], { breaks: { AAA: [4] }, more: ["DDD"] }),
    small([["AAA", at(0, 10)]], { ended: { BBB: { day: 4, why: "stock", value: 41 }, CCC: { day: 3, why: "delisted", value: null } }, more: ["DDD"] }),
  ];
  const box = { kind: "action", do: "buy", size: 5, days: 5, lossLimit: null } as const;
  for (const pack of packs) {
    const one = evaluate(flow({ e: { kind: "event", event: "impairment" }, a: box }, "ea"), pack);
    const mine = alone(pack, 0, 1, box)!;
    const theirs = one.positions[0];
    assert.deepEqual([mine.opened, mine.closed, mine.profit, mine.invested, mine.lost], [theirs.opened, theirs.closed, theirs.profit, theirs.invested, theirs.lost]);
    assert.deepEqual(comparedOf(mine, moves(pack, pack.days.length - 1), pack.days), comparedOf(theirs, one.movesOf, pack.days));
  }
  // A split later on does not decide if a stock could be bought: a share cost $100 on its day, and $10,000 in today's shares.
  const split = small([], { prices: { AAA: steady(10_000, 10_000) }, splits: { AAA: [[8, 0.01]] } });
  assert.equal(alone(split, 0, 1, { ...box, days: 2 })!.bought * 100, 50);
  assert.equal(alone(small([], { prices: { AAA: steady(0.9, 0.9) } }), 0, 1, box), null, "under a dollar nothing is bought");
});

test("one case for each stock and week, chosen after the last close of the week", () => {
  const pack = small([], {});
  assert.deepEqual(weekEnds(pack.days).map((d) => pack.days[d]), ["2026-06-05"], "the last day of all is no end of a week");
  assert.deepEqual(weekEnds(["2026-04-01", "2026-04-02", "2026-04-06"]), [1], "a week that ends on a Thursday");
  // 20% up over the 20 days from the next open on; the two others stay.
  const long = market([{ close: (d) => (d < 21 ? 100 : 120) }, { close: () => 10 }, { close: () => 20 }], DAYS.slice(0, 40));
  const [cases] = casesOf(long, [4]);
  // In 50 shares for 5,000 and out for 6,000, at 0.5% of each side.
  near(cases[0]!.difference, 0.2 - 0.005 - 0.006);
  near(cases[0]!.costs, 0.011);
  assert.equal(cases[0]!.held, 20);
  assert.equal(casesOf(long, [19])[0][1], null, "its 20 days are not over");
});

/* Chance */

test("the middle one of a draw is found as if one by one", () => {
  const { random, normal } = chance(3);
  for (const n of [1, 2, 255, 256, 257, 1500]) {
    const cases = Array.from({ length: n }, (): Compared => ({ week: 30 + Math.floor(random() * 25), difference: Math.round(normal() * 50) / 100, costs: 0, held: 20 }));
    const ordered = [...cases].sort((a, b) => a.difference - b.difference);
    const first = Math.min(...cases.map((c) => c.week));
    const weeks = Math.max(...cases.map((c) => c.week)) - first + 1;
    // The way it was written before it had to be fast, with the same draws.
    const slow: number[] = [];
    const { random: again } = chance(1);
    for (let draw = 0; draw < 2_000; draw++) {
      const drawn = new Array<number>(weeks).fill(0);
      for (let k = 0; k < weeks; k += 4) {
        const from = Math.floor(again() * weeks);
        for (let w = 0; w < Math.min(4, weeks - k); w++) drawn[(from + w) % weeks]++;
      }
      let half = ordered.reduce((sum, c) => sum + drawn[c.week - first] / 2, 0);
      if (half === 0) continue;
      slow.push(ordered.find((c) => (half -= drawn[c.week - first]) <= 0)!.difference);
    }
    assert.deepEqual(draws(cases, [cases], ([m]) => m, 4), slow);
  }
});

test("Student's t", () => {
  for (const [share, freedom, is] of [[0.975, 9, 2.2622], [0.975, 1, 12.706], [0.995, 4, 4.6041], [0.996875, 8, 3.6716], [0.975, 200, 1.9719]]) near(studentsT(share, freedom), is, is / 500);
});

/**
 * Weeks of one group: 12 stocks in each, and what moves all of them together in a week is a part of four cases in a row,
 * for each is held four weeks.
 */
function group({ normal }: ReturnType<typeof chance>, weeks: number, effect = 0): Compared[] {
  const shocks = Array.from({ length: weeks + 3 }, () => 0.02 * normal());
  return Array.from({ length: weeks }, (_, week) => {
    const together = effect + shocks[week] + shocks[week + 1] + shocks[week + 2] + shocks[week + 3];
    return Array.from({ length: 12 }, (): Compared => ({ week, difference: together + 0.08 * normal(), costs: 0, held: 20 }));
  }).flat();
}
test("without an effect about one look in twenty has a mistake among its eight, and a planted effect is found", () => {
  const luck = chance(11);
  const LOOKS = 60;
  let [wrong, singles] = [0, 0];
  for (let look = 0; look < LOOKS; look++) {
    const clear = Array.from({ length: 8 }, (_, i) => clearOf(group(luck, i % 2 ? 73 : 113), 8).clear).filter((c) => c !== null).length;
    singles += clear;
    if (clear > 0) wrong++;
  }
  // 3 are meant. Without the correction for eight it would be about 20.
  assert.ok(wrong <= 8, `${wrong} of ${LOOKS} looks`);
  assert.ok(singles <= 9, `${singles} of ${LOOKS * 8}`);
  for (const effect of [-0.06, 0.06]) assert.equal(clearOf(group(luck, 100, effect), 8).clear, effect > 0 ? "ahead" : "behind");
  // What only the costs take is not behind, and costs are taken off what is ahead.
  const paid = group(luck, 100).map((c) => ({ ...c, difference: c.difference - 0.06, costs: 0.06 }));
  assert.equal(clearOf(paid, 8).clear, null);
  assert.ok(clearOf(paid, 8).middle < -0.03);
  assert.equal(clearOf(group(luck, 9, 0.5), 8).clear, null, "nine weeks tell nothing");
});

/* All of it */

const STOCKS = 240;
const SHORT = DAYS.slice(0, 460);
/** Prices by chance, and with `effect` a stock that was traded much loses in the weeks after. */
function invented(seed: number, effect: boolean): FilesPack {
  const { random, normal } = chance(seed);
  const busy = Array.from({ length: STOCKS }, () => Array.from({ length: SHORT.length / 20 }, () => random() < 0.1));
  const prices = Array.from({ length: STOCKS }, (_, i) => {
    let price = 20 + random() * 80;
    return SHORT.map((_, d) => (price *= 1 + 0.015 * normal() - (effect && busy[i][Math.floor((d - 5) / 20)] ? 0.008 : 0)));
  });
  const pack = market(prices.map((p, i) => ({ close: (d) => p[d], sector: ["Energy", "Industrials"][i % 2] })), SHORT);
  // Five loud days, and a month of losses after them.
  for (let i = 0; i < STOCKS; i++) for (let d = 0; d < SHORT.length; d++) (pack.volume as Float32Array)[i * SHORT.length + d] = (busy[i][Math.floor(d / 20)] && d % 20 < 5 ? 6e6 : 1e6) * (0.9 + 0.2 * random());
  return pack;
}
const clearIn = ({ readings }: NumbersFile) => KEYS.flatMap((k) => readings[k].groups.flatMap((g, i) => (g.clear ? [`${k} ${i} ${g.clear}`] : [])));

test("the whole count: nothing is clear where nothing is, and the planted one is found where it is", () => {
  // Of 100 such markets with 7,000 groups 0.2% were called clear: about none in three, never many.
  const markets = [1, 2, 3].map((seed) => countNumbers(invented(seed, false)));
  assert.ok(markets.every((m) => isNumbers(m, STOCKS)));
  assert.ok(markets.flatMap(clearIn).length <= 2, markets.flatMap(clearIn).join());
  const [none] = markets;
  assert.ok(none.readings.officers.value.every((v) => v === null), "nobody reported");
  assert.ok(none.readings.average50.groups.every((g) => g.cases > 1000 && Math.abs(g.middle! + 0.01) < 0.012), "the costs alone");
  const found = countNumbers(invented(1, true));
  assert.ok(clearIn(found).includes("volume 9 behind"), clearIn(found).join());
});

test("a day later than the case changes nothing about who was like whom", () => {
  const pack = invented(2, false);
  const day = 400;
  const other = { ...pack, close: pack.close.slice(), open: pack.open.slice(), volume: pack.volume.slice(), splits: pack.tickers.map((_, i) => (i === 3 ? [[420, 2] as const] : [])), breaks: pack.tickers.map((_, i) => (i === 5 ? [410] : [])) } as Pack;
  for (let i = 0; i < STOCKS; i++)
    for (let d = day + 1; d < SHORT.length; d++) {
      const row = i * SHORT.length + d;
      (other.close as Float32Array)[row] = 1000 - i;
      (other.open as Float32Array)[row] = 5 + i;
      (other.volume as Float32Array)[row] = i;
    }
  // After a split all prices before it are half of what they were, and the shares twice as many.
  for (let row = 3 * SHORT.length; row <= 3 * SHORT.length + day; row++) {
    (other.close as Float32Array)[row] /= 2;
    (other.volume as Float32Array)[row] *= 2;
  }
  const seen = [sold(380, 1), sold(day, 2)];
  const [before, after] = [
    { ...pack, recorded: seen.slice(0, 1), reportedSince: pack.tickers.map(() => 0) },
    { ...other, recorded: seen, reportedSince: pack.tickers.map(() => 0) },
  ].map((p) => {
    const officers = officersOf(p as Pack);
    return pack.tickers.map((_, i) => valuesOf(p as Pack, i, [300, day], officers));
  });
  assert.equal(after[0][1].officers, 1);
  for (const d of [0, 1])
    for (const key of KEYS) {
      const [a, b] = [before, after].map((all) => all.map((v) => v[d][key]));
      a.forEach((v, i) => near(v, b[i], 1e-5));
      assert.deepEqual(placesOf(key, a).places, placesOf(key, b).places, key);
    }
  // And of a case that is over nothing changes with what comes after it.
  assert.deepEqual(casesOf(other, [300]), casesOf({ ...pack, close: other.close, open: other.open, volume: other.volume } as Pack, [300]));
});

/* The file and the page */

const counted: NumbersFile = {
  built: "b",
  day: "2026-12-28",
  readings: Object.fromEntries(
    KEYS.map((key) => {
      const [value, below] = { average200: [0.0717, 610], average50: [0.0131, 540], trend: [0.088, 480], rsi: [43.2, 380], volatility: [0.2304, 240], volume: [0.841, 290], fall: [-0.1949, 730], officers: [3, 820] }[key];
      const group = key === "officers" ? 3 : 0;
      const groups = Array.from({ length: 4 }, () => ({ cases: 48_210, middle: key === "officers" ? -0.0112 : key === "rsi" ? -0.0004 : 0.002, clear: key === "officers" ? ("behind" as const) : null }));
      return [key, { value: [value, null, 0], below: [below, null, 0], same: [0, null, key === "officers" ? 800 : 0], stocks: 1001, group: [group, null, 0], groups: key === "fall" ? [{ cases: 12, middle: null, clear: null }] : groups }];
    }),
  ) as NumbersFile["readings"],
};
test("the words of the page", () => {
  const all = numbersOf({ numbers: counted }, 0)!;
  assert.deepEqual(all.map((r) => [r.name, r.now, r.among!.words, r.later && `${r.later.percent} ${r.later.words}`]), [
    ["Against its 200-day average", "+7.2%", "higher than 61 of 100", "0.2 could be chance"],
    ["Against its 50-day average", "+1.3%", "higher than 54 of 100", "0.2 could be chance"],
    ["12-month trend, last month left out", "+8.8%", "lower than 52 of 100", "0.2 could be chance"],
    ["RSI, 14 days", "43", "lower than 62 of 100", "0 could be chance"],
    ["Yearly volatility", "23%", "calmer than 76 of 100", "0.2 could be chance"],
    ["Volume, 5 days against 60", "0.84x", "quieter than 71 of 100", "0.2 could be chance"],
    ["Deepest fall in a year", "-19.5%", "milder than 73 of 100", null],
    ["Officers selling, 60 days, unplanned", "3", "more than 82 of 100", "-1.1 behind the others"],
  ]);
  assert.ok(Object.is(all[3].later!.percent, 0), "no minus before a zero");
  near(all[0].among!.at, 0.61);
  const [lowest, , , , , , , officers] = numbersOf({ numbers: counted }, 2)!;
  assert.deepEqual(officers.among, { at: 0, words: "same as 80 of 100" });
  assert.deepEqual(lowest.among, { at: 0, words: "lower than 99 of 100" }, "it is one of the 100");
  assert.equal(numbersOf({ numbers: counted }, 1), null, "nothing is known of it today");
  // Hidden for each stock until one of its own eight is clear, whatever is clear for others.
  const unclear = (keep: number) => ({ ...counted, readings: Object.fromEntries(Object.entries(counted.readings).map(([key, r]) => [key, { ...r, groups: r.groups.map((g, i) => ({ ...g, clear: i === keep ? g.clear : null })) }])) }) as NumbersFile;
  const own = counted.readings.officers.group;
  assert.deepEqual([numbersOf({ numbers: unclear(-1) }, 0), numbersOf({ numbers: unclear(own[0]!) }, 0)!.length], [null, 8]);
  for (const none of [numbersOf({ numbers: null }, 0), numbersOf({}, 0), numbersOf({ numbers: counted }, -1), numbersOf({ numbers: counted }, 3)]) assert.equal(none, null);
});

test("the table is one, and says when something is not known", async () => {
  const { Numbers } = await import("./Numbers");
  const readings: Reading[] = [...numbersOf({ numbers: counted }, 0)!, { name: "Unknown one", now: null, among: null, later: null, cases: 0 }];
  const html = renderToStaticMarkup(createElement(Numbers, { readings }));
  assert.equal(html.match(/<tr/g)!.length, 10);
  assert.match(html, /<b class="behind">-1\.1%<\/b> <span class="quiet">behind the others/);
  assert.match(html, /<b>\+0\.2%<\/b>/);
  assert.match(html, />0\.0%</);
  assert.match(html, /too few cases/);
  assert.match(html, /Unknown one<\/th><td[^>]*><span class="quiet">not known<\/span><\/td><td[^>]*><\/td><td[^>]*><\/td><td[^>]*><\/td>/);
  assert.doesNotMatch(html, /[—–·]/);
});

test("a pack with the file has it, and one without, of another build or with a mistake works all the same", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "numbers-"));
  const pack = invented(4, false);
  const cells = pack.close.length;
  const blocks = [pack.open, pack.close, pack.volume, pack.typical].map((b) => Buffer.from(Float32Array.from(b).buffer));
  await writeFile(path.join(folder, "prices.bin"), Buffer.concat(blocks));
  const n = pack.tickers.length;
  const manifest = { format: 1, built: "2026-12-29T05:10:20.852Z", days: pack.days, opens: Array.from(pack.opens, (t) => t / 1000), closes: Array.from(pack.closes, (t) => t / 1000), cells, sectors: ["Energy", "Industrials"], benchmark: 0, boxes: {}, companies: { cik: pack.tickers.map((_, i) => i + 1), ticker: pack.tickers, name: pack.names, sector: pack.tickers.map((_, i) => i % 2), first: Array(n).fill(0), length: Array(n).fill(SHORT.length), start: pack.tickers.map((_, i) => i * SHORT.length), splits: Array(n).fill([]), breaks: Array(n).fill([]) } };
  await writeFile(path.join(folder, "pack.json"), JSON.stringify(manifest));
  assert.equal((await readPack(folder)).numbers, null);
  assert.equal(await buildNumbers(folder), SHORT.at(-1));
  const read = await readPack(folder);
  const knownOf = (place: number) => KEYS.filter((key) => read.numbers!.readings[key].value[place] !== null).length;
  assert.ok(knownOf(5) >= 7);
  assert.equal(knownOf(0), 0, "the fund is no stock");
  assert.equal(numbersOf(read, 5) === null, !KEYS.some((key) => read.numbers!.readings[key].groups[read.numbers!.readings[key].group[5] ?? -1]?.clear));
  const file = path.join(folder, NUMBERS);
  const good = await readFile(file, "utf8");
  await writeFile(file, good.replace(manifest.built, "2026-12-28T05:10:20.852Z"));
  assert.equal((await readPack(folder)).numbers, null, "of another build");
  const { error } = console;
  console.error = () => undefined;
  try {
    for (const bad of [good.slice(0, 500), good.replace(/"below":\[/, '"below":[7,'), good.replace('"rsi"', '"rsj"')]) {
      await writeFile(file, bad);
      const pack = await readPack(folder);
      assert.deepEqual([pack.numbers, pack.tickers.length], [null, n]);
    }
  } finally {
    console.error = error;
  }
});
