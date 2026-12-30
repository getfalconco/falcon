/** The Falcon Forecast on invented companies: what a day knows, the numbers that are shown, and that its test finds what is there and nothing else. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessions } from "../src/calendar.ts";
import { impairmentsIn } from "../src/financials.ts";
import { cutAt, type Market } from "../src/market.ts";
import { layOut, type PriceRow } from "../src/pack.ts";
import { startsOn } from "../src/ai-forecast/start.ts";
import { addsUp, blended, businessAt, columnOf, falconForecast, forecastOf, grows, growthGroups, inputsOn, marginsOf, sharesAt, stepFor, weightOf, type Errors, type Filings, REASONS, type Fitted, type Inputs, type Params, type Site } from "../src/price-forecast.ts";
import type { FigureRow } from "../src/projection-v2.ts";
import { businessRows, closing, errorsOf, fit, judgeBusiness, judgePrice, judgeRange, lossOf, monthly, priceRows, startsIn, tenths } from "../scripts/forecast/study.ts";
import { dice } from "../scripts/projection/study.ts";

const site = (await import(new URL("../../../apps/web/lib/falcon/financials.ts", import.meta.url).href)) as Site;
const endOf = (month: number) => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).toISOString().slice(0, 10);
const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
/** Told 40 days after the quarter, after the close. */
const toldOn = (end: string) => Date.parse(end) + 40 * 86_400_000 + 22 * 3_600_000;

type Quarter = { sales: number; profit: number; impairment?: number; shares?: number };
/** Reports for quarters that end every three months up to `last`; each December's is a year. */
function filingsOf(last: string, quarters: readonly Quarter[], more: Partial<Filings> = {}): Filings {
  const rows: FigureRow[] = [];
  const reports: Array<{ at: number; end: string }> = [];
  quarters.forEach((q, k) => {
    const month = monthOf(last) - 3 * (quarters.length - 1 - k);
    const [end, at] = [endOf(month), toldOn(endOf(month))];
    const put = (figure: string, months: number, value: number) => rows.push({ figure, end, months, value, currency: "USD", at });
    reports.push({ at, end });
    const so = Math.floor((month % 12) / 3) + 1;
    const year = quarters.slice(Math.max(0, k - so + 1), k + 1);
    for (const [figure, of] of [["revenue", (x: Quarter) => x.sales], ["netIncome", (x: Quarter) => x.profit], ["impairment", (x: Quarter) => x.impairment ?? 0]] as const) {
      if (figure !== "impairment" || of(q)) put(figure, 3, of(q));
      const sum = year.reduce((n, x) => n + of(x), 0);
      if (so > 1 && year.length === so && (figure !== "impairment" || sum)) put(figure, so * 3, sum);
    }
    put("equity", 0, 5e9);
    put("shares", 0, q.shares ?? 1e8);
    put("eps", 3, q.profit / (q.shares ?? 1e8));
  });
  return { kind: "company", foreign: false, rows, reports, ...more };
}
const steady = (n: number, sales = 100e6, margin = 0.1): Quarter[] => Array.from({ length: n }, () => ({ sales, profit: sales * margin }));

describe("what the reports of a company say", () => {
  it("takes the last 12 months, and takes out what was written off in one go", () => {
    const q = steady(13);
    q[11] = { sales: 100e6, profit: -40e6, impairment: 50e6 };
    const f = filingsOf("2025-09-30", q);
    const b = businessAt(f, toldOn("2025-09-30") + 1, site.known)!;
    assert.deepEqual([b.end, b.sales, b.profit, b.oneTime], ["2025-09-30", [400e6, 400e6, 400e6], [40e6, 40e6, 40e6], 50e6]);
    // A moment before the report was there, the quarter before is the newest one.
    const before = businessAt(f, toldOn("2025-09-30"), site.known)!;
    assert.deepEqual([before.end, before.oneTime], ["2025-06-30", 50e6]);
    // Written off the year before: it is no loss of these 12 months.
    q[11] = steady(1)[0]!;
    q[7] = { sales: 100e6, profit: -40e6, impairment: 50e6 };
    const old = businessAt(filingsOf("2025-09-30", q), Infinity, site.known)!;
    assert.deepEqual([old.profit, old.oneTime], [[40e6, 40e6, 40e6], 0]);
    q[7] = { sales: 100e6, profit: 9e6, impairment: 1e6 };
    assert.deepEqual(businessAt(filingsOf("2025-09-30", q), Infinity, site.known)!.profit, [40e6, 39e6, 40e6], "a small one stays in");
  });

  it("finds the 12 months of a company with years of 52 weeks and no fourth quarter", () => {
    const at = toldOn("2025-11-30");
    const row = (end: string, months: number, value: number): FigureRow[] => ["revenue", "netIncome"].map((figure) => ({ figure, end, months, value: figure === "revenue" ? value : value / 10, currency: "USD", at: toldOn(end) }));
    // Its first quarter ended in December the year before.
    const rows = [...row("2023-08-31", 12, 360), ...row("2023-11-30", 3, 90), ...row("2024-08-31", 12, 400), ...row("2024-12-31", 3, 100), ...row("2025-08-31", 12, 440), ...row("2025-11-30", 3, 115)];
    const b = businessAt({ foreign: false, rows, reports: ["2025-08-31", "2025-11-30"].map((end) => ({ end, at: toldOn(end) })) }, at + 1, site.known)!;
    assert.deepEqual([b.end, b.sales, b.profit], ["2025-11-30", [455, 410, null], [45.5, 41, null]]);
  });

  it("reads what was written off from SEC's list: the largest line of a period, never a sum", () => {
    const f = (accn: string, val: number, start = "2025-01-01", end = "2025-09-28") => ({ accn, val, start, end });
    const got = impairmentsIn({ facts: { "us-gaap": { GoodwillImpairmentLoss: { units: { USD: [f("a", 50), f("b", 7, "2025-07-01")] } }, AssetImpairmentCharges: { units: { USD: [f("a", 80), f("a", -5, "2025-07-01")], EUR: [f("a", 900)] } }, Revenues: { units: { USD: [f("a", 1e6)] } } } } });
    assert.deepEqual(got, { a: [[monthOf("2025-09-30"), 9, 80]], b: [[monthOf("2025-09-30"), 3, 7]] });
  });

  it("counts shares in those of the day, and works them out where a report gives no single number", () => {
    const days = sessions("2024-07-01", "2025-12-31");
    const day = "2025-12-01";
    const q = steady(13).map((x, k) => ({ ...x, shares: k < 9 ? 1e8 : 0.97e8 }));
    const f = filingsOf("2025-09-30", q);
    const at = (splits: Array<[number, number]>, breaks: number[] = [], own = f) => sharesAt(own, "2025-09-30", day, closing(day), site, { days, splits, breaks });
    assert.deepEqual(at([]), { now: 0.97e8, before: 1e8, worked: false });
    const n = days.indexOf("2025-11-03");
    assert.deepEqual(at([[n, 10]]), { now: 9.7e8, before: 1e9, worked: false });
    assert.equal(at([], [n]), null, "an unclear split since the count");
    const several = { ...f, rows: f.rows.filter((r) => r.figure !== "shares") };
    const made = at([], [], several)!;
    assert.ok(made.worked && Math.abs(made.now - 0.97e8) < 1 && Math.abs(made.before! - 1e8) < 1);
    const small = { ...several, rows: several.rows.map((r) => (r.figure === "eps" ? { ...r, value: 0.05 } : r)) };
    assert.equal(at([], [], small), null, "a few cents are too rough to divide by");
  });

  it("takes a split once: a count in the new shares already stays, one the reports leave open is not known", () => {
    const days = sessions("2024-07-01", "2025-12-31");
    const [day, split] = ["2025-12-01", days.indexOf("2025-11-05")];
    // Counted at the end of September and told on November 9: the split is in between.
    const at = (ratio: number, last: number, traded?: number, several = false) => {
      const f = filingsOf("2025-09-30", steady(13).map((x, k) => ({ ...x, shares: k === 12 ? last : 1e8 })));
      const own = several ? { ...f, rows: f.rows.filter((r) => r.figure !== "shares") } : f;
      return sharesAt(own, "2025-09-30", day, closing(day), site, { days, splits: [[split, ratio]], breaks: [] }, traded);
    };
    assert.deepEqual(at(0.1, 1.2e7), { now: 1.2e7, before: 1e7, worked: false }, "already in the new shares");
    assert.deepEqual(at(0.1, 1.2e8), { now: 1.2e7, before: 1e7, worked: false }, "still in the old ones");
    assert.deepEqual([at(3, 2.9e8)!.now, at(3, 0.97e8)!.now], [2.9e8, 2.91e8], "and the same the other way");
    assert.equal(at(0.1, 3e7), null);
    // From profit per share: a report from after the split tells it in the new shares.
    assert.ok(Math.abs(at(0.1, 1.2e7, undefined, true)!.now - 1.2e7) < 1);
  });

  it("does not believe a number brought over a split when more than all of it is traded on a usual day", () => {
    const days = sessions("2024-07-01", "2025-12-31");
    const day = "2025-12-01";
    const f = filingsOf("2025-09-30", steady(13));
    const several = { ...f, rows: f.rows.filter((r) => r.figure !== "shares") };
    const at = (traded: number | undefined, splits: Array<[number, number]>, own: Filings) => sharesAt(own, "2025-09-30", day, closing(day), site, { days, splits, breaks: [] }, traded)?.now ?? null;
    const reverse: Array<[number, number]> = [[days.indexOf("2025-11-20"), 0.01]];
    for (const own of [f, several]) {
      assert.deepEqual([at(5e5, reverse, own), at(undefined, reverse, own)].map((n) => Math.round(n!)), [1e6, 1e6]);
      assert.deepEqual([at(2e6, reverse, own), at(NaN, reverse, own)], [null, null]);
      assert.deepEqual([at(2e8, [], own), at(NaN, [], own)], [1e8, 1e8], "without a split nobody asks");
    }
  });

  it("does not know the shares when the split was one of the traded paper alone", () => {
    const days = sessions("2024-07-01", "2025-12-31");
    const f = filingsOf("2025-09-30", steady(13));
    const at = (ratio: number) => sharesAt(f, "2025-09-30", "2025-12-01", closing("2025-12-01"), site, { days, splits: [[days.indexOf("2025-04-11"), ratio]], breaks: [] });
    assert.equal(at(0.05), null);
    assert.deepEqual(at(1.5), { now: 1e8, before: null, worked: false }, "a part handed out: the count stands, the year before is not multiplied");
  });
});

describe("the calculation", () => {
  it("pulls growth towards the group, more when it jumped around", () => {
    assert.equal(weightOf({ a: 0.8, c: null }, 5), 0.8);
    assert.equal(weightOf({ a: 0.8, c: 0.2 }, 0.2), 0.4);
    assert.ok(Math.abs(grows({ a: 0.8, c: 0.2 }, 0.3, 0.2, 0.1) - (0.4 * 0.3 + 0.6 * 0.1)) < 1e-12);
    assert.equal(grows({ a: 0.8, c: 0.2 }, null, 0.2, 0.1), 0.1);
    const g = (own: number, group: string, sector = group.split(" ")[0]!) => ({ own, jumps: 0.1, group, sector });
    const of = growthGroups([...Array.from({ length: 20 }, () => g(0.2, "Energy 1")), ...Array.from({ length: 5 }, () => g(0.9, "Energy 2")), ...Array.from({ length: 30 }, () => g(-0.1, "Other 1"))]);
    assert.deepEqual([of(g(0, "Energy 1")).middle, of(g(0, "Energy 2")).middle, of(g(0, "Utilities 1")).middle], [0.2, 0.2, -0.1], "group, sector, all");
    assert.deepEqual(marginsOf({ sales: [100, 100, 100], profit: [10, 30, 20] }), { now: 0.1, middle: 0.2 });
    assert.ok(Math.abs(blended({ today: 20, own: 20, sector: 20 }) - 20) < 1e-9);
    assert.ok(Math.abs(blended({ today: 20, own: null, sector: 40 }) - 20 * 2 ** 0.15) < 1e-9);
  });

  it("the table of the design adds up", () => {
    const c = columnOf({ by: "profit", base: 107.5e9, margin: 0.245, shares: 1.85e9, multiple: 16.7 }, 212);
    assert.deepEqual(c, { cells: ["$107.5B", "24.5%", "1.85B", "$14.24", "16.7"], price: 238 });
    const last = columnOf({ by: "profit", base: 99.4e9, margin: 0.237, shares: 1.9e9, multiple: 17.1 }, 212, true);
    assert.deepEqual(last, { cells: ["$99.4B", "23.7%", "1.90B", "$12.40", "17.1"], price: 212 });
    assert.deepEqual([addsUp("profit", c, 212), addsUp("profit", { ...c, price: 240 }, 212), addsUp("profit", { ...c, cells: ["$107.5B", "24.5%", "1.95B", "$14.24", "16.7"] }, 212)], [true, false, false]);
  });

  it("every table adds up from its rounded numbers, whatever the company", () => {
    const next = dice(7);
    const between = (a: number, b: number) => Math.exp(Math.log(a) + next() * (Math.log(b) - Math.log(a)));
    for (let n = 0; n < 20_000; n++) {
      const by = (["profit", "sales", "lender"] as const)[n % 3]!;
      const [close, shares, multiple] = [between(1, 9000), between(1e6, 2e10), between(0.05, by === "sales" ? 100 : 60)];
      const margin = by === "profit" ? between(0.001, 0.6) : null;
      const base = (close * shares) / multiple / (margin ?? 1);
      if (base > 1e15 || base < 1000) continue;
      const parts = { by, base, margin, shares, multiple };
      assert.ok(addsUp(by, columnOf(parts, close, true), close), JSON.stringify([parts, close]));
      const t = columnOf({ ...parts, base: base * between(0.5, 2) }, close);
      assert.ok(addsUp(by, t, close), JSON.stringify([parts, t, close]));
    }
  });

  it("moves all inputs by one step until the price fits", () => {
    for (const [by, power] of [["profit", 3], ["sales", 2], ["lender", 2]] as const) for (const factor of [0.2, 0.7, 1, 1.4, 4]) assert.ok(Math.abs((1 + stepFor(by, factor)) ** power / (1 - stepFor(by, factor)) - factor) < 1e-9);
  });
});

/* ------------------------------------------------------------------ a market */

const DAYS = sessions("2024-07-01", "2026-12-28");
type Made = { cik: number; name?: string; sector?: string | null; price?: number; splits?: Record<number, number>; breaks?: number[]; from?: number; to?: number; /** The log move of a day. */ moves?: (d: number) => number };
function marketOf(list: Made[]): Market {
  const all: Made[] = [{ cik: 884394, name: "SPY", price: 500 }, ...list];
  const rows = all.flatMap((c) => {
    const next = dice(c.cik);
    let price = c.price ?? 60;
    const out: PriceRow[] = [];
    for (let d = c.from ?? 0; d <= (c.to ?? DAYS.length - 1); d++) {
      price *= Math.exp(0.02 * (next() * 2 - 1) + (c.moves?.(d) ?? 0));
      const split = c.splits?.[d] ?? null;
      if (split) price /= split;
      out.push({ cik: c.cik, date: DAYS[d]!, open: price, close: Math.round(price * 100) / 100, volume: 1e6, split });
    }
    return out;
  });
  const { companies, blocks } = layOut(rows, new Set(all.flatMap((c) => (c.breaks ?? []).map((d) => `${c.cik} ${DAYS[d]}`))), all.map((c) => ({ cik: c.cik, ticker: `T${c.cik}`, name: c.name ?? "Invented Tools Inc.", sector: c.sector === undefined ? "Industrials" : c.sector, benchmark: c.cik === 884394 })), DAYS);
  return { days: DAYS, firms: companies.map((c) => ({ ...c, sector: c.sector ?? "Unknown", sic: null, left: c.first + c.length < DAYS.length ? c.first + c.length - 1 : null })), close: blocks.close, typical: blocks.typical, spy: 0 };
}
const closes = DAYS.map((d) => closing(d) / 1000);
const fitted: Fitted = { sales: { a: 0.6, c: 0.4 }, lenders: { a: 0.4, c: null }, margin: 0.3 };
const model = falconForecast(fitted);
const errors: Errors = { large: [-0.2, 0.2], mid: [-0.3, 0.3], small: [-0.4, 0.4], tiny: [-0.6, 0.5] };
const DAY = "2025-12-01";
const D = DAYS.indexOf(DAY);
const LAST = "2026-09-30";
/** 23 quarters from the first of 2021 on, each a little larger. */
const growing = (g: number, margin = 0.1, sales = 1e9): Quarter[] => Array.from({ length: 23 }, (_, k) => ({ sales: sales * Math.exp((g * k) / 4), profit: sales * Math.exp((g * k) / 4) * margin }));
const others = Array.from({ length: 30 }, (_, k): Made => ({ cik: 100 + k }));
const world = (own: Made[], filings: Array<[number, Filings]>) => ({ market: marketOf([...own, ...others]), sources: { site, closes, filings: new Map<number, Filings>([...others.map((c, k): [number, Filings] => [c.cik, filingsOf(LAST, growing(0.02 + k / 500))]), ...filings]) } });
const one = (w: ReturnType<typeof world>, day = DAY, cik = 1): Inputs => {
  const m = cutAt(w.market, day);
  return inputsOn(m, m.days.length - 1, w.sources, fitted.margin).find((i) => i.cik === cik)!;
};

describe("a forecast", () => {
  const w = world([{ cik: 1 }], [[1, filingsOf(LAST, growing(0.1))]]);

  it("has all its parts, a Low below it and a High above it, and adds up", () => {
    const i = one(w);
    const a = forecastOf(model, i, errors);
    assert.ok(!("none" in a));
    assert.deepEqual([a.by, a.oneTime, i.end], ["profit", false, "2025-09-30"]);
    assert.ok(a.low.price < a.mid.price && a.mid.price < a.high.price && a.last.price === Math.round(i.close!));
    assert.ok(Math.abs(a.months3 - (i.close! + (a.mid.price - i.close!) / 4)) <= 0.5);
    for (const c of [a.last, a.low, a.mid, a.high]) assert.ok(addsUp(a.by, c, i.close!));
    assert.ok(Math.abs(Math.log(a.high.price / a.mid.price) - errors[i.size][1]) < 0.02);
  });

  it("does not change when every figure and price after the day is wrong", () => {
    const before = one(w);
    const wrong = structuredClone(w.market);
    for (const f of wrong.firms) {
      for (let d = Math.max(D + 1, f.first); d < f.first + f.length; d++) wrong.close[f.start + d - f.first] = 1e6;
      f.breaks.push(D + 1);
      f.splits.push([D + 2, 1]);
    }
    const moment = closing(DAY);
    const filings = new Map([...w.sources.filings].map(([cik, f]): [number, Filings] => [cik, {
      ...f,
      // Later reports are nonsense, and every period is told anew the day after.
      rows: [...f.rows.map((r) => (r.at < moment ? r : { ...r, value: r.value * -99 })), ...f.rows.map((r) => ({ ...r, at: moment + 86_400_000, value: r.value * 7 }))],
      reports: [...f.reports, { at: moment, end: "2025-10-31" }],
    }]));
    assert.deepEqual(one({ market: wrong, sources: { ...w.sources, filings } }), before);
  });

  it("says in a few words why there is none", () => {
    const f = filingsOf(LAST, growing(0.1));
    const why = (c: Partial<Made>, own: Filings | null = f) => {
      const a = forecastOf(model, one(world([{ cik: 1, ...c }], own ? [[1, own]] : [])), errors);
      return "none" in a ? a.none : a.by;
    };
    assert.equal(why({}), "profit");
    assert.deepEqual([why({ sector: null }, null), why({ name: "Invented Growth Fund" }), why({ sector: null }, { ...f, kind: "fund" })], ["fund", "fund", "fund"]);
    assert.equal(why({ sector: null }), "no sector", "it reports like a company");
    assert.equal(why({ name: "Invented Acquisition Corp. II" }), "shell");
    assert.equal(why({ price: 0.5 }), "below a dollar");
    assert.equal(why({}, null), "no figures");
    assert.equal(why({}, { ...f, foreign: true }), "foreign");
    assert.equal(why({}, { ...f, rows: f.rows.map((r) => ({ ...r, currency: "CAD" })) }), "currency");
    assert.equal(why({}, filingsOf("2025-03-31", growing(0.1))), "old figures");
    assert.equal(why({}, filingsOf(LAST, growing(0.1).slice(-10))), "two years");
    assert.equal(why({ breaks: [D - 5] }), "shares");
    assert.deepEqual([why({ splits: { [D - 5]: 0.5 } }), why({ splits: { [D - 5]: 2 } })], ["old shares", "profit"], "after a reverse split many new ones are issued");
    // A million shares are traded on a usual day, and by the last report there are 500,000 of them: nobody trades all of a company in a day.
    const few = filingsOf(LAST, growing(0.1).map((q) => ({ ...q, shares: 5e5 })));
    assert.deepEqual([why({ splits: { [D - 5]: 0.5 } }, few), why({}, few)], ["shares", "old shares"]);
    assert.equal(why({}, filingsOf(LAST, growing(0.1, -0.2))), "sales", "without a profit it is measured by sales");
    assert.equal(why({}, filingsOf(LAST, growing(0.1, 0.005))), "sales", "and with hardly any");
    assert.equal(why({}, filingsOf(LAST, growing(0.1, -20, 1e6))), "no sales");
    assert.equal(why({ moves: (d) => (d === D - 40 ? 0.4 : 0), price: 60 }), "profit", "a jump alone is no takeover");
    const bank = { ...f, kind: "lender" as const, rows: f.rows.filter((r) => r.figure !== "revenue") };
    assert.equal(why({}, bank), "lender");
    assert.equal(why({}, { ...bank, rows: bank.rows.map((r) => (r.figure === "netIncome" ? { ...r, value: -r.value } : r)) }), "lender loss");
  });

  it("the AI is asked about no stock whose number of shares may be out of date, also where the formula has another reason", () => {
    const f = filingsOf(LAST, growing(0.1));
    const starts = (c: Partial<Made>, own: Filings | null = f) => {
      const { market, sources } = world([{ cik: 1, ...c }], own ? [[1, own]] : []);
      return startsOn(market, DAY, sources, { ...fitted, errors } as Params, new Set([1])).get(1)!;
    };
    const why = (...a: Parameters<typeof starts>) => ((s) => ("none" in s ? s.none : s.formula))(starts(...a));
    const good = starts({});
    assert.ok(!("none" in good) && "months3" in good.formula && good.close > 0);
    const few = filingsOf(LAST, growing(0.1).map((q) => ({ ...q, shares: 5e5 })));
    assert.deepEqual([why({}, few), why({ splits: { [D - 5]: 0.5 } }), why({ breaks: [D - 5] }), why({ from: D - 3 }), why({}, null)], [REASONS["old shares"], REASONS["old shares"], REASONS.shares, REASONS["few prices"], REASONS.shares]);
    // The formula has none for want of two years: the AI may be asked, but not with an old count.
    const young = (shares: number) => filingsOf(LAST, growing(0.1).slice(-10).map((q) => ({ ...q, shares })));
    assert.deepEqual([why({}, young(1e8)), why({}, young(5e5))], [{ none: REASONS["two years"] }, REASONS["old shares"]]);
  });

  it("is the same before and after a later split", () => {
    const later = world([{ cik: 1, splits: { [D + 30]: 0.1 } }], [[1, filingsOf(LAST, growing(0.1).map((q, k) => ({ ...q, shares: k > 20 ? 1e7 : 1e8 })))]]);
    const [a, b] = [forecastOf(model, one(later), errors), forecastOf(model, one(w), errors)];
    assert.ok(!("none" in a) && !("none" in b));
    assert.deepEqual([a.mid, a.last], [b.mid, b.last]);
  });
});

/* ------------------------------------------------------------------ the test itself */

/** `stays`: the part of its growth that a company keeps from one year to the next; the rest is new each year. */
function economy(stays: number, companies = 600): Map<number, Filings> {
  const next = dice(41);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return new Map(Array.from({ length: companies }, (_, k): [number, Filings] => {
    let [sales, margin, growth] = [1e9 * Math.exp(0.5 * normal()), 0.1, 0.05 + 0.15 * normal()];
    const usual = 0.1 + 0.03 * normal();
    const quarters = Array.from({ length: 23 }, (_, q): Quarter => {
      if (q % 4 === 0 && q) {
        growth = 0.05 + stays * (growth - 0.05) + 0.15 * Math.sqrt(1 - stays ** 2) * normal();
        // Half of the way back to its usual margin each year.
        margin = Math.max(0.01, usual + 0.5 * (margin - usual) + 0.01 * normal());
      }
      sales *= Math.exp(growth / 4);
      return { sales, profit: sales * margin };
    });
    return [k + 1, filingsOf(LAST, quarters)];
  }));
}

describe("the test finds what is there, and nothing where there is nothing", () => {
  const starts = startsIn("2023-03-01", "2025-08-31");
  const rows = (stays: number) => businessRows(economy(stays), () => "Industrials", starts, "2026-12-28", site, null).rows;
  const [lasting, chance] = [rows(0.95), rows(0)];

  it("fits a large weight on growth that lasts and a small one on growth that does not", () => {
    const [a, b] = [fit(lasting).fitted.sales, fit(chance).fitted.sales];
    const usual = 0.03;
    // Not zero: the 12 months of a report reach over two of the years here, so half of a year's growth is told again in the next.
    assert.ok(weightOf(a, usual) > 0.6, JSON.stringify(a));
    assert.ok(weightOf(b, usual) < 0.5 && weightOf(b, usual) < weightOf(a, usual) - 0.3, JSON.stringify([a, b]));
  });

  it("beats the simple rules where growth lasts, and does not where it is chance", () => {
    const [a, b] = [judgeBusiness(lasting, fit(lasting).fitted), judgeBusiness(chance, fit(chance).fitted)];
    assert.ok(a.sales.lessThanSame.interval[1] < 0 && a.sales.tenths.mean > 0.2);
    assert.ok(b.sales.lessThanAgain.interval[1] < 0, "with chance, going on as last year is the worst rule");
    assert.ok(b.sales.tenths.mean < a.sales.tenths.mean / 2);
    assert.equal(a.sales.errors.falcon.rows, a.sales.rows);
  });

  it("looks at no outcome that was told after the last day", () => {
    const early = businessRows(economy(0.95, 60), () => "Industrials", starts, "2024-12-31", site, null);
    assert.equal(early.rows.at(-1)!.month, "2024-02", "the year after September 2023 was told in November 2024, the one after December in February");
    assert.ok(early.none > 0);
    const all = economy(0.95, 60);
    const wrong = new Map([...all].map(([cik, f]): [number, Filings] => [cik, { ...f, rows: f.rows.map((r) => (r.at < Date.parse("2025-01-01T12:00:00Z") ? r : { ...r, value: 1 })) }]));
    assert.deepEqual(businessRows(wrong, () => "Industrials", starts, "2024-12-31", site, null).rows, early.rows);
  });

  it("measures prices that follow the forecast, and prices that do not", () => {
    const companies = [...economy(0.5, 160)];
    // Before December the only counts of shares are from before the prices begin: then a split may be unknown.
    const starts = startsIn("2024-12-01", "2025-05-31");
    const made = (follows: boolean) => {
      // Twice: the forecasts of the first count tell which way the prices of the second go.
      const plain = marketOf(companies.map(([cik]) => ({ cik })));
      const s = { site, closes, filings: new Map(companies) };
      if (!follows) return { rows: priceRows(plain, starts, s, fitted).rows, market: plain };
      const way = new Map(priceRows(plain, starts.slice(0, 1), s, fitted).rows.map((r) => [r.cik, r.mid / r.close]));
      const market = marketOf(companies.map(([cik]) => ({ cik, moves: () => Math.log(way.get(cik) ?? 1) / 252 })));
      return { rows: priceRows(market, starts, s, fitted).rows, market };
    };
    const [there, none] = [made(true), made(false)];
    const [a, b] = [judgePrice(there.rows, 252).all!, judgePrice(none.rows, 252).all!];
    assert.ok(a.direction.mean > 0.65 && a.lessThanClose.interval[1] < 0 && a.tenths.mean > 0.3, JSON.stringify([a.direction.mean, a.lessThanClose, a.tenths.mean]));
    assert.ok(b.lessThanClose.mean > -0.01 && Math.abs(b.tenths.mean) < 0.15 && b.direction.mean < 0.6, JSON.stringify([b.direction.mean, b.lessThanClose, b.tenths.mean]));
  });

  it("counts months, not stocks", () => {
    const m = monthly([...Array.from({ length: 99 }, () => ({ month: "2025-01", v: 1 })), { month: "2025-02", v: 3 }], (own) => own.reduce((a, r) => a + r.v, 0) / own.length);
    assert.deepEqual([m.mean, m.months, m.rows], [2, { "2025-01": 1, "2025-02": 3 }, 100]);
    assert.ok(m.interval[0] === 1 && m.interval[1] === 3);
    assert.equal(tenths(Array.from({ length: 100 }, (_, k) => k), (k) => k, (k) => k), 90);
    // The month's own middle goes out: a year in which all grow more says nothing.
    assert.equal(lossOf([{ month: "a" }, { month: "a" }, { month: "a" }, { month: "b" }], (i) => [5, 6, 7, 100][i]!, 10), 0.5);
  });

  it("takes Low and High from the errors that were known by then", () => {
    const next = dice(3);
    const days = sessions("2024-08-01", "2026-12-28");
    const rows = startsIn("2024-08-01", "2025-12-31").flatMap((day) => (["large", "mid", "small", "tiny"] as const).flatMap((size) => Array.from({ length: 200 }, (_, k) => ({ cik: k, day, month: day.slice(0, 7), size, by: "profit" as const, close: 100, mid: 100, months3: 100, later: { 63: 100, 252: 100 * Math.exp(next() - 0.5) }, early: false, gone: false }))));
    const e = errorsOf(rows) as Errors;
    assert.ok(Math.abs(e.mid[0] + 0.3) < 0.03 && Math.abs(e.mid[1] - 0.3) < 0.03);
    const judged = judgeRange(rows, days, "2025-08-01");
    assert.ok(judged.all.rows >= 3200 && Math.abs(judged.all.below.mean - 0.2) < 0.04 && Math.abs(judged.all.above.mean - 0.2) < 0.04, JSON.stringify(judged.all));
    // Too few were over by then: that size is not counted on that day.
    assert.equal(judgeRange(rows.filter((r) => r.size !== "tiny" || r.month > "2024-08" || r.cik < 50), days, "2025-08-01").size.tiny!.rows, judged.size.tiny!.rows - 200);
  });
});
