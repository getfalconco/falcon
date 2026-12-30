import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { Shares } from "../src/buyback.ts";
import { sessions } from "../src/calendar.ts";
import { cutAt, printed, withOutside, type Market } from "../src/market.ts";
import { layOut, type PriceRow } from "../src/pack.ts";
import { FEATURES, figureFeatures, figuresAt, insidersOf, moved, ranksOf, reactionOf, ridge, shiftOf, type FigureRow, type Filings, type Known, type Weights, withRanks } from "../src/projection-v2.ts";
import { below, freeze, freezeDay, hashOf, movesOf, ownWidth, plain, pulled, run, SIZES, usualWidths, type Inputs, type Params } from "../src/projection.ts";
import { rateBefore, ratesIn } from "../src/treasury.ts";
import { checkDays, openFinal, openPeriod, startDays } from "../scripts/projection/guard.ts";
import { buildRows, dice, fitV2, interval, judge, leftOut, lossesOf, measure, outcomeOf, pinball, pointsOf, saidByA, saidByB, saidByV1, saidByV2, shapeOf, TRIED, type Row } from "../scripts/projection/study.ts";

// Invented prices of invented companies.
const DAYS = sessions("2024-07-01", "2026-03-31");
const D = DAYS.indexOf("2025-06-02");
const shares: Shares = new Map([[1, [["2025-03-31", 1e9, 30]]]]);
const rates = [{ day: "2024-06-28", months3: 0.05, year1: 0.05 }, ...DAYS.map((day) => ({ day, months3: 0.04, year1: 0.04 }))];
const shape = Array.from({ length: 99 }, (_, k) => (k - 49) / 30);
const params: Params = { measure: "square", half: 42, recent: 0.5, pull: 60, middle: "formula", shape: { all: shape } };

type Made = { cik: number; name?: string; sector?: string | null; from?: number; to?: number; daily?: number; price?: number; splits?: Record<number, number>; breaks?: number[]; gaps?: (d: number) => boolean; at?: (d: number, price: number) => number };
function rowsOf(c: Made): PriceRow[] {
  const next = dice(c.cik);
  let price = c.price ?? 50;
  const out: PriceRow[] = [];
  for (let d = c.from ?? 0; d <= (c.to ?? DAYS.length - 1); d++) {
    price *= Math.exp((c.daily ?? 0.02) * (next() * 2 - 1) * 1.7);
    const split = c.splits?.[d] ?? null;
    if (split) price /= split;
    if (c.at) price = c.at(d, price);
    if (!c.gaps?.(d)) out.push({ cik: c.cik, date: DAYS[d]!, open: price, close: Math.round(price * 100) / 100, volume: 1e6, split });
  }
  return out;
}
function marketOf(list: Made[]): Market {
  const all: Made[] = [{ cik: 884394, name: "SPY", daily: 0.008, price: 500 }, ...list];
  const breaks = new Set(all.flatMap((c) => (c.breaks ?? []).map((d) => `${c.cik} ${DAYS[d]}`)));
  const { companies, blocks } = layOut(all.flatMap(rowsOf), breaks, all.map((c) => ({ cik: c.cik, ticker: `T${c.cik}`, name: c.name ?? "Invented Tools Inc.", sector: c.sector === undefined ? "Industrials" : c.sector, benchmark: c.cik === 884394 })), DAYS);
  return { days: DAYS, firms: companies.map((c) => ({ ...c, sector: c.sector ?? "Unknown", sic: null, left: null })), close: blocks.close, typical: blocks.typical, spy: 0 };
}
const frozen = (m: Market, day = D, cik = 1): Inputs => freezeDay(m, day, shares, rates, params).find((i) => i.cik === cik)!;
const answer = (m: Market, day = D, cik = 1) => run(plain(params), frozen(m, day, cik));
const others: Made[] = Array.from({ length: 25 }, (_, k) => ({ cik: 100 + k, daily: 0.02 }));

describe("projection, version 1", () => {
  const m = marketOf([{ cik: 1 }, ...others]);

  it("gives points in order around the close, wider for a year", () => {
    const a = answer(m);
    assert.ok("months3" in a);
    for (const p of [a.months3, a.months12]) {
      assert.ok(p.p10 < p.p25 && p.p25 < p.p50 && p.p50 < p.p75 && p.p75 < p.p90);
      assert.ok(p.above > 0.01 && p.above < 0.99);
    }
    assert.ok(a.months12.p90 - a.months12.p10 > a.months3.p90 - a.months3.p10);
    assert.equal(a.day, DAYS[D]);
    assert.match(a.hash, /^[0-9a-f]{64}$/);
  });

  it("does not change when anything after the day is wrong", () => {
    const before = answer(m);
    const wrong = structuredClone(m);
    for (const f of wrong.firms) {
      for (let d = Math.max(D + 1, f.first); d < f.first + f.length; d++) {
        wrong.close[f.start + d - f.first] = 1e6;
        wrong.typical[f.start + d - f.first] = 1e12;
      }
      f.breaks.push(D + 1);
      f.left = D + 2;
    }
    const later: Shares = new Map([[1, [...shares.get(1)!, ["2025-06-01", 5, 30]]]]);
    const inputs = freezeDay(wrong, D, later, rates.map((r) => (r.day >= DAYS[D]! ? { ...r, months3: 9, year1: 9 } : r)), params).find((i) => i.cik === 1)!;
    assert.deepEqual(run(plain(params), inputs), before);
    assert.deepEqual(answer(cutAt(m, DAYS[D]!)), before);
  });

  it("does not know a split, a break or the end of a company from after the day", () => {
    // The pack writes all closes in the shares of its last day, so a later split moves those before it too.
    const later = marketOf([{ cik: 1, splits: { [D + 2]: 10 }, breaks: [D + 1], to: D + 3 }, ...others]);
    later.firms.find((f) => f.cik === 1)!.left = D + 3;
    const known = cutAt(later, DAYS[D]!);
    const { splits, breaks, left } = known.firms.find((f) => f.cik === 1)!;
    assert.deepEqual([splits, breaks, left], [[], [], null]);
    assert.equal(printed(known, known.firms.find((f) => f.cik === 1)!, D), printed(m, m.firms.find((f) => f.cik === 1)!, D));
    const [is, was] = [frozen(known), frozen(m)];
    is.closes.forEach((c, i) => assert.ok(Math.abs(c! / was.closes[i]! - 1) < 1e-4, `${c} is not ${was.closes[i]}`));
  });

  it("has the same hash whatever the order of the fields, and another one for another input", () => {
    const i = frozen(m);
    assert.equal(hashOf(i), hashOf(Object.fromEntries(Object.entries(i).reverse()) as Inputs));
    assert.notEqual(hashOf(i), hashOf({ ...i, usual: i.usual! * 1.001 }));
    assert.equal(hashOf(frozen(marketOf([{ cik: 1 }, ...others]))), hashOf(i));
  });

  it("is the same before and after a later split, and a past split is no move", () => {
    // Bought back into the same series of moves: only the shares are other ones.
    const split = marketOf([{ cik: 1, splits: { [D + 20]: 0.05 } }, ...others]);
    assert.equal(answer(split).hash, answer(m).hash);
    const past = marketOf([{ cik: 1, price: 500, splits: { [D - 50]: 10 } }, ...others]);
    const moves = movesOf(frozen(past).closes, frozen(past).splits);
    assert.equal(frozen(past).splits.length, 1);
    assert.ok(Math.max(...moves.map(Math.abs)) < 0.05);
    const f = past.firms.find((x) => x.cik === 1)!;
    assert.ok(printed(past, f, D - 51) > 5 * printed(past, f, D - 50));
  });

  it("says why there is none", () => {
    const why = (c: Made, day = D) => {
      const a = answer(marketOf([{ ...c, cik: 1 }, ...others]), day);
      return "none" in a ? a.none : null;
    };
    assert.equal(why({ cik: 1, from: D - 118 }), "too few sessions");
    assert.equal(why({ cik: 1, from: D - 119 }), null);
    assert.equal(why({ cik: 1, breaks: [D - 100] }), "unclear split");
    assert.equal(why({ cik: 1, breaks: [D - 119] }), null);
    assert.equal(why({ cik: 1, gaps: (d) => d > D - 5 && d <= D }), "not traded");
    assert.equal(why({ cik: 1, gaps: (d) => d > D - 4 && d <= D }), null);
    // It is the printed price that counts: a later reverse split makes the old closes look dear.
    assert.equal(why({ cik: 1, price: 0.5, splits: { [D + 30]: 0.01 } }), "below a dollar");
    assert.equal(why({ cik: 1, sector: null }), "fund");
    assert.equal(why({ cik: 1, name: "Invented Growth Fund, Inc." }), "fund");
    assert.equal(why({ cik: 1, name: "Invented Acquisition Corp. II" }), "shell");
    assert.equal(why({ cik: 1, name: "Invented Robotics AG, Post de-SPAC" }), null);
    // A jump of 30% and then hardly a move.
    assert.equal(why({ cik: 1, at: (d, p) => (d < D - 15 ? p : 60 + (d % 2) / 10) }), "takeover");
  });

  it("pulls a short history more towards its group", () => {
    assert.ok(Math.abs(pulled(0.08, 0.02, 60, 60) - 0.04) < 1e-12);
    assert.ok(pulled(0.08, 0.02, 252, 60) > pulled(0.08, 0.02, 120, 60));
    const usual = usualWidths([...Array.from({ length: 20 }, () => ({ size: "small" as const, sector: "Energy", own: 0.03 })), ...Array.from({ length: 25 }, () => ({ size: "small" as const, sector: "Other", own: 0.05 })), { size: "small", sector: "Utilities", own: 0.01 }]);
    assert.equal(usual("small", "Energy"), 0.03);
    assert.equal(usual("small", "Utilities"), 0.05);
  });

  it("counts recent moves more, and a day without a trade as no move", () => {
    const calm = [...Array<number>(200).fill(0.01), ...Array<number>(20).fill(0.04)];
    assert.ok(ownWidth(calm, params) > ownWidth([...calm].reverse(), params));
    assert.deepEqual(movesOf([10, null, 10]), [0, 0]);
    assert.equal(ownWidth(Array<number>(100).fill(0), params), 0.002);
  });

  it("reads the chance from the same shape", () => {
    assert.equal(below(shape, 0), 0.5);
    assert.equal(below(shape, -99), 0.01);
    assert.equal(below(shape, 99), 0.99);
  });
});

describe("projection, outcomes", () => {
  const gone = { cik: 7, ticker: "GONE", name: "Gone Tools Inc.", sector: "Industrials", day: DAYS[D + 10]!, why: "delisted" as const, value: null, url: "" };
  const m = withOutside(marketOf([{ cik: 1, splits: { [D + 5]: 4 } }, { cik: 2, breaks: [D + 63] }, { cik: 3, breaks: [D + 64] }, ...others]), rowsOf({ cik: 7, to: D + 10 }), [gone]);
  const firm = (cik: number) => m.firms.find((f) => f.cik === cik)!;

  it("takes a split into account and does not count one that is not clear", () => {
    assert.ok(Math.abs(outcomeOf(m, firm(1), D, 63)!.move!) < 1);
    assert.deepEqual(outcomeOf(m, firm(2), D, 63), { move: null, early: false });
    assert.notEqual(outcomeOf(m, firm(3), D, 63)!.move, null);
    assert.equal(outcomeOf(m, firm(1), DAYS.length - 63, 63), null);
  });

  it("settles a company that left with its last price, and has none for it afterwards", () => {
    const f = firm(7);
    const o = outcomeOf(m, f, D, 63)!;
    assert.equal(o.early, true);
    assert.ok(Math.abs(o.move! - Math.log(printed(m, f, D + 10) / printed(m, f, D))) < 1e-9);
    assert.ok(freeze(m, f, D + 10, shares, rates));
    assert.equal(freeze(m, f, D + 11, shares, rates), null);
    const { rows, early } = buildRows(m, [DAYS[D]!], shares, rates, null, null);
    assert.ok(rows.some((r) => r.cik === 7 && r.early));
    assert.equal(early, 1);
  });

  it("joins the days before a ticker changed, and leaves the pack's own days alone", () => {
    const own = marketOf([{ cik: 5, from: D }]);
    const all = withOutside(own, rowsOf({ cik: 5, to: D + 3, price: 80 }), []);
    const [a, b] = [own.firms[1]!, all.firms[1]!];
    assert.equal(b.first, 0);
    assert.equal(printed(all, b, D + 1), printed(own, a, D + 1));
    assert.ok(printed(all, b, D - 1) > 0);
    assert.equal(all.spy, 0);
  });
});

describe("projection, the test itself", () => {
  it("keeps the final period closed", () => {
    const m = marketOf([{ cik: 1 }]);
    const { market, days } = openPeriod(m, null);
    assert.equal(market.days.at(-1), "2025-12-31");
    assert.equal(days[0], "2025-01-06");
    assert.equal(days.at(-1), "2025-09-29");
    assert.equal(days.length, 39);
    assert.throws(() => checkDays(["2025-12-29", "2026-01-05"], null), /closed/);
    assert.throws(() => buildRows(m, ["2026-01-05"], shares, rates, null, null), /closed/);
    assert.equal(startDays(sessions("2025-12-01", "2026-09-30"), "2026-01-01", "2026-09-30").length, 39);
  });

  it("opens it once, by a flag and only when everything is committed", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "projection-"));
    try {
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, stdio: "pipe" });
      const o = { root, file: "opened.json", flag: true, takesPart: ["params.json"], inputs: {} };
      git("init", "-q");
      fs.writeFileSync(path.join(root, "params.json"), "{}");
      assert.throws(() => openFinal({ ...o, flag: false }), /--final/);
      assert.throws(() => openFinal(o), /not committed/);
      git("add", ".");
      git("commit", "-qm", "a");
      fs.writeFileSync(path.join(root, "params.json"), "{ }");
      assert.throws(() => openFinal(o), /not committed/);
      git("commit", "-qam", "b");
      assert.match(openFinal(o).commit, /^[0-9a-f]{40}$/);
      assert.throws(() => openFinal(o), /opened before/);
      git("add", ".");
      git("commit", "-qm", "c");
      git("rm", "-q", "opened.json");
      git("commit", "-qm", "d");
      assert.throws(() => openFinal(o), /opened before/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a year after the start days of the development period only once the final period is open", () => {
    const m = marketOf([{ cik: 1 }, { cik: 2, to: DAYS.indexOf("2025-11-03") }, ...others]);
    const opened = { commit: "c", at: "now" };
    assert.equal(openPeriod(m, opened).days[0], "2026-01-05");
    const { rows } = buildRows(m, ["2025-01-06"], shares, rates, null, opened, true);
    assert.ok(rows.every((r) => r.y3 !== null && r.y12 !== null));
    const v1 = { ...params, compared: { a: [-2, -1, 0, 1, 2], b: [-2, -1, 0, 1, 2] } };
    assert.equal(judge(rows, { v1, v2: null }, 252)!.reports["(a)"]!.all.n, rows.length);
    // With the data of the development period that day has no year yet.
    assert.ok(buildRows(openPeriod(m, null).market, ["2025-01-06"], shares, rates, null, null, true).rows.every((r) => r.y12 === null));
  });

  it("measures ranges and loss, and draws whole months", () => {
    const next = dice(3);
    const rows = Array.from({ length: 6000 }, (_, i) => ({ month: `2025-0${1 + (i % 9)}`, plain: 0.02, size: "small" })) as unknown as Row[];
    const y = rows.map(() => (next() + next() + next() - 1.5) * 0.2);
    const points = leftOut(rows, y, saidByB(rows));
    const all = measure(y, points, lossesOf(y, points), () => true);
    assert.ok(Math.abs(all.in50 - 0.5) < 0.03 && Math.abs(all.in80 - 0.8) < 0.03);
    assert.ok(Math.abs(pinball(1, 0, 0.9) - 0.9) < 1e-12 && Math.abs(pinball(0, 1, 0.9) - 0.1) < 1e-12);
    // A range that is twice too wide loses more.
    const wide = pointsOf(saidByB(rows), () => shapeOf(y, saidByB(rows), () => true, [0.1, 0.25, 0.5, 0.75, 0.9]).map((z) => z * 2));
    assert.ok(measure(y, wide, lossesOf(y, wide), () => true).loss > all.loss);
    // All of a month moves together, so many rows do not make it surer.
    const [low, high] = interval(rows, (i) => Number(rows[i]!.month.at(-1)));
    assert.ok(high - low > 1.5);
    assert.deepEqual(interval(rows, (i) => i), interval(rows, (i) => i));
  });
});

describe("projection, version 2", () => {
  const weights: Weights = { trend: 0.4, valuation: 0, "sales growth": 0, "margin change": 0, "net cash": 0, "insider buying": 0, "last results": 0 };

  it("moves the middle of version 1 by the ranks, at most half a width", () => {
    const m = marketOf([{ cik: 1 }, ...others]);
    const i = frozen(m);
    const [one, none, up] = [plain(params).project(i), moved(params, weights).project({ ...i, ranks: {} }), moved(params, weights).project({ ...i, ranks: { trend: 0.5 } })];
    assert.deepEqual(none, one);
    assert.ok("months3" in up && "months3" in one && up.months3.p50 > one.months3.p50 && up.months3.above > one.months3.above);
    assert.equal(shiftOf({ ...weights, trend: 9 }, { trend: 0.5 }), 0.5);
    assert.throws(() => moved(params, weights).project(i), /ranks/);
  });

  it("works out the figures, and leaves unknown what is unknown", () => {
    const f = { sales: 120, salesBefore: 100, operatingIncome: 24, operatingIncomeBefore: 10, netIncome: -5, cash: 30, debt: 10 };
    const got = figureFeatures(f, 200);
    assert.ok(Math.abs(got["sales growth"]! - 0.2) < 1e-12 && Math.abs(got["margin change"]! - 0.1) < 1e-12);
    assert.equal(got.valuation, -0.025);
    assert.equal(got["net cash"], 0.1);
    assert.deepEqual(figureFeatures({ ...f, sales: null, debt: null }, 200), { valuation: -0.025, "sales growth": null, "margin change": null, "net cash": null });
    assert.deepEqual(Object.values(figureFeatures(null, 200)), [null, null, null, null]);
  });

  it("adds up four quarters of the last report known at the moment, never a later one", async () => {
    const { known } = (await import(new URL("../../../apps/web/lib/falcon/financials.ts", import.meta.url).href)) as { known: Known };
    const day = (s: string) => Date.parse(s);
    const ends = ["2023-06-30", "2023-09-30", "2023-12-31", "2024-03-31", "2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31"];
    const row = (figure: string, end: string, value: number, more: Partial<FigureRow> = {}): FigureRow => ({ figure, end, months: 3, value, currency: "USD", at: day(end) + 40 * 86_400_000, ...more });
    const f: Filings = {
      foreign: false,
      reports: ends.map((end) => ({ end, at: day(end) + 40 * 86_400_000 })),
      rows: [...ends.flatMap((end, i) => [row("revenue", end, 10 + i), row("netIncome", end, 1)]), row("operatingIncome", "2025-03-31", 9, { months: 12 }), row("cash", "2025-03-31", 5, { months: 0 }), row("debt", "2024-12-31", 7, { months: 0 })],
    };
    const at = day("2025-06-02T20:00:00Z") / 1000;
    const now = figuresAt(f, at, known);
    // Debt was only in the report before: not known. Operating income is there as a year.
    assert.deepEqual(now, { sales: 62, salesBefore: 46, operatingIncome: 9, operatingIncomeBefore: null, netIncome: 4, cash: 5, debt: null });
    const later = { ...f, reports: [...f.reports, { end: "2025-06-30", at: at * 1000 }], rows: [...f.rows, row("revenue", "2025-03-31", 1e9, { at: at * 1000 }), row("revenue", "2025-06-30", 1e9, { at: at * 1000 + 1 })] };
    assert.deepEqual(figuresAt(later, at, known), now);
    assert.equal(figuresAt({ ...f, foreign: true }, at, known), null);
    assert.equal(figuresAt({ ...f, rows: f.rows.map((r) => ({ ...r, currency: "EUR" })) }, at, known)!.sales, null);
    assert.equal(figuresAt(f, day("2025-12-01") / 1000, known), null);
    assert.equal(figuresAt(null, at, known), null);
  });

  it("counts insiders and results only up to the day", () => {
    const bought = new Map([[1, [{ at: 10, value: 5 }, { at: 20, value: 7 }, { at: 31, value: 1000 }]]]);
    assert.equal(insidersOf(bought, 1, 10, 30, 100), 0.07);
    const closes = [100, 200, 300, 400, 500];
    const moves = [0.01, 0.1, 0.05, 0.02];
    // Out at 150: the session that ends at 200 is its first, the one that ends at 300 the second.
    assert.ok(Math.abs(reactionOf([150], closes, moves, [0, 0, 0, 0], 0.01)! - 11) < 1e-9);
    // Of the one at 450 only the first session is over, so the one before still counts.
    assert.equal(reactionOf([150, 450], closes, moves, [0, 0, 0, 0], 0.01), reactionOf([150], closes, moves, [0, 0, 0, 0], 0.01));
    assert.equal(reactionOf([450], closes, moves, [0, 0, 0, 0], 0.01), null);
  });

  it("asks for figures as of the close of the start day, and nothing that is filed later moves a rank", () => {
    const m = marketOf([{ cik: 1 }, ...others]);
    const closes = DAYS.map((d) => Date.parse(`${d}T21:00:00Z`) / 1000);
    const at = closes[D]!;
    const row = (late: number) => {
      const extra = {
        // A report from before the day, and one with a wrong value from one second after its close.
        financials: (cik: number, now: number) => ({ sales: now >= at + 1 ? late : 100 + cik, salesBefore: 100, operatingIncome: 1, operatingIncomeBefore: 1, netIncome: cik === 1 ? 5 : null, cash: 1, debt: 2 }),
        bought: new Map([[1, [{ at: at - 9, value: 1e6 }, { at: at + 1, value: late }]]]),
        releases: new Map([[1, [closes[D - 20]! - 9, at + 1]]]), closes, gone: new Set<number>(),
      };
      return buildRows(m, [DAYS[D]!], shares, rates, extra, null).rows.find((r) => r.cik === 1)!.ranks;
    };
    assert.deepEqual(row(1), row(1e12));
    // Only company 1 has a market value: its sales grew least of all.
    assert.equal(row(1)[2], -0.5);
  });

  it("gives a stock the ranks and the points in the daily job that it had in the test", () => {
    const m = marketOf([{ cik: 1 }, { cik: 2, name: "Invented Acquisition Corp." }, ...others]);
    const signals = {
      financials: (cik: number) => ({ sales: 100 + cik, salesBefore: 100, operatingIncome: 1, operatingIncomeBefore: 2, netIncome: 5, cash: 1, debt: 2 }),
      bought: new Map([[1, [{ at: Date.parse(`${DAYS[D - 3]}T21:00:00Z`) / 1000, value: 1e6 }]]]), releases: new Map(), closes: DAYS.map((d) => Date.parse(`${d}T21:00:00Z`) / 1000),
    };
    const inputs = withRanks(m, D, freezeDay(m, D, shares, rates, params), shares, signals);
    assert.deepEqual(inputs.find((i) => i.cik === 2)!.ranks, {});
    const { rows } = buildRows(m, [DAYS[D]!], shares, rates, { ...signals, gone: new Set() }, null);
    assert.equal(rows.length, inputs.length - 1);
    for (const r of rows) assert.deepEqual(FEATURES.map((f) => inputs.find((i) => i.cik === r.cik)!.ranks![f]), r.ranks);
    const model = moved(params, { ...weights, "sales growth": 0.3 });
    const i = inputs.find((x) => x.cik === 1)!;
    const got = run(model, i);
    const said = saidByV2(rows, saidByV1(rows, params), () => ({ ...weights, "sales growth": 0.3 }));
    const k = rows.findIndex((r) => r.cik === 1);
    assert.ok("months3" in got && Math.abs(got.months3.p50 / i.closes.at(-1)! - Math.exp(said.middle[k]!)) < 1e-12);
    assert.ok("none" in model.project(inputs.find((x) => x.cik === 2)!));
  });

  it("finds a feature that matters, and the verdict lets it replace version 1 only when it is clearly better", () => {
    const next = dice(11);
    const noise = () => next() + next() + next() + next() - 2;
    const rows = Array.from({ length: 9000 }, (_, i) => {
      // Half of them move three times as much as the others.
      const daily = i % 2 ? 0.03 : 0.01;
      const own = new Float64Array(TRIED.length).fill(daily);
      return { cik: i, day: i % 36, month: `2025-0${1 + Math.floor((i % 36) / 4)}`, size: SIZES[(i >> 1) % 4]!, sector: "Energy", n: 252, own, usual: own, plain: daily * (1 + (i % 3)), average: 0.03, beta: 1, rate3: 0.04, rate12: 0.04, y3: 0, y12: null, early: false, gone: false, ranks: FEATURES.map(() => next() - 0.5) } satisfies Row;
    });
    const y = rows.map((r) => r.own[0]! * Math.sqrt(63) * (0.8 * r.ranks[0]! + noise()));
    rows.forEach((r, i) => ((r as Row).y3 = y[i]!));
    const chosen = { ...params, middle: "close" as const };
    const one = saidByV1(rows, chosen);
    const fit = fitV2(rows, y, one, false);
    assert.ok(Math.abs(fit.weights.trend - 0.8) < 0.1 && Math.abs(fit.weights.valuation) < 0.1);
    const v1 = { ...chosen, shape: { all: shapeOf(y, one, () => true) }, compared: { a: shapeOf(y, saidByA(rows), () => true, [0.1, 0.25, 0.5, 0.75, 0.9]), b: shapeOf(y, saidByB(rows), () => true, [0.1, 0.25, 0.5, 0.75, 0.9]) } };
    const good = judge(rows, { v1, v2: fit.weights }, 63)!;
    assert.equal(good.v1.passed, true);
    assert.equal(good.v2!.replaces, true);
    assert.equal(judge(rows, { v1, v2: { ...fit.weights, trend: 0 } }, 63)!.v2!.replaces, false);
    // Ranges that are half as wide hold too little: failed, whatever the loss.
    assert.equal(judge(rows, { v1: { ...v1, shape: { all: v1.shape.all.map((z) => z / 2) } }, v2: null }, 63)!.v1.passed, false);
    assert.equal(judge(rows, { v1, v2: null }, 252), null);
  });

  it("ranks with ties, and finds weights that a penalty makes smaller", () => {
    assert.deepEqual(ranksOf([3, 1, null, 2]), [0.5, -0.5, 0, 0]);
    assert.deepEqual(ranksOf([0, 0, 0, 1]), [-0.16666666666666669, -0.16666666666666669, -0.16666666666666669, 0.5]);
    const next = dice(5);
    const x = Float64Array.from({ length: 4000 }, () => next() - 0.5);
    const y = Float64Array.from({ length: 2000 }, (_, i) => 2 * x[i * 2]! - x[i * 2 + 1]!);
    const free = ridge(x, y, 2, 1e-9);
    assert.ok(Math.abs(free[0]! - 2) < 1e-5 && Math.abs(free[1]! + 1) < 1e-5);
    assert.ok(Math.abs(ridge(x, y, 2, 0.3)[0]!) < 1);
  });
});

describe("Treasury rates", () => {
  it("reads the table and gives the day before", () => {
    const r = ratesIn('Date,"1 Mo","3 Mo","1 Yr"\n01/03/2025,4.44,4.34,4.18\n01/02/2025,4.45,,4.17\n12/31/2024,4.40,4.37,4.16\n');
    assert.deepEqual(r.map((x) => x.day), ["2024-12-31", "2025-01-03"]);
    assert.equal(rateBefore(r, "2025-01-03")!.months3, 0.0437);
    assert.equal(rateBefore(r, "2025-02-03"), null);
  });
});
