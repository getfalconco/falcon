// Run: node <tsx cli> --test apps/web/lib/desk/tools/lookup.test.ts
// Every request is answered by a mocked fetch; nothing leaves the machine.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { resetIpos } from "../ipos";
import { deskToolCommand } from "./command";
import { deskToolLabel, runDeskTool } from "./index";
import {
  SOURCE,
  actTicker,
  buildIndex,
  issuerName,
  normalizeName,
  parseSecExchange,
  parseTraderFile,
  prepareQuery,
  resetLookup,
  searchListings,
  searchSymbolIndex,
  secTickerType,
  securityType,
  type RawListing,
} from "./lookup";
import { resetSec } from "./sec";

const NASDAQ = `Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares
AAPL|Apple Inc. - Common Stock|Q|N|N|100|N|N
AACI|Armada Acquisition Corp. III - Class A Ordinary Share|G|N|N|100|N|N
AACIU|Armada Acquisition Corp. III - Units|G|N|N|100|N|N
AACIW|Armada Acquisition Corp. III - Warrant|G|N|N|100|N|N
CHWM|Chilwa Minerals Limited - American Depository Shares|S|N|N|100|N|N
GOOGL|Alphabet Inc. - Class A Common Stock|Q|N|N|100|N|N
LYCA|Lycia Therapeutics, Inc. - Common Stock|Q|N|N|100|N|N
PLTR|Palantir Technologies Inc. - Class A Common Stock|Q|N|N|100|N|N
SPCX|Space Exploration Technologies Corp. - Class A Common Stock|Q|N|N|100|N|N
ZTST|Nasdaq Test Issue - Common Stock|S|Y|N|100|N|N
File Creation Time: 1127202621:33|||||||`;

const OTHER = `ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol
APLE|Apple Hospitality REIT, Inc. Common Shares|N|APLE|N|100|N|APLE
BRK.B|Berkshire Hathaway Inc. New Common Stock|N|BRK.B|N|40|N|BRK.B
JPM|JP Morgan Chase & Co. Common Stock|N|JPM|N|40|N|JPM
JPM$C|J P Morgan Chase & Co Depositary Shares, each representing a 1/400th interest in a share of 6.00% Non-Cumulative  Preferred Stock, Series EE|N|JPMpC|N|100|N|JPM-C
SPCM|Tradr 2X Long SpaceX Daily ETF|Z|SPCM|Y|100|N|SPCM
T|AT&T Inc.|N|T|N|100|N|T
TBB|AT&T Inc. 5.350% Global Notes due 2066|N|TBB|N|100|N|TBB
File Creation Time: 1127202621:34|||||||`;

const SEC = {
  fields: ["cik", "name", "ticker", "exchange"],
  data: [
    [320193, "Apple Inc.", "AAPL", "Nasdaq"],
    [1652044, "Alphabet Inc.", "GOOGL", "Nasdaq"],
    [1067983, "BERKSHIRE HATHAWAY INC", "BRK-B", "NYSE"],
    [19617, "JPMORGAN CHASE & CO", "JPM", "NYSE"],
    [19617, "JPMORGAN CHASE & CO", "JPM-PC", "NYSE"],
    [1046179, "TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD", "TSMWF", "OTC"],
    [1806540, "Lycia Therapeutics, Inc.", "LYCA", "Nasdaq"],
  ],
};

function index(extra: RawListing[] = []) {
  return buildIndex([parseSecExchange(SEC), parseTraderFile(NASDAQ, "nasdaq").rows, parseTraderFile(OTHER, "other").rows, extra]);
}
const top = (q: string, idx = index()) => searchListings(idx, prepareQuery(q)).map((h) => `${h.listing.ticker}:${h.match}`);

/* ------------------------------------------------------------------ parsing */

test("names: legal suffixes, filler and punctuation are dropped the same way on both sides", () => {
  assert.equal(normalizeName("Apple Inc."), "apple");
  assert.equal(normalizeName("Palantir Technologies Inc. Class A"), "palantir technologies");
  assert.equal(normalizeName("The Coca-Cola Company"), "coca cola");
  assert.equal(normalizeName("AT&T Inc."), "att");
  assert.equal(normalizeName("Procter & Gamble Co"), "procter gamble");
  assert.equal(normalizeName("J.M. Smucker Co"), "jm smucker");
  assert.equal(normalizeName("Berkshire Hathaway Holdings"), "berkshire hathaway");
  assert.equal(normalizeName("Aspen Neuroscience hisseleri"), "aspen neuroscience");
  assert.equal(normalizeName("Türk Hava Yolları A.Ş."), "turk hava yollari");
  assert.equal(normalizeName("Holdings Inc"), "holdings inc", "a name of filler only is kept");
});

test("Nasdaq Trader files: issuer, exchange, type; test issues and the footer left out", () => {
  const n = parseTraderFile(NASDAQ, "nasdaq");
  assert.equal(n.asOf, "2026-11-27 21:33");
  assert.ok(!n.rows.some((r) => r.ticker === "ZTST"), "test issue dropped");
  const by = Object.fromEntries(n.rows.map((r) => [r.ticker, r]));
  assert.deepEqual([by.AAPL!.name, by.AAPL!.exchange, by.AAPL!.type], ["Apple Inc.", "Nasdaq Global Select", "common"]);
  assert.deepEqual([by.AACIU!.type, by.AACIW!.type, by.CHWM!.type], ["unit", "warrant", "ADR"]);
  const o = Object.fromEntries(parseTraderFile(OTHER, "other").rows.map((r) => [r.ticker, r]));
  assert.equal(o.APLE!.name, "Apple Hospitality REIT, Inc.");
  assert.equal(o["JPM.PC"]!.type, "preferred");
  assert.deepEqual([o.SPCM!.type, o.SPCM!.exchange], ["ETF", "Cboe BZX"]);
  assert.deepEqual([o.T!.type, o.TBB!.type], ["common", "note"]);
  assert.equal(issuerName("Agilent Technologies, Inc. Common Stock", false), "Agilent Technologies, Inc.");
  assert.equal(securityType("iPath Bloomberg Commodity ETN", true), "ETN");
  assert.equal(actTicker("JPM$C"), "JPM.PC");
  assert.equal(actTicker("XYZ+"), "XYZ.WS");
  assert.equal(secTickerType("JPM.PC"), "preferred");
  assert.equal(secTickerType("AAPL"), "equity");
});

test("merge: one row per ticker, SEC's name, Nasdaq Trader's exchange and type, every source named", () => {
  const brk = index().find((l) => l.ticker === "BRK.B")!;
  assert.equal(brk.name, "Berkshire Hathaway Inc");
  assert.equal(brk.exchange, "NYSE");
  assert.equal(brk.type, "common");
  assert.deepEqual(brk.sources, [SOURCE.sec, SOURCE.other]);
  const tsm = index().find((l) => l.ticker === "TSMWF")!;
  assert.deepEqual([tsm.exchange, tsm.type], ["OTC", "equity"]);
});

/* ------------------------------------------------------------------ ranking */

test("ranking: ticker over exact name over prefix over contains", () => {
  assert.deepEqual(top("AAPL").slice(0, 1), ["AAPL:ticker"]);
  assert.deepEqual(top("apple").slice(0, 2), ["AAPL:exact name", "APLE:name starts with"]);
  assert.deepEqual(top("Apple Inc").slice(0, 1), ["AAPL:exact name"], "suffix in the query is ignored");
  assert.deepEqual(top("brk.b").slice(0, 1), ["BRK.B:ticker"]);
  assert.deepEqual(top("berkshire"), ["BRK.B:name starts with"]);
  const hits = searchListings(index(), prepareQuery("hospitality"));
  assert.deepEqual(hits.map((h) => [h.listing.ticker, h.match, h.score]), [["APLE", "name contains", 50]]);
});

test("ranking: common before units, warrants and preferreds of the same issuer", () => {
  assert.deepEqual(top("Armada Acquisition"), ["AACI:name starts with", "AACIU:name starts with", "AACIW:name starts with"]);
  assert.deepEqual(top("JPMorgan").slice(0, 2), ["JPM:alias", "JPM.PC:alias"]);
  assert.deepEqual(top("AT&T").slice(0, 2), ["T:exact name", "TBB:exact name"]);
});

test("search box: ticker prefixes match, Nasdaq Trader's cased name is shown, warrants and units stay out", () => {
  const rows = (q: string) => searchSymbolIndex(index(), q).map((m) => `${m.ticker}:${m.name}`);
  assert.deepEqual(rows("AAC"), ["AACI:Armada Acquisition Corp. III"]);
  assert.deepEqual(rows("aaciw"), ["AACIW:Armada Acquisition Corp. III"], "the exact ticker still finds a warrant");
  assert.deepEqual(rows("berkshire"), ["BRK.B:Berkshire Hathaway Inc."]);
  assert.deepEqual(rows("apple").slice(0, 2), ["AAPL:Apple Inc.", "APLE:Apple Hospitality REIT, Inc."]);
  assert.deepEqual(rows("  "), []);
});

test("aliases and spelling: Google is Alphabet, SpaceX is Space Exploration Technologies ahead of SpaceX ETFs, a typo still finds Palantir", () => {
  assert.deepEqual(top("Google"), ["GOOGL:alias"]);
  assert.deepEqual(top("SpaceX"), ["SPCX:alias", "SPCM:name contains"]);
  assert.deepEqual(top("Palantr"), ["PLTR:close spelling"]);
  assert.deepEqual(top("Lycia Therapeutics hisseleri"), ["LYCA:exact name"]);
  assert.deepEqual(top("Databricks"), []);
});

test("a recent IPO from the calendar is found and carries its date", () => {
  const idx = index([{ ticker: "VVVV", name: "vVARDIS Holding AG", exchange: "NYSE", type: "recent IPO", ipoDate: "2026-11-13", source: SOURCE.ipos }]);
  const [hit] = searchListings(idx, prepareQuery("vvardis"));
  assert.equal(hit!.listing.ticker, "VVVV");
  assert.equal(hit!.listing.ipoDate, "2026-11-13");
});

/* ------------------------------------------------------------------ the tool */

type Handler = (url: string) => Response;
const realFetch = globalThis.fetch;
const realKey = process.env.FINNHUB_API_KEY;
let calls: string[] = [];

function mockFetch(routes: [RegExp, Handler][]) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    for (const [re, fn] of routes) if (re.test(url)) return fn(url);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

const NOW = Date.parse("2026-11-29T15:00:00Z");
const ctx = { now: () => NOW, timeoutMs: 8_000 };
const bigSec = { fields: SEC.fields, data: [...SEC.data, ...Array.from({ length: 1_200 }, (_, i) => [9_000_000 + i, `Filler Company ${i}`, `F${i}`, "OTC"])] };
const pad = (file: string) => {
  const [head, ...rows] = file.split("\n");
  const footer = rows.pop()!;
  return [head, ...rows, ...Array.from({ length: 600 }, (_, i) => `Q${i}|Padding Name ${i} Common Stock|N|Q${i}|N|100|N|Q${i}`), footer].join("\n");
};
const listRoutes: [RegExp, Handler][] = [
  [/company_tickers_exchange\.json$/, () => new Response(JSON.stringify(bigSec))],
  [/nasdaqlisted\.txt$/, () => new Response(pad(NASDAQ))],
  [/otherlisted\.txt$/, () => new Response(pad(OTHER))],
  [/calendar\/ipo/, () => new Response(JSON.stringify({ ipoCalendar: [{ date: "2026-11-13", exchange: "NYSE", name: "vVARDIS Holding AG", status: "priced", symbol: "VVVV" }] }))],
];

beforeEach(() => {
  resetLookup();
  resetIpos();
  resetSec();
  process.env.FINNHUB_API_KEY = "test-key";
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.FINNHUB_API_KEY;
  else process.env.FINNHUB_API_KEY = realKey;
});

test("lookup: local lists answer first and Finnhub's search is not called", async () => {
  mockFetch(listRoutes);
  const r = await runDeskTool("lookup", { query: "Lycia Therapeutics" }, ctx);
  assert.equal(r.ok, true, r.content);
  const body = JSON.parse(r.content);
  assert.equal(body.found, true);
  assert.deepEqual(body.matches[0], { ticker: "LYCA", name: "Lycia Therapeutics, Inc.", exchange: "Nasdaq Global Select", type: "common", sources: [SOURCE.sec, SOURCE.nasdaq], match: "exact name" });
  assert.ok(!calls.some((u) => /\/search\?/.test(u)), "no live search");
  assert.equal(body.checked.find((c: { source: string }) => c.source === SOURCE.finnhub).status, "not needed");
  const ipo = JSON.parse((await runDeskTool("lookup", { query: "vVARDIS" }, ctx)).content);
  assert.equal(ipo.matches[0].ticker, "VVVV");
  assert.equal(ipo.matches[0].ipoDate, "2026-11-13");
});

test("lookup: nothing local, then Finnhub; nothing anywhere names every source checked", async () => {
  mockFetch([...listRoutes, [/\/search\?q=Databricks/, () => new Response(JSON.stringify({ count: 0, result: [] }))]]);
  const body = JSON.parse((await runDeskTool("lookup", { query: "Databricks" }, ctx)).content);
  assert.equal(body.found, false);
  assert.deepEqual(body.matches, []);
  assert.ok(calls.some((u) => /\/search\?q=Databricks&exchange=US/.test(u)));
  for (const s of [SOURCE.sec, SOURCE.nasdaq, SOURCE.other, SOURCE.ipos, SOURCE.finnhub]) assert.ok(body.note.includes(s), s);
  assert.match(body.note, /listed so recently/);
});

test("lookup: a Finnhub-only listing is returned with its source; a source that fails is reported, not fatal", async () => {
  mockFetch([
    ...listRoutes.filter(([re]) => !re.test("otherlisted.txt")),
    [/otherlisted\.txt$/, () => new Response("down", { status: 503 })],
    [/\/search\?q=/, () => new Response(JSON.stringify({ result: [{ description: "NEWCO HOLDINGS INC", displaySymbol: "NWCO", symbol: "NWCO", type: "Common Stock" }] }))],
  ]);
  const body = JSON.parse((await runDeskTool("lookup", { query: "Newco" }, ctx)).content);
  assert.equal(body.found, true);
  assert.deepEqual(body.matches[0], { ticker: "NWCO", name: "Newco Holdings Inc", exchange: "US (Finnhub)", type: "common", sources: [SOURCE.finnhub], match: "exact name" });
  assert.equal(body.checked.find((c: { source: string }) => c.source === SOURCE.other).status, "unavailable");
});

test("lookup: input checks, label and command", async () => {
  mockFetch([]);
  const r = await runDeskTool("lookup", { query: "  " }, ctx);
  assert.equal(r.ok, false);
  assert.match(JSON.parse(r.content).error, /query is required/);
  assert.equal(calls.length, 0);
  assert.equal(deskToolLabel("lookup", { query: "SpaceX" }, "running"), 'Looking up "SpaceX" in US listings');
  assert.equal(deskToolCommand("lookup", { query: "SpaceX" }).cmd, "/lookup SpaceX");
  assert.equal(deskToolCommand("lookup", { query: "Space Exploration" }).cmd, '/lookup "Space Exploration"');
});
