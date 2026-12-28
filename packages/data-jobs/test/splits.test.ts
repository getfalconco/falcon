import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCompany, factorsIn, plain, ratioFor, suspectsIn, verdict, type Bar } from "../src/splits.ts";

const day = { date: "2026-11-20", before: "2026-11-19" };
const ratio = (html: string, gap: number, dollars = 1) => ratioFor(plain(html), { ...day, gap, dollars })?.ratio ?? null;

test("a filing's own words give the ratio, however they are written", () => {
  assert.equal(ratio("<p>effects a <b>one-for-twenty</b> (1:20) reverse stock split on November&nbsp;20, 2026</p>", 17), 1 / 20);
  assert.equal(ratio("a 1-for-48 reverse split, trading adjusted at the open on November 20, 2026", 40), 1 / 48);
  assert.equal(ratio("every twenty-five (25) shares of common stock issued and outstanding were combined into one (1) share, effective November 20, 2026", 24), 1 / 25);
  assert.equal(ratio("an eight-for-one forward stock split; split-adjusted trading begins November 20, 2026", 1 / 8.4), 8);
  assert.equal(ratio("a stock split in the form of a stock dividend: 7 additional shares for each share held, November 20, 2026", 1 / 8.1), 8);
  assert.equal(ratio("the share consolidation of 1 post-consolidation share for every 150 shares, November 20, 2026", 144), 1 / 150);
});

test("numbers in words", () => {
  assert.equal(plain("two hundred and twenty (220), twenty-five, one-for-ten, ten thousand (10,000), one hundred fifty, seven-for-one"), "220, 25, 1-for-10, 10000 (10,000), 150, 7-for-1");
});

test("a range the holders voted on, another ratio or no split at all proves nothing", () => {
  assert.equal(ratio("approved a reverse stock split at a ratio in the range of 1-for-5 to 1-for-50, November 20, 2026", 45), null);
  assert.equal(ratio("a reverse stock split at a ratio ranging from 1-for-3 to 1-for-9, November 20, 2026", 7), null);
  assert.equal(ratio("a 1-for-10 reverse stock split on November 20, 2026", 45), null);
  assert.equal(ratio("the trial missed its endpoint on November 20, 2026, with 1 to 5 patients", 0.2), null);
  // Without the day in the text the ratio has to fit closely.
  assert.equal(ratio("following the 1-for-10 reverse stock split", 7.5), null);
  assert.equal(ratio("following the 1-for-10 reverse stock split", 9.7), 1 / 10);
});

test("two splits on one day count together", () => {
  const both = "On November 20, 2026 the company completed a 1-for-10 reverse stock split. It then completed a 5-for-1 forward stock split.";
  assert.equal(ratio(both, 1.97), 1 / 2);
  assert.equal(ratio(both, 1.3), null);
});

test("a small jump is looked into when a charter filing is close", () => {
  const bars = Array.from({ length: 25 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, open: i === 24 ? 1.82 : 1, close: i === 24 ? 1.8 : 1, volume: i === 24 ? 5000 : 1000, split: null }));
  assert.equal(suspectsIn(1, bars).length, 0);
  assert.deepEqual(suspectsIn(1, bars, (d) => d === "2026-10-25").map((s) => s.date), ["2026-10-25"]);
});

test("a time of day is not a ratio", () => {
  const filing = (at: string, k: string) => `effects a ${k} stock split, effective at ${at} on November 20, 2026`;
  assert.equal(ratio(filing("4:01 p.m. Eastern time", "3-for-1 forward"), 1 / 3.13), 3);
  assert.equal(ratio(filing("12:01 a.m.", "reverse"), 11.5), null);
  assert.equal(ratio(filing("5:30 PM ET", "reverse"), 6), null);
  assert.equal(ratio(filing("16:05 (New York time)", "reverse"), 3.2), null);
  assert.equal(ratio(filing("12:01 a.m.", "1:12 reverse"), 11.5), 1 / 12);
});

test("an older split that is only retold proves nothing", () => {
  assert.equal(ratio("figures as of November 20, 2026 reflect the 8 to 1 share consolidation on May 18, 2026", 8.2), null);
  assert.equal(ratio("on May 18, 2026, the company effected a share consolidation at a ratio of 8-to-1. November 20, 2026", 8.2), null);
  assert.equal(ratio("reflect the September 29, 2026 1-for-8 reverse stock split. November 20, 2026", 8.2), null);
  // The day of the approval is not the day of the split.
  assert.equal(ratio("a share consolidation on a 8:1 basis, approved by the board on May 6, 2026, takes effect on November 20, 2026", 8.2), 1 / 8);
  assert.equal(ratio("including the 1-for-11 reverse split effected in July 2026. November 20, 2026", 9), null);
  assert.equal(ratio("a 1-for-10 reverse split on July 8, 2025 and a 1-for-10 reverse split on November 20, 2026", 10.8), 1 / 10);
  // On a day with much trade the day has to stand close to the ratio.
  const far = `the 2.5-for-1 share consolidation of the existing shares ${"and more text ".repeat(100)} November 20, 2026`;
  assert.equal(ratio(far, 1.9, 200), null);
  assert.equal(ratio("a 1-for-2 reverse split effective November 20, 2026", 1.9, 200), 1 / 2);
});

test("the direction has to fit, and an ADS that stands for more shares is worth more", () => {
  assert.equal(ratio("the reverse share split at 1-for-10 will not be effectuated, November 20, 2026", 0.095), null);
  assert.equal(ratio("a 10 for 1 share consolidation on November 20, 2026", 0.1), null);
  assert.equal(ratio("a 10 for 1 share consolidation on November 20, 2026", 9.5), 1 / 10);
  assert.equal(ratio("a 38-for-1 forward stock split, November 20, 2026", 1 / 23), 38);
  assert.equal(ratio("the drug combination: 5 to 3 patients, hazard ratio, November 20, 2026", 2.2), null);
  assert.equal(ratio("ADS ratio change from 1 ADS representing 10 ordinary shares to 1 ADS representing 2,160 ordinary shares, November 20, 2026", 195), 1 / 216);
  assert.equal(ratio("ratio change of its shares to ADSs, to adjust the ratio from 10:1 to 2,160:1, on November 20, 2026", 195), 1 / 216);
});

test("the ratio named most often wins over one that is only close", () => {
  const f = factorsIn(plain("1-for-10 reverse split. 1-for-10 reverse split. after the 1-for-8 reverse split of 2024"), day.date);
  assert.equal(f.find((x) => x.k === 10)!.at.length, 2);
  assert.equal(ratio("1-for-10 reverse split on November 20, 2026. The 1-for-10 reverse split follows the 1-for-8 reverse split of 2024", 8.4), 1 / 10);
});

test("only jumps are asked about", () => {
  const bars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, open: 100, close: 100, volume: 1000, split: null }));
  assert.deepEqual(suspectsIn(1, bars), []);
  const with3for2 = bars.map((b, i) => (i < 25 ? b : { ...b, open: 66, close: 67, volume: 1500 }));
  assert.deepEqual(suspectsIn(1, with3for2).map((s) => s.date), ["2026-01-26"]);
  const fell = with3for2.map((b, i) => (i === 25 ? { ...b, volume: 90_000 } : b));
  assert.deepEqual(suspectsIn(1, fell), []);
});

test("a jump without a filing: a break with ordinary trade, a real move with the trade that news brings", () => {
  const jump = { cik: 1, date: "2026-11-20", before: "2026-11-19", last: 10, gap: 1, dollars: 1, shares: 1, recorded: null, ratio: null };
  const of = (o: Partial<Parameters<typeof verdict>[0]>) => verdict({ ...jump, ...o });
  assert.equal(of({ gap: 48, dollars: 200 }), "break");
  assert.equal(of({ gap: 5, dollars: 3 }), "break");
  assert.equal(of({ gap: 5, dollars: 100 }), null);
  assert.equal(of({ gap: 3, dollars: 100, shares: 0.3 }), "break");
  assert.equal(of({ gap: 0.2, dollars: 40 }), null);
  assert.equal(of({ gap: 0.2, dollars: 1 }), "break");
  assert.equal(of({ gap: 0.2, dollars: 40, before: "2026-10-19" }), "break");
  assert.equal(of({ gap: 1.5, dollars: 1 }), null);
  // Recorded from the prices: kept, unless a cheap share would have been split. A filing's ratio goes first.
  assert.equal(of({ gap: 0.66, recorded: 1.5, last: 100 }), 1.5);
  assert.equal(of({ gap: 0.66, recorded: 1.5, last: 0.6 }), "break");
  assert.equal(of({ gap: 11, recorded: 0.1, ratio: 1 / 12 }), 1 / 12);
});

test("a ratio that a filing names goes before two that only fit together", async () => {
  const filings = [
    { accession: "0000000001-26-000002", at: "2026-11-20", text: "Warrants. 1 for 37.2 reverse split. Later 10-for-1 forward split. November 20, 2026" },
    { accession: "0000000001-26-000001", at: "2026-11-17", text: "The board approved a 4 for 15 reverse share split. Trading starts on November 20, 2026" },
  ];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const f = filings.find((x) => String(url).includes(x.accession));
    const recent = { accessionNumber: filings.map((x) => x.accession), filingDate: filings.map((x) => x.at), acceptanceDateTime: filings.map((x) => `${x.at}T13:00:00.000Z`), form: ["6-K", "6-K"], items: ["", ""] };
    return new Response(f ? f.text : JSON.stringify({ filings: { recent } }));
  }) as typeof fetch;
  try {
    const jump = { ...day, cik: 1, last: 0.26, gap: 4.118, dollars: 5, shares: 2, recorded: null };
    const asked = async () => (await checkCompany(1, [jump]))[0]!;
    assert.equal((await asked()).ratio, 4 / 15);
    // Alone, the two count together.
    filings.pop();
    assert.equal((await asked()).ratio, 10 / 37.2);
  } finally {
    globalThis.fetch = real;
  }
});
