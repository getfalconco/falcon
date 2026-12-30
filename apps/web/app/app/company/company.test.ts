// Run: pnpm --filter web test
// The page of a company as it is sent: with the right to see prices and without. No name and no number here is a real one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React, { Suspense, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/lib/falcon/db";
import { TERMS_VERSION } from "@/lib/terms";
import { guarded } from "../data/read";
import { flow } from "../workflows/fixtures/small";
import type { ShownForecast } from "../forecast/types";
import { KEYS, type NumbersFile } from "../numbers/file";
import type { FilesPack } from "../workflows/pack-files";
import type { Time } from "../workflows/saved";
import type { Placed } from "../workflows/together";
import { DAYS, LAST, NONE, dayAt, market, moment, reports, row, series } from "./invented";
import { loadCompany, loadMore, readShown, tickerIn, type CompanyData, type More } from "./load";
import { marksOf, resultsText } from "./marks";
import { closesOf, lastCloseOf, pricedFacts } from "./prices";
import { FORECAST_TESTED, forecastFor, moveAfter, releasesOf } from "./results";
import { level, lowUnder, squaresOf } from "./bars";
import type { placesOf as Places } from "./Simple";
import { positionsIn, reactsOf, tradesIn, yoursOf } from "./yours";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
process.env.FALCON_READER_DATABASE_URL = "postgres://nobody@localhost/test";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";
console.error = () => {};

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
(React as { cache?: unknown }).cache = (work: unknown) => work;
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

/* ------------------------------------------------------------------ an invented company with everything there is */

const Q = "2026-09-30";
const RELEASES = ["2025-05-01", "2025-07-31", "2025-10-30", "2026-01-29", "2026-04-30", "2026-07-30", "2026-10-29"];
/** 300 days at 40, then a rise by 7.77% after the last results, and 53.31 on the last day. */
const close = (d: number) => (d === LAST ? 53.31 : d > dayAt("2026-10-29") ? 43.108 : 40);
const FULL = reports([
  ...series("revenue", 3, Q, [81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 99].map((n) => n * 1e6)),
  ...series("netIncome", 3, Q, [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 9].map((n) => n * 1e6)),
  ...series("freeCash", 3, Q, Array(12).fill(7e6), { worked: true }),
  ...series("revenue", 12, "2025-12-31", [300e6, 320e6, 340e6]),
  row("cash", Q, 0, 61e6),
  row("debt", Q, 0, 22e6),
  ...["2025-07-15", "2025-10-15", "2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"].map((d) => row("shares", d, 0, 1e7, { at: Date.parse(d) + 5 * 86_400_000 })),
]);
const records = {
  insider: [
    { at: Date.parse("2026-12-24T03:00:00Z"), side: "sold" as const, value: 1_234_567, role: "CEO" as const, planned: true, url: "https://www.sec.gov/i" },
    { at: Date.parse("2026-12-20T03:00:00Z"), side: "bought" as const, value: 900, role: "10% owner" as const, planned: false, url: "https://evil.example/i" },
  ],
  buybacks: [{ at: Date.parse("2026-12-22T14:00:00Z"), kind: "new" as const, amount: null, url: "https://www.sec.gov/b" }],
};
/** What was counted for "The numbers": every reading of company 0 is 0.917 and `clear` or not, and nothing is known of the other one. */
const countedAs = (clear: "behind" | null) => ({
  ...{ built: "2026-12-28T00:00:00Z", day: DAYS[LAST] },
  readings: Object.fromEntries(KEYS.map((key) => [key, { value: [0.917, null], below: [610, null], same: [0, null], stocks: 1001, group: [0, null], groups: [{ cases: 48_213, middle: 0.0247, clear: key === "rsi" ? clear : null }] }])),
}) as unknown as NumbersFile;
/** One of the eight is clear. */
const counted = countedAs("behind");
const pack = (more: Partial<FilesPack> = {}) => ({ numbers: counted, ...market([{ close, events: [...RELEASES.map((d): ["earnings", number] => ["earnings", moment(d, 8)]), ["buyback", moment("2026-02-02", 8)], ["late", moment("2026-12-01", 8)]], records, announced: LAST + 25 }, { close: () => 10 }]), ...more }) as FilesPack;
/** Whoever reads a price fails. */
const sealed = (more: Partial<FilesPack> = {}) => {
  const files = pack(more);
  for (const name of ["open", "close", "volume", "typical", "index", "numbers"]) Object.defineProperty(files, name, { get: () => assert.fail("a price was read") });
  return files;
};
const LOCKED = {
  ...{ day: "2026-12-21", close: 43.108, months3: 44.21, low: 31.13, mid: 57.37, high: 83.53, until: "2027-12-21", record: "3 months: 90 finished" },
  rows: [
    { name: "Sales", last: "$361.0M", low: "$370.4M", mid: "$398.6M", high: "$412.2M" },
    { name: "Profit margin", last: null, low: "7.4%", mid: "9.6%", high: "10.9%", note: "one-time losses left out" },
  ],
} satisfies ShownForecast;
/** The same as it stands in the database, locked today. */
const lockedToday = () => ({
  lock: { day: new Date().toISOString().slice(0, 10), until: "2027-12-21", tested: 51, rows: { profit: ["Sales", "Profit margin"] }, reasons: {} },
  row: { cik: 1, close: 43.108, months3: 44.21, low: 31.13, mid: 57.37, high: 83.53, measured: "profit", cells: "$361.0M|6.1%|$370.4M|7.4%|$398.6M|9.6%|$412.2M|10.9%", one_time: true, reason: "" },
});
const FORECAST = { forecast: 0.0613, lo50: 0.0217, hi50: 0.0819, lo80: 0.0067, hi80: 0.1423, report_date: "2027-01-28" };

const filing = (day: string, type: string) => ({ day, who: "1", accession: day + type, cik: "1", ticker: "A", company: "A Co", form: "8-K", items: [], type, strength: "medium", evidence: "x", url: "https://www.sec.gov/a", happened_on: null, accepted_at: new Date(`${day}T15:00:00Z`), seen_at: null });
const DAY_WITH = ["2026-12-22", "2026-11-02", "2026-10-01", "2026-09-01", "2026-08-03", "2026-07-01", "2026-06-01"];
let questions: string[] = [];
const base = (sql: string): unknown[] => {
  questions.push(sql);
  if (sql.includes("price_forecast_record")) return [];
  if (sql.includes("falcon.price_forecasts")) return [lockedToday()];
  if (sql.includes("earnings_forecast")) return [{ payload: FORECAST, day: "2026-12-23" }];
  if (sql.includes("falcon.prices")) return [{ day: "2026-12-24", open: 53, high: 54, low: 52, close: 53.31, volume: 1200 }];
  if (sql.includes("select sic")) return [{ sic: 3571 }];
  if (sql.includes("falcon.companies")) return [{ cik: "1", ticker: "A", name: "A Co", sector: null }];
  return sql.includes("origin") ? [{ day: "2026-12-22" }] : DAY_WITH.map((d) => filing(d, "buyback"));
};
type Given = Partial<Parameters<typeof loadCompany>[0]>;
const asked = (prices: boolean, more: Given = {}) => ({ ticker: "a", today: "2026-12-28", prices, query: (async (sql: string) => base(sql)) as unknown as Query, pack: async () => (prices ? pack() : sealed()), financials: async () => FULL, forecast: async (): Promise<ShownForecast> => LOCKED, failed: () => () => null, ...more });
const more = (prices: boolean, query: (sql: string) => unknown = base, page = 1) => loadMore({ cik: "1", page, today: "2026-12-28", prices, query: (async (sql: string) => query(sql)) as unknown as Query, failed: () => () => null });
const shownFor = async (prices: boolean, more: Given = {}) => (await loadCompany(asked(prices, more)))!.data;
const NOT_ALL = { page: 1, events: false, trades: false };
const router = (children: ReactNode) => createElement(AppRouterContext.Provider, { value: {} as AppRouterInstance }, children);
/** Without what the markup itself says: the names of styles, and links that open a new page. */
const plain = (html: string) => html.replace(/ (?:class|aria-hidden|target|rel)="[^"]*"/g, "");
/** Everything open, as the browser gets it: what is closed comes too, for the click. */
function allOpen() {
  const open = (props: { title: string; answer?: string; picture?: ReactNode; children?: ReactNode }) => createElement("div", null, createElement("h2", null, props.title), createElement("p", null, props.answer), props.picture, props.children);
  for (const name of ["./Question", "./Fold"]) {
    const at = require.resolve(name);
    require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports: { __esModule: true, default: open } } as unknown as NodeModule;
  }
}
allOpen();
async function render(data: CompanyData, shown = NOT_ALL, behind?: More, parts: object = {}) {
  const [{ default: Company }, { default: Everything }] = [await import("./Company"), await import("./Everything")];
  return plain(renderToStaticMarkup(router(createElement(Company, { data, shown, today: "2026-12-28", ...parts }, createElement(Everything, { data, shown, more: behind ?? (await more("prices" in data)) })))));
}

/* ------------------------------------------------------------------ who sees what */

/** Whatever a number of prices could look like on this page, and every word that would say that one is missing. */
const FROM_PRICES = /53\.3|43\.1|7\.8%|7\.77|\+23\.|44\.21|31\.13|57\.37|83\.53|361\.0|6\.1%|2\.2%|8\.2%|14\.2%|91\.7|0\.917|48,?213|2\.47/;
const WORDS = /price|closes?\b|chart|projection|valuation|expensive|forecast|usual move|dividend|owner only|events like these|not allowed|the numbers|average|\brsi\b|volatility|could be chance/i;

test("without the right to see prices none is read and nothing worked out from one is in the data, and no key or word tells of it", async () => {
  questions = [];
  const data = await shownFor(false, { forecast: async () => assert.fail("a forecast was asked for") });
  assert.deepEqual(["prices" in data, "forecast" in data], [false, false]);
  assert.doesNotMatch(JSON.stringify(data), FROM_PRICES);
  assert.doesNotMatch(JSON.stringify(data), WORDS);

  const mine = await shownFor(true);
  assert.match(JSON.stringify(mine.prices), FROM_PRICES);
  assert.deepEqual(mine.forecast, LOCKED);
  // Everything else is the same for both, but for what stands out, where a rule may need prices.
  const { prices: _, forecast: __, out, ...rest } = mine;
  const { out: free, ...others } = data;
  assert.deepEqual(rest, others);
  assert.ok(out.some((o) => WORDS.test(o.text)) && !free.some((o) => WORDS.test(o.text)));
  // What comes from the database for the part that is closed at first.
  questions = [];
  const behind = await more(false);
  assert.ok(!("nextMove" in behind) && !questions.some((q) => /locks/.test(q)));
  assert.deepEqual((await more(true)).nextMove!.middle, 0.0613);
  // Whoever may see prices and no forecast gets neither it nor a word of it.
  const without = await shownFor(true, { forecast: null });
  assert.ok(!("forecast" in without));
  assert.doesNotMatch(await render(without), /Falcon Forecast/);
});

let who = "tester@example.com";
const person = () => ({ id: "22222222-2222-4222-8222-222222222222", aud: "authenticated", email: who, email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
/** The page as Next.js calls it, with a database, a sign-in service and files of our own. */
function standIn() {
  const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
  const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
  replace(require.resolve("next/headers"), { cookies: () => ({ getAll: () => [{ name: "sb-test-auth-token", value: `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}` }], get: () => undefined, set: () => {} }), headers: () => new Headers({ host: "app.getfalcon.co" }) });
  const loader = require("node:module") as { _load: (name: string, ...rest: unknown[]) => unknown };
  const real = loader._load;
  loader._load = (name, ...rest) => (name === "server-only" ? {} : real(name, ...rest));
  replace(require.resolve("@/lib/falcon/db"), { isConnected: () => true, claimAlert: async () => null, read: async (sql: string) => base(sql) });
  const files = require.resolve("../workflows/pack-files");
  replace(files, { ...require(files), packNow: async () => pack() });
  const told = require.resolve("@/lib/falcon/financials");
  replace(told, { ...require(told), financialsOf: async () => FULL, allFinancials: async () => null });
  globalThis.fetch = (async (input: string) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("/user")) return Response.json(person());
    return Response.json(pathname.endsWith("/account_terms") ? [{ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" }] : []);
  }) as typeof fetch;
}
/** What the server sends: async components run, also those that come later, and what each component of the browser is given. */
async function sent(node: ReactNode, given: unknown[], late: unknown[] = []): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map((n) => sent(n, given, late)));
  if (!isValidElement(node)) return node;
  const { type, props } = node as ReactElement<Record<string, unknown>>;
  if (typeof type === "function" && type.constructor.name === "AsyncFunction") {
    if ("prices" in props) late.push(props.prices);
    return sent(await (type as (p: object) => Promise<ReactNode>)(props), given, late);
  }
  if (type === Suspense) return sent(props.children as ReactNode, given, late);
  const done: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) done[key] = isValidElement(value) || (key === "children" && Array.isArray(value)) ? await sent(value as ReactNode, given, late) : value;
  if (typeof type === "function") given.push(Object.fromEntries(Object.entries(done).filter(([, v]) => !isValidElement(v))));
  return createElement(type as string, { ...done, key: node.key });
}

test("the real page: a tester gets neither a number nor a word of it, not in the late parts and not in what the browser's components are given", async () => {
  standIn();
  const { default: Page } = require("./[ticker]/page") as { default: (props: object) => Promise<ReactNode> };
  const open = async (email: string) => {
    who = email;
    questions = [];
    const [given, late]: unknown[][] = [[], []];
    const page = await sent(await Page({ params: { ticker: "A" }, searchParams: {} }), given, late);
    return { late, html: plain(renderToStaticMarkup(router(page))), given: JSON.stringify(given), questions };
  };
  const owner = await open("owner@example.com");
  for (const words of [/53\.31|\$53<[^>]*>\.31/, /Is it expensive\?/, /Falcon Forecast<\/strong> Dec 2027/, /\$398\.6M/, /one-time losses left out/, /Tested on the past: direction right in 51 of 100/, /Price to a year of profit/, /After events like these/, /tested on only 77 results/, /\+7\.8%/, /usual move/]) assert.match(owner.html, words);
  const tester = await open("tester@example.com");
  // "Yours" is empty here. What a position is worth depends on what it is told of the right.
  assert.deepEqual([owner.late, tester.late], [[true, true], [false, false]]);
  for (const text of [tester.html, tester.given]) {
    assert.doesNotMatch(text, FROM_PRICES);
    assert.doesNotMatch(text, WORDS);
  }
  assert.ok(!tester.questions.some((q) => /locks|projection/.test(q)));
  // With a right to prices and none to the forecast there is no trace of it, and nobody asks for it.
  process.env.FALCON_PRICE_VIEWS = "testers";
  const half = await open("tester@example.com");
  delete process.env.FALCON_PRICE_VIEWS;
  assert.match(half.html, /53\.31|\$53<[^>]*>\.31/);
  for (const text of [half.html, half.given]) assert.doesNotMatch(text, /Falcon Forecast|2027 forecast|57\.37|44\.21/);
  assert.ok(!half.questions.some((q) => /price_forecast/.test(q)));
  // And still a full page, in the order of the other one, without a hole.
  const titles = (html: string) => [...html.matchAll(/<h[23][^>]*>(.*?)<\/h[23]>/g)].map((m) => m[1]);
  assert.deepEqual(titles(tester.html), ["Is it growing?", "What do its people do?", "What comes next?", "All events and figures", "Events", "Figures", "Buybacks", "Debt and cash", "Yours"]);
  assert.deepEqual(titles(owner.html), ["Falcon Forecast", "Is it growing?", "Is it expensive?", "What do its people do?", "What comes next?", "The numbers", "All events and figures", "Events", "After events like these", "Moves after results", "Figures", "Buybacks", "Debt and cash", "Yours"]);
  assert.match(tester.html, /Results expected around Jan 28/);
  // The routes that the page asks later refuse by themselves.
  const { GET } = require("../events/after/route") as { GET: (r: Request) => Promise<Response> };
  const route = await GET(new Request("https://app.getfalcon.co/events/after?kind=results&cik=1"));
  assert.equal(route.status, 404);
  assert.deepEqual(await route.json(), { problem: "Not found" });
  const { GET: candles } = require("./candles/route") as { GET: (r: Request) => Promise<Response> };
  const ask = (query: string) => candles(new Request(`https://app.getfalcon.co/company/candles${query}`));
  questions = [];
  const refused = await ask("?cik=1");
  assert.deepEqual([refused.status, await refused.json(), questions], [404, { problem: "Not found" }, []]);
  who = "owner@example.com";
  const daily = await ask("?cik=1");
  assert.deepEqual([daily.status, daily.headers.get("cache-control")], [200, "private, no-store"]);
  assert.deepEqual(await daily.json(), { days: ["2026-12-24"], open: [53], high: [54], low: [52], close: [53.31], volume: [1200] });
  assert.deepEqual([(await ask("?cik=1'")).status, (await ask("")).status, (await ask("?cik=99")).status], [400, 400, 404]);
});

test("without an account nothing is read", async () => {
  const query = guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query);
  await assert.rejects(loadCompany({ ...asked(true), query, pack: async () => assert.fail("read"), financials: async () => assert.fail("read") }), /^Error: no$/);
});

/* ------------------------------------------------------------------ what the page says */

test("a full page: the two numbers, the forecast that adds up, results with moves, and no word of advice", async () => {
  const html = await render(await shownFor(true));
  for (const words of [/Electronic computers/, /<h1>A Co <span>A<\/span><\/h1>/, /\$57<[^>]*>\.37|\$57\.37/, /Falcon Forecast<\/strong> Dec 2027/, /\+8%/, /2027 forecast/, /one-time losses left out/, /\$398\.6M/, /3 months: 90 finished/, /\+7\.8%/, /\$22 million/, /\$61 million/, /SEC filing/]) assert.match(html, words);
  assert.ok(html.includes(FORECAST_TESTED));
  // A figure that is not known is said.
  assert.match(html, /Profit margin.*?Not known.*?7\.4%/s);
  assert.doesNotMatch(html, /[Tt]arget|will reach|upside|buy signal|—|·|undefined|NaN|evil\.example/);
});

test("no forecast: the reason in its place, no table, and the closes have the whole chart", async () => {
  for (const [forecast, why] of [[async () => ({ none: "a foreign company" }), "a foreign company"], [async () => Promise.reject(new Error("down")), "it could not be read"]] as const) {
    const html = await render(await shownFor(true, { forecast }));
    assert.match(html, new RegExp(`No forecast</p>.*?Falcon Forecast</strong> ${why}`, "s"));
    assert.doesNotMatch(html, /2027 forecast|in 3 months/);
  }
});

test("the AI's forecast stands where the formula's stood: its prices, its reasons with links, and what it said before", async () => {
  const months3 = { change: 0, low: 37.93, mid: 43.11, high: 49.02, nothingNew: true, reasons: [] };
  const months12 = { change: 12, low: 31.13, mid: 48.28, high: 66.4, nothingNew: false, reasons: [{ text: "A new plant is not in the figures yet.", sources: [{ title: "A 8-K: A plant", link: "https://www.sec.gov/plant", date: "2026-12-18" }, { title: "Interest rates", link: null, date: "2026-12-18" }] }] };
  const ai = { ...LOCKED, months3: months3.mid, low: months12.low, mid: months12.mid, high: months12.high, rows: [], record: null, ai: { months3, months12, before: { day: "2026-12-01", months3: 2, months12: 4, news: [{ title: "A plant opens", link: "https://example.com/n", date: "2026-12-18" }], moved: true } } } satisfies ShownForecast;
  const html = await render(await shownFor(true, { forecast: async () => ai }));
  for (const words of [/Falcon AI Forecast<\/strong> Dec 2027/, /\$48<[^>]*>\.28/, /3 months<small[^>]*>nothing new/, /\+12\.0%/, /\$43\.11/, /\$66\.40/, /A new plant is not in the figures yet\./, /href="https:\/\/www\.sec\.gov\/plant"/, /Since Dec 1: 3 months \+2\.0% to 0\.0%, 12 months \+4\.0% to \+12\.0%\. New: /, /; the price/]) assert.match(html, words);
  assert.doesNotMatch(html, /Profit margin.*?Not known|\u2014|\u00b7|undefined|NaN|<strong>Falcon Forecast/);
  // A count that may be out of date by now takes it away, whatever it was when the AI was asked.
  const old = reports(FULL.rows.filter((r) => r.figure !== "shares" || r.end < "2026-06-01"));
  for (const financials of [async () => old, async () => null]) assert.deepEqual((await shownFor(true, { forecast: async () => ai, financials })).forecast, { none: "the number of shares may be out of date" });
  // For anybody else there is no word of it.
  assert.doesNotMatch(await render(await shownFor(false, { forecast: async () => ai })), /AI Forecast|new plant|48\.28/);
});

test("the numbers: a panel of their own once one of them is clear, and until then nothing of them on the page or in its data", async () => {
  const html = await render(await shownFor(true));
  assert.match(html, /What comes next\?.*?The numbers.*?Against its 200-day average.*?\+91\.7%.*?higher than 61 of 100.*?could be chance.*?48,213.*?All events and figures/s);
  for (const files of [{ numbers: countedAs(null) }, { numbers: null }, { numbers: undefined }, { numbers: { ...counted, readings: Object.fromEntries(KEYS.map((key) => [key, { ...counted.readings[key], value: [null, null] }])) } as NumbersFile }].map((more) => async () => pack(more))) {
    const data = await shownFor(true, { pack: files });
    assert.ok(data.prices!.last && !("numbers" in data.prices!));
    for (const text of [JSON.stringify(data), await render(data)]) assert.doesNotMatch(text, /numbers|200-day average|91\.7|48,?213|could be chance|of 100"/i);
  }
});

test("a split since the forecast: it waits for the next one", async () => {
  const split = (day: string, breaks: number[] = []) => shownFor(true, { pack: async () => pack({ splits: [[[dayAt(day), 10]], []], breaks: [breaks, []] } as Partial<FilesPack>) });
  assert.deepEqual((await split("2026-12-22")).forecast, { none: "a split since the last one" });
  assert.deepEqual((await split("2026-12-21")).forecast, LOCKED);
  assert.deepEqual((await split("2026-12-21", [dayAt("2026-12-23")])).forecast, { none: "a split since the last one" });
});

test("what is not known is said and is never a zero", async () => {
  const older = { at: Date.parse("2026-11-03T03:00:00Z"), end: Q, until: "2027-04-18", debt: null, cash: 5_000_000, currency: "EUR", url: null };
  const files = async () => sealed({ recordsOf: () => ({ ...NONE, ...records, sheet: older }) });
  const html = await render(await shownFor(false, { financials: async () => null, pack: files }));
  for (const words of [/Not known, no reports with figures/, /Size not known/, /EUR 5 million/, /\$1,234,567/]) assert.match(html, words);
  assert.doesNotMatch(html, /\$0|null|undefined|NaN/);
  assert.match(await render(await shownFor(false, { financials: async () => null, pack: files, today: "2027-05-01" })), /Balance sheet of, old/);
});

test("the page names the report its figures go up to, and says when newer results are known, to everybody", async () => {
  const now = await render(await shownFor(false));
  assert.match(now, /Up to Sep 2026, filed Nov 3, 2026/);
  assert.doesNotMatch(now, /without the re/i);
  // SEC's data still ends with the quarter before the results of October 29.
  const behind = reports(FULL.rows.filter((r) => r.end !== Q && r.at < Date.parse("2026-10-01")));
  for (const prices of [false, true]) {
    const html = await render(await shownFor(prices, { financials: async () => behind }));
    assert.match(html, /Up to Jun 2026, filed Aug 3, 2026, without the results of Oct 29, 2026/);
    assert.match(html, /Is it growing\?.*?Without the results of Oct 29, 2026.*?What do its people do\?/s);
  }
});

test("nothing found is not the same as not covered", async () => {
  // A bank: its net income is known from reports without debt and cash.
  const lender = await render(await shownFor(false, { financials: async () => reports(series("netIncome", 3, Q, Array(12).fill(8e6)), { kind: "lender" }), pack: async () => sealed({ recordsOf: () => NONE }) }));
  assert.match(lender, /Not known, not in the reports that Falcon has/);
  assert.match(lender, /Profit \$32 million/);
  const quiet = await render(await shownFor(false, { pack: async () => sealed({ recordsOf: () => NONE }) }));
  assert.match(quiet, /No trades reported in 6 months/);
  assert.match(quiet, /None found since Jul 1, 2024/);
  assert.doesNotMatch(quiet, /does not have these filings/);
  const uncovered = await render(await shownFor(false, { financials: async () => null, pack: async () => sealed({ recordsOf: () => ({ ...NONE, through: { insider: null, buybacks: null, sheet: null } }) }) }));
  assert.equal(uncovered.split("does not have these filings").length, 3);
  assert.match(uncovered, /Not known, no filings of them/);
  assert.match(await render(await shownFor(false, { pack: async () => sealed({ placeOf: () => -1 }) })), /Not known, no filings of them/);
  const down = await render(await shownFor(true, { pack: async () => null }));
  assert.match(down, /Could not (be )?read/);
  assert.match(down, /The prices could not be read/);
  assert.doesNotMatch(down, /No prices of this company/);
  assert.match(await render(await shownFor(true, { pack: async () => pack({ placeOf: () => -1 }) })), /No prices of this company/);
});

test("results and buybacks come from forms 8-K: who files none of them, and who was not listed yet, is not told that there were none", async () => {
  const quiet = { recordsOf: () => NONE, recorded: [] };
  const parts = async (prices: boolean, given: Given) => {
    const html = await render(await shownFor(prices, given));
    return [html.match(/<h3>Moves after results<\/h3>.*?<p>(.*?)<\/p>/)?.[1], html.match(/<h3>Buybacks<\/h3><p>(.*?)<\/p>/)?.[1]];
  };
  const abroad = async () => reports(series("netIncome", 12, "2025-12-31", [1e9, 2e9]), { foreign: true });
  const unknown = "Not known, no forms 8-K of this company";
  assert.deepEqual(await parts(true, { pack: async () => pack(quiet), financials: abroad }), [unknown, unknown]);
  assert.deepEqual(await parts(false, { pack: async () => sealed(quiet), financials: abroad }), [undefined, unknown]);
  const young = async () => ({ ...market([{ first: LAST - 20, close }]), numbers: null }) as FilesPack;
  assert.deepEqual(await parts(true, { pack: young, financials: async () => null }), ["No results filed since Nov 26, 2026", "None found since Nov 26, 2026, small ones are left out"]);
  assert.deepEqual(await parts(true, { pack: async () => pack(quiet) }), ["No results filed since July 2024", "None found since Jul 1, 2024, small ones are left out"]);
  // A few of them do file one: then it is shown.
  assert.match(await render(await shownFor(true, { financials: abroad })), /Oct 29, 2026, \d\d:\d\d.*?\+7\.8%/s);
});

test("the first day of a stock: its close is there, without a change and without a chart", async () => {
  for (const [first, days] of [[LAST, 1], [LAST - 1, 2]] as const) {
    const data = await shownFor(true, { pack: async () => ({ ...market([{ first, close: () => 12.34 }]), numbers: null }) as FilesPack, financials: async () => null });
    assert.deepEqual([data.prices!.last!.day, data.prices!.last!.close, data.prices!.last!.behind], ["2026-12-24", 12.34, null]);
    assert.equal(data.prices!.chart?.days.length ?? 1, days);
    const html = await render(data);
    assert.match(html, /\$12<span>\.34<\/span>.*?Dec 24.*?<i>1 year not known<\/i>/s);
    assert.doesNotMatch(html, /No prices of this company|NaN|undefined/);
    assert.equal(/Kind of chart/.test(html), days === 2);
  }
});

test("what a company is, is what the file of the figures says, whatever its industry code", async () => {
  const as = async (sic: number | null, own: "company" | "lender" | "fund") => (await loadCompany(asked(true, { financials: async () => reports([...series("netIncome", 3, Q, Array(12).fill(8e6)), row("shares", "2026-10-15", 0, 1e7)], { kind: own }), query: (async (sql: string) => (sql.includes("select sic") ? [{ sic }] : base(sql))) as unknown as Query })))!;
  for (const [sic, kind, note] of [[6331, "lender", "a bank or insurer, only its profit"], [5912, "company", null], [6726, "fund", "a fund, only its profit"], [6221, "fund", "a fund, only its profit"], [6199, "fund", "a fund, only its profit"], [null, "fund", "a fund, only its profit"]] as const) {
    const { data, later } = await as(sic, kind);
    assert.deepEqual([later!.f!.kind, data.figures!.note], [kind, note], String(sic));
  }
});

test("one part may fail alone, a company without events says since when they are collected, and an unknown one is no error", async () => {
  const only = (sql: string) => (sql.includes("falcon.companies") ? base(sql) : assert.fail("down"));
  const data = await shownFor(true, { query: (async (sql: string) => only(sql)) as unknown as Query });
  const failed = await more(true, only);
  assert.deepEqual([failed.events, failed.nextMove], [null, null]);
  assert.match(await render(data, NOT_ALL, failed), /Could not read the events/);
  const quiet = await more(false, (sql) => (sql.includes("e.accession") ? [] : base(sql)));
  assert.match(await render(await shownFor(false), NOT_ALL, quiet), /No events since Dec 22, 2026/);
  assert.equal(await loadCompany(asked(true, { query: (async () => []) as unknown as Query })), null);
});

test("what the sums and the list leave out is said beside them", async () => {
  const html = await render(await shownFor(false));
  assert.match(html, /What do its people do\?.*?Bought \$900, planned sales left out/s);
  assert.match(html, /Announced size.*?Found by rules, some wrong or missing, small ones left out/s);
  const all = { ...records, insider: records.insider.map((t) => ({ ...t, planned: false })) };
  assert.doesNotMatch(await render(await shownFor(false, { pack: async () => sealed({ recordsOf: () => ({ ...NONE, ...all }) }) })), /planned/);
});

test("five events and six trades until somebody asks for all", async () => {
  const many = { ...NONE, ...records, insider: Array.from({ length: 8 }, (_, i) => ({ ...records.insider[0], url: `https://www.sec.gov/i${i}` })) };
  const data = await shownFor(false, { pack: async () => sealed({ recordsOf: () => many }) });
  const few = await render(data);
  assert.equal(few.split("https://www.sec.gov/i").length - 1, 6);
  assert.match(few, /href="\/company\/A\?events=all"[^>]*>Show all 7/);
  assert.match(few, /href="\/company\/A\?trades=all"[^>]*>Show all 8/);
  const all = await render(data, { page: 1, events: true, trades: true });
  assert.equal(all.split("https://www.sec.gov/i").length - 1, 8);
  assert.doesNotMatch(all, /Show all [78]/);
  // On its own page the events do not name the company again.
  assert.doesNotMatch(all, /A Co<\/span><\/span><\/td>/);
});

test("an address: other symbols pass, nonsense does not", () => {
  assert.equal(tickerIn("brk.b"), "brk.b");
  assert.equal(tickerIn("BRK%2FB"), "BRK/B");
  for (const bad of ["%E0%A4%A", "%00", "%3Cscript%3E", "", "%20", "x".repeat(21)]) assert.equal(tickerIn(bad), null, bad);
  assert.deepEqual(readShown({ page: "-1", trades: "x" }), NOT_ALL);
  assert.deepEqual(readShown({ page: "3", trades: "all" }), { page: 3, events: true, trades: true });
  assert.deepEqual(readShown({ events: "all" }), { page: 1, events: true, trades: false });
});

/* ------------------------------------------------------------------ prices */

test("marks: on the day or the next one with trading, a move for each, no planned trade, and a kind with too many left out", () => {
  const weekend = Date.parse("2026-12-12T15:00:00Z");
  const files = market([{ close, breaks: [dayAt("2026-06-01")], events: [["earnings", moment("2026-10-29", 8)], ["officer", weekend], ["late", weekend], ["insider", moment("2026-11-02", 1)], ...Array.from({ length: 13 }, (_, i): ["offering", number] => ["offering", moment("2026-03-02", 1) + i])] }]);
  const closes = closesOf(files, 0)!;
  assert.deepEqual(closes.cuts, [dayAt("2026-06-01")]);
  const marks = marksOf(files, 0, closes, FULL);
  assert.deepEqual(marks.map((m) => [closes.days[m.at], m.filed.map((f) => f.title)]), [["2026-10-29", ["Published its results"]], ["2026-12-14", ["Changed directors or officers", "Announced a late report"]]]);
  const [{ next, text }] = marks[0].filed;
  assert.deepEqual([next!.move.toFixed(4), next!.sameDay, text], ["0.0777", false, "Sales $99 million, +13%"]);
  assert.equal(marks[1].filed[0].on, "2026-12-12");
  const two = marksOf(pack(), 0, closes, null).flatMap((m) => m.filed.map((f) => f.title)).filter((t) => /chief/.test(t));
  assert.deepEqual(two, [], "a trade by a plan is no mark");
  assert.equal(closesOf(market([{ close: () => NaN }]), 0), null);
});

test("results in a mark: the last quarter that was over, and nothing when it is not known", () => {
  assert.equal(resultsText(FULL, Date.parse("2026-04-30")), "Sales $90 million, +5%");
  assert.equal(resultsText(FULL, Date.parse("2023-01-01")), "");
  assert.equal(resultsText(null, Date.parse("2026-04-30")), "");
  assert.equal(resultsText(reports(series("netIncome", 3, Q, [1, 1, 1, 5e6, -2e6])), Date.parse("2026-10-29")), "Loss $2 million");
});

test("the last close: its day, how far it is from earlier ones, and why a change is not known", () => {
  const all = (first = 0, breaks: number[] = [], stop = LAST + 1) => closesOf(market([{ first, breaks, close: (d) => (d >= stop ? NaN : close(d)) }]), 0)!;
  const { day, close: last, behind, changes } = lastCloseOf(all(), DAYS[LAST]);
  assert.deepEqual([day, last, behind], ["2026-12-24", 53.31, null]);
  assert.deepEqual(changes.map((c) => [c.name, c.change!.toFixed(4)]), [["1 day", "0.2367"], ["1 year", "0.3328"]]);
  // Prices that begin later than a year ago do not say that it was not on the market.
  assert.deepEqual(lastCloseOf(all(LAST - 60), DAYS[LAST]).changes[1], { name: "1 year", change: null, why: "1 year not known" });
  assert.equal(lastCloseOf(all(0, [LAST - 100]), DAYS[LAST]).changes[1].why, "not known, split");
  assert.equal(lastCloseOf(all(0, [], LAST - 3), DAYS[LAST]).behind, "2026-12-24");
  // It did not trade for months around that day: an older close is not the one of a year ago, at the top and in what stands out.
  const halted = (from: string) => market([{ close: (d) => (d > dayAt(from) && d < dayAt("2026-03-02") ? NaN : close(d)) }]);
  const yearOf = (from: string) => [lastCloseOf(closesOf(halted(from), 0)!, DAYS[LAST]).changes[1].why, pricedFacts(halted(from), 0, null, closesOf(halted(from), 0), []).year?.change.toFixed(4)];
  assert.deepEqual(yearOf("2025-09-01"), ["not traded a year ago", undefined]);
  assert.deepEqual(yearOf("2025-12-18"), [undefined, "0.3328"]);
});

test("a year is the same at the top and in what stands out, also when it began on a day without trading", () => {
  const began = dayAt("2025-12-24");
  const files = market([{ close: (d) => (d === began ? NaN : d < began ? 40 : 50) }]);
  const closes = closesOf(files, 0)!;
  const top = lastCloseOf(closes, DAYS[LAST]).changes[1].change;
  assert.equal(top, 0.25);
  assert.equal(pricedFacts(files, 0, null, closes, []).year!.change, top);
});

test("results: the move from the close before to the first one after, also for a release before the open", () => {
  const files = market([{ close: (d) => 100 + d, breaks: [30], events: [["earnings", moment(DAYS[10], -2)], ["earnings", moment(DAYS[20], 8)], ["earnings", moment(DAYS[20], 9)], ["earnings", moment(DAYS[30], -1)], ["earnings", moment(DAYS[LAST], 8)]] }]);
  const releases = releasesOf(files, 0);
  assert.equal(releases.length, 4, "two filings for one trading day are one");
  const moves = releases.map((r) => moveAfter(files, 0, r.at));
  assert.deepEqual(moves[0], null, "there is no close after it yet");
  assert.deepEqual(moves[1], { day: DAYS[30], move: null }, "the prices cannot be compared");
  assert.deepEqual([moves[2]!.day, moves[2]!.move!.toFixed(5)], [DAYS[21], (121 / 120 - 1).toFixed(5)]);
  assert.deepEqual([moves[3]!.day, moves[3]!.move!.toFixed(5)], [DAYS[10], (110 / 109 - 1).toFixed(5)]);
});

test("the locked forecast: only for results still to come, and only when it is whole", async () => {
  const answer = (payload: object) => (async (_: string, values: unknown[]) => (assert.deepEqual(values, ["1", "2026-12-28"]), [{ payload, day: "2026-12-23" }])) as unknown as Query;
  assert.deepEqual(await forecastFor(answer(FORECAST), "1", "2026-12-28"), { locked: "2026-12-23", middle: 0.0613, half: [0.0217, 0.0819], most: [0.0067, 0.1423] });
  assert.equal(await forecastFor(answer({ ...FORECAST, lo80: null }), "1", "2026-12-28"), null);
});

/* ------------------------------------------------------------------ the forecast in the chart */

test("the three numbers at the right edge never stand on each other, however near or far the prices are", () => {
  const { placesOf } = require("./Simple") as { placesOf: typeof Places };
  for (let mid = 26; mid <= 368; mid += 2)
    for (const [up, down, falls] of [[0, 0], [2, 3], [25, 60], [400, 10], [10, 300]].flatMap(([a, b]) => [[a, b, false], [a, b, true]] as const)) {
      const [high, low] = [Math.max(0, mid - up), Math.min(368, mid + down)];
      const at = placesOf(low, mid, high, falls);
      // A line that falls comes from above: its number then stands below, where there is room.
      if (falls && mid < 300) assert.ok(at.aim > mid, `${high} ${mid} ${low}: ${JSON.stringify(at)}`);
      const all = [[at.high, 20], [at.aim, 24], [at.low, 20]].sort((a, b) => a[0] - b[0]);
      assert.ok(all[0][0] + all[0][1] <= all[1][0] && all[1][0] + all[1][1] <= all[2][0], `${high} ${mid} ${low}: ${JSON.stringify(at)}`);
      assert.ok(all.every(([top, height]) => top + height <= mid - 8 || top >= mid + 8), `${high} ${mid} ${low}: one stands on the square, ${JSON.stringify(at)}`);
      assert.ok(all[0][0] >= 0 && all[2][0] + all[2][1] <= 380, `${high} ${mid} ${low} leaves the chart: ${JSON.stringify(at)}`);
    }
});

test("the forecast after 3 months stands at its own price, also when the last close is not the one it started from", async () => {
  const html = await render(await shownFor(true));
  const [now, soon, aim] = html.match(/d="M680 ([\d.]+)L760 ([\d.]+)L1000 ([\d.]+)"/)!.slice(1).map(Number);
  assert.ok(Math.abs((soon - now) / (aim - now) - (LOCKED.months3 - 53.31) / (LOCKED.mid - 53.31)) < 1e-6);
});

test("the scale of the chart never reaches zero, and nothing leaves it below", async () => {
  const { default: Simple } = await import("./Simple");
  const days = DAYS.slice(-100);
  const draw = (closes: number[], low: number) => plain(renderToStaticMarkup(router(createElement(Simple, { days, closes, cuts: [], name: "A Co", first: 0, marks: [], ahead: { months3: low * 2, low, mid: low * 3, high: low * 4, close: 2, month: "Dec 2027" } }))));
  for (const [closes, low] of [[days.map((_, i) => 1700 - 17 * i), 1], [days.map(() => 36), 0.15], [days.map(() => 5), 1.75], [days.map(() => 300), 250]] as const) {
    const html = draw([...closes], low);
    assert.doesNotMatch(html, />\$0(\.0+)?<|>-\$/);
    const tops = [...html.matchAll(/data-size="aim"[^>]*top:([\d.]+)px|M680 ([\d.]+)L1000 ([\d.]+)M/g)].flatMap((m) => m.slice(1)).filter(Boolean).map(Number);
    assert.ok(tops.length === 3 && tops.every((y) => y >= 0 && y <= 380 - 8), `${low}: ${tops}`);
  }
});

test("the small picture is left out when it would be empty", async () => {
  const picture = async (insider: typeof records.insider) => /What do its people do\?<\/h2><p>[^<]*<\/p><svg/.test(await render(await shownFor(false, { pack: async () => sealed({ recordsOf: () => ({ ...NONE, insider }) }) })));
  assert.deepEqual([await picture(records.insider), await picture(records.insider.slice(0, 1))], [true, false]);
});

test("a scale has as many digits as its steps need", () => {
  assert.deepEqual([[300, 100], [22.5, 2.5], [1.5, 0.1], [0.3, 0.1 + 0.2], [0.14, 0.02], [0.925, 0.025], [0.012, 0.002]].map(([n, step]) => level(n, step)), ["$300", "$22.50", "$1.50", "$0.30", "$0.14", "$0.9250", "$0.0120"]);
});

test("a square under the candles is below all that it covers", () => {
  const lows = [9, 7, 5, 8, 6, 9];
  assert.equal(lowUnder(lows, 3, 14, 20), 8, "a day is wider than the square");
  assert.equal(lowUnder(lows, 3, 14, 10), 5);
  assert.deepEqual([lowUnder(lows, 0, 14, 10), lowUnder(lows, 5, 14, 2)], [7, 5], "at the edges");
});

test("no two squares lie on each other, however narrow the chart is, and no day of them is lost", () => {
  const marks = Array.from({ length: 60 }, (_, i) => ({ day: i * 4 + (i % 3), y: 180 + 90 * Math.sin(i / 4) }));
  for (const wide of [200, 330, 846, 3000]) {
    const squares = squaresOf(marks, (m) => ({ x: (m.day / 250) * wide, y: m.y }), 15);
    for (const [i, a] of squares.entries()) for (const b of squares.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 15 || Math.abs(a.y - b.y) >= 15, `${wide}`);
    assert.deepEqual(squares.flatMap((s) => s.of).sort((a, b) => a.day - b.day), marks);
    assert.equal(squares.length === marks.length, wide === 3000);
  }
});

test("a square of several days names all of them, is filled with one trade among them, and what came just before the end stands on it", async () => {
  const { default: Simple } = await import("./Simple");
  const days = DAYS.slice(-250);
  const filed = (title: string) => [{ title, text: "", url: "https://www.sec.gov/a", on: days[100], next: null }];
  const marks = [{ at: 100, filed: filed("Announced a late report"), trades: [] }, { at: 101, filed: [], trades: [{ day: days[101], text: "You bought", href: "/decisions" }] }, { at: 150, filed: filed("Wrote down assets"), trades: [] }];
  const draw = (last: number) => plain(renderToStaticMarkup(router(createElement(Simple, { days, closes: days.map(() => 10), cuts: [], name: "A Co", ahead: null, first: 0, marks: [...marks, { at: last, filed: filed("Published its results"), trades: [] }] }))));
  const html = draw(200);
  assert.deepEqual([...html.matchAll(/<button type="button" data-at="(\d+)"( data-own="true")?/g)].map((m) => [m[1], !!m[2]]), [["100", true], ["150", false], ["200", false]]);
  assert.match(html, /aria-label="May 29, 2026: Announced a late report\. Jun 1, 2026: You bought"/);
  assert.match(html, /data-size="now"/);
  const near = draw(248);
  assert.match(near, /data-at="248"[^>]*style="left:100%/);
  assert.doesNotMatch(near, /data-size="now"/, "one square and not two");
});

/* ------------------------------------------------------------------ the reader's own */

test("own positions: what they are worth only with the right to see prices", () => {
  const position = { company: 0, side: 1, opened: 5, closed: null, shares: 10, last: 53.31, profit: 77.7 };
  const placed = [{ time: 0, position }, { time: 0, position: { ...position, company: 1 } }, { time: 0, position: { ...position, closed: 9 } }] as unknown as Placed[];
  const times = [{ workflow: "w", name: "Mine" }] as unknown as Time[];
  const byHand = [{ workflow: "d", name: "You", hand: { company: 0, reason: "x" }, flow: { boxes: [], lines: [] } }] as unknown as Time[];
  const { positions, reacts, on } = yoursOf(byHand, { days: DAYS, sectors: ["Energy"] }, { placed: placed.slice(0, 1) }, 0, true);
  assert.deepEqual([positions[0].hand, positions[0].name, reacts, on], [true, "You", [], 0], "a trade by hand is no workflow");
  assert.deepEqual(positionsIn(times, { days: DAYS }, { placed }, 0, false), [{ workflow: "w", name: "Mine", side: "bought", opened: DAYS[5] }]);
  assert.deepEqual(positionsIn(times, { days: DAYS }, { placed }, 0, true), [{ workflow: "w", name: "Mine", side: "bought", opened: DAYS[5], worth: 533, profit: 78 }]);
});

test("own trades in the chart: a day and who, never a number", () => {
  const position = { company: 0, side: -1, opened: 5, closed: 9, shares: 10, last: 53.31, profit: 77.7 };
  const placed = [{ time: 0, position }, { time: 1, position: { ...position, side: 1, closed: null } }, { time: 0, position: { ...position, company: 1 } }] as unknown as Placed[];
  const times = [{ workflow: "w 1", name: "Mine" }, { workflow: "d", name: "You", hand: { company: 0, reason: "x" } }] as unknown as Time[];
  assert.deepEqual(tradesIn(times, { days: DAYS }, { placed }, 0), [
    { day: DAYS[5], text: "Mine shorted", href: "/workflows?id=w%201" },
    { day: DAYS[9], text: "Mine bought back", href: "/workflows?id=w%201" },
    { day: DAYS[5], text: "You bought", href: "/decisions" },
  ]);
});

test("a workflow reacts to a company unless a rule about its sector is in the way, and says what else it asks", () => {
  const buy = { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null } as const;
  const sector = (is: string) => ({ kind: "condition", join: "and", rules: [{ rule: "sector", is }, { rule: "debt", is: "less" }] }) as never;
  const late = { kind: "event", event: "late" } as const;
  const one = flow({ e: late, c: sector("Energy"), a: buy }, "ec", "ca");
  assert.deepEqual(reactsOf(one, "Energy"), { events: ["late"], asks: ["debt"] });
  assert.deepEqual(reactsOf(one, "Health"), { events: [], asks: [] });
  assert.deepEqual(reactsOf(flow({ e: late, a: buy }), "Energy").events, [], "a box without a way to an action");
});

test("the bars and the table: a thin margin does not read as none, and each level beside them has its own name", async () => {
  const thin = async () => reports([...series("revenue", 3, Q, Array(12).fill(1e9)), ...series("netIncome", 3, Q, [6e6, -3e6, 2e6, 1e6, 6e6, -3e6, 2e6, 1e6, 6e6, -3e6, 2e6, 0.3e6])]);
  const html = await render(await shownFor(false, { financials: thin }));
  const margins = html.match(/Net margin<b>.*?<\/figure>/s)![0];
  assert.match(margins, /<b>0\.03%<\/b>/);
  assert.deepEqual([...margins.matchAll(/<span>(-?[\d.]+%)<\/span>/g)].map((m) => m[1]), ["-0.5%", "0%", "0.5%", "1%"]);
  assert.doesNotMatch(html, />-?0\.0+%?</);
});

test("fewer shares than a year ago is only told when today's number is sure, more shares also when it is not", () => {
  // One share in fifty changes hands on a usual day, or more than all of them.
  const told = (before: number, now: number, typical: number) => {
    const pack = market([{ close: () => 10, typical }]);
    const f = reports([row("shares", "2025-11-03", 0, before), row("shares", "2026-08-03", 0, now), row("shares", "2026-11-03", 0, now)]);
    return pricedFacts(pack, 0, f, closesOf(pack, 0), []).shares;
  };
  assert.deepEqual([told(100, 90, 20), told(100, 90, 2000), told(100, 140, 2000)], [{ now: 90, before: 100 }, null, { now: 140, before: 100 }]);
});
