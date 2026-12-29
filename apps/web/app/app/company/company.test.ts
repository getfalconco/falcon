// Run: pnpm --filter web test
// The page of a company as it is sent: with the right to see prices and without. No name and no number here is a real one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React, { Suspense, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/lib/falcon/db";
import { TERMS_VERSION } from "@/lib/terms";
import { guarded } from "../data/read";
import { flow } from "../workflows/fixtures/small";
import type { FilesPack } from "../workflows/pack-files";
import type { Time } from "../workflows/saved";
import type { Placed } from "../workflows/together";
import { DAYS, LAST, NONE, dayAt, market, moment, reports, row, series } from "./invented";
import { loadCompany, readShown, tickerIn, type CompanyData } from "./load";
import { closesOf, lastCloseOf, pricedFacts } from "./prices";
import { CAP, TESTED, fanOf, inTodaysShares, inWords, projectedOf } from "./projection";
import { FORECAST_WARNING, forecastFor, moveAfter, releasesOf } from "./results";
import { positionsIn, reactsOf, yoursOf } from "./yours";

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
const pack = (more: Partial<FilesPack> = {}) => ({ ...market([{ close, events: [...RELEASES.map((d): ["earnings", number] => ["earnings", moment(d, 8)]), ["buyback", moment("2026-02-02", 8)], ["late", moment("2026-12-01", 8)]], records, announced: LAST + 25 }, { close: () => 10 }]), ...more }) as FilesPack;
/** Whoever reads a price fails. */
const sealed = (more: Partial<FilesPack> = {}) => {
  const files = pack(more);
  for (const name of ["open", "close", "volume", "typical", "index"]) Object.defineProperty(files, name, { get: () => assert.fail("a price was read") });
  return files;
};
const numbers = (...n: number[]) => ({ p10: n[0], p25: n[1], p50: n[2], p75: n[3], p90: n[4] });
const LOCKED = { day: "2026-12-21", close: 43.108, late: false, months3: numbers(31.13, 37.17, 43.23, 49.29, 57.31), months12: numbers(19.37, 29.41, 44.43, 61.47, 83.53) };
const FORECAST = { forecast: 0.0613, lo50: 0.0217, hi50: 0.0819, lo80: 0.0067, hi80: 0.1423, report_date: "2027-01-28" };

const filing = (day: string, type: string) => ({ day, who: "1", accession: day + type, cik: "1", ticker: "A", company: "A Co", form: "8-K", items: [], type, strength: "medium", evidence: "x", url: "https://www.sec.gov/a", happened_on: null, accepted_at: new Date(`${day}T15:00:00Z`), seen_at: null });
const DAY_WITH = ["2026-12-22", "2026-11-02", "2026-10-01", "2026-09-01", "2026-08-03", "2026-07-01", "2026-06-01"];
let questions: string[] = [];
const base = (sql: string): unknown[] => {
  questions.push(sql);
  if (sql.includes("falcon.projections")) return [{ lock: { models: [{ version: "2" }], shown: "2", day: new Date().toISOString().slice(0, 10), late: false, reasons: {} }, row: { cik: 1, close: 43.108, points: [31.13, 37.17, 43.23, 49.29, 57.31, 0.5, 19.37, 29.41, 44.43, 61.47, 83.53, 0.5], reason: "" } }];
  if (sql.includes("earnings_forecast")) return [{ payload: FORECAST, day: "2026-12-23" }];
  if (sql.includes("select sic")) return [{ sic: 3571 }];
  if (sql.includes("falcon.companies")) return [{ cik: "1", ticker: "A", name: "A Co", sector: null }];
  return sql.includes("origin") ? [{ day: "2026-12-22" }] : DAY_WITH.map((d) => filing(d, "buyback"));
};
type Given = Partial<Parameters<typeof loadCompany>[0]>;
const asked = (prices: boolean, more: Given = {}) => ({ ticker: "a", page: 1, today: "2026-12-28", prices, query: (async (sql: string) => base(sql)) as unknown as Query, pack: async () => (prices ? pack() : sealed()), financials: async () => FULL, projection: async () => LOCKED, failed: () => () => null, ...more });
const shownFor = async (prices: boolean, more: Given = {}) => (await loadCompany(asked(prices, more)))!.data;
const NOT_ALL = { page: 1, events: false, trades: false };
const router = (children: ReactNode) => createElement(AppRouterContext.Provider, { value: {} as AppRouterInstance }, children);
/** Without what the markup itself says: the names of styles, and links that open a new page. */
const plain = (html: string) => html.replace(/ (?:class|aria-hidden|target|rel)="[^"]*"/g, "");
async function render(data: CompanyData, shown = NOT_ALL) {
  const { default: Company } = await import("./Company");
  return plain(renderToStaticMarkup(router(createElement(Company, { data, shown }))));
}

/* ------------------------------------------------------------------ who sees what */

/** Whatever a number of prices could look like on this page, and every word that would say that one is missing. */
const FROM_PRICES = /53\.3|43\.1|7\.8%|7\.77|\+23\.|31\.13|37\.17|43\.23|49\.29|57\.31|19\.37|29\.41|44\.43|61\.47|83\.53|6\.1%|2\.2%|8\.2%|14\.2%/;
const WORDS = /price|closes?\b|chart|projection|valuation|forecast|dividend|owner only|events like these|not allowed/i;

test("without the right to see prices none is read and nothing worked out from one is in the data, and no key or word tells of it", async () => {
  questions = [];
  const data = await shownFor(false, { projection: async () => assert.fail("a projection was asked for") });
  assert.ok(!questions.some((q) => /locks|projection/.test(q)), "the locks were read");
  assert.ok(!("prices" in data));
  assert.doesNotMatch(JSON.stringify(data), FROM_PRICES);
  assert.doesNotMatch(JSON.stringify(data), WORDS);

  const mine = await shownFor(true);
  assert.match(JSON.stringify(mine.prices), FROM_PRICES);
  // Everything else is the same for both, but for what stands out, where a rule may need prices.
  const { prices: _, out, ...rest } = mine;
  const { out: free, ...others } = data;
  assert.deepEqual(rest, others);
  assert.ok(out.some((o) => WORDS.test(o.text)) && !free.some((o) => WORDS.test(o.text)));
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
  for (const words of [/\$53\.31/, /In 3 months: middle \$43\.23/, /Price to earnings/, /After events like these/, /a move of about 6\.1%/, /\+7\.8%/]) assert.match(owner.html, words);
  const tester = await open("tester@example.com");
  // "Yours" is empty here. What a position is worth depends on what it is told of the right.
  assert.deepEqual([owner.late, tester.late], [[true], [false]]);
  for (const text of [tester.html, tester.given]) {
    assert.doesNotMatch(text, FROM_PRICES);
    assert.doesNotMatch(text, WORDS);
  }
  assert.ok(!tester.questions.some((q) => /locks|projection/.test(q)));
  // And still a full page, in the order of the other one, without a hole.
  const titles = (html: string) => [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(titles(tester.html), ["What stands out", "Results", "Financials", "Events", "Insider trades", "Buybacks", "Debt and cash", "Yours"]);
  assert.deepEqual(titles(owner.html), ["What stands out", "Price", "Falcon projection", "Results", "Financials", "Valuation", "Events", "Insider trades", "Buybacks", "Debt and cash", "Yours"]);
  assert.match(tester.html, /expected around Jan 28, 2027/);
  // The routes that the page asks later refuse by themselves.
  const { GET } = require("../events/after/route") as { GET: (r: Request) => Promise<Response> };
  const route = await GET(new Request("https://app.getfalcon.co/events/after?kind=results&cik=1"));
  assert.equal(route.status, 404);
  assert.deepEqual(await route.json(), { problem: "Not found" });
});

test("without an account nothing is read", async () => {
  const query = guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query);
  await assert.rejects(loadCompany({ ...asked(true), query, pack: async () => assert.fail("read"), financials: async () => assert.fail("read") }), /^Error: no$/);
});

/* ------------------------------------------------------------------ what the page says */

test("a full page: what it does, the last close with its day, results with moves, and debt that is said once", async () => {
  const html = await render(await shownFor(true));
  for (const words of [/Electronic computers/, /Close of Dec 24, 2026\. End of day, not live\./, /expected around/, /\+7\.8%/, /Not tested yet: our prices only go back to July 2024\./, /How this is made/, /href="\/projection"/, /\$22 million/, /\$61 million/, /Read the filing at SEC/]) assert.match(html, words);
  assert.ok(html.includes(FORECAST_WARNING));
  assert.doesNotMatch(html, /[Tt]arget|will reach|upside|buy signal|—|·|undefined|NaN|evil\.example/);
});

test("what is not known is said and is never a zero", async () => {
  const older = { at: Date.parse("2026-11-03T03:00:00Z"), end: Q, until: "2027-04-18", debt: null, cash: 5_000_000, currency: "EUR", url: null };
  const files = async () => sealed({ recordsOf: () => ({ ...NONE, ...records, sheet: older }) });
  const html = await render(await shownFor(false, { financials: async () => null, pack: files }));
  for (const words of [/Not known: Falcon found no yearly or quarterly report/, /Size not known/, /EUR 5 million/, /\$1\.2 million/, /Sector not known/]) assert.match(html, words);
  assert.doesNotMatch(html, /\$0|null|undefined|NaN/);
  assert.match(await render(await shownFor(false, { financials: async () => null, pack: files, today: "2027-05-01" })), /This report is old/);
});

test("the page names the report its figures go up to, and says when newer results are known, to everybody", async () => {
  const now = await render(await shownFor(false));
  assert.match(now, /Up to the report for the quarter to Sep 2026, filed on Nov 3, 2026\./);
  assert.doesNotMatch(now, /newer results|newer report|up to Dec 28/);
  // SEC's data still ends with the quarter before the results of October 29.
  const behind = reports(FULL.rows.filter((r) => r.end !== Q && r.at < Date.parse("2026-10-01")));
  for (const prices of [false, true]) {
    const data = await shownFor(prices, { financials: async () => behind });
    const html = await render(data);
    assert.match(html, /<p>It published newer results on Oct 29, 2026\. Their figures are not in SEC&#x27;s data yet, so they are not on this page\.<\/p>/);
    assert.match(html, /Up to the report for the quarter to Jun 2026, filed on Aug 3, 2026\./);
  }
  const { later } = (await loadCompany(asked(true, { financials: async () => behind })))!;
  const { ValuationTable } = await import("./parts");
  const { valuationOf } = await import("./valuation");
  const valued = plain(renderToStaticMarkup(createElement(ValuationTable, { valuation: valuationOf(later!.pack, 0, behind, null), newer: later!.newer })));
  assert.match(valued, /against 12 months of its reports, up to the report for the quarter to Jun 2026, filed on Aug 3, 2026\. It published newer results on Oct 29, 2026\./);
});

test("nothing found is not the same as not covered", async () => {
  // A bank: its net income is known from reports without debt and cash.
  const lender = await render(await shownFor(false, { financials: async () => reports(series("netIncome", 3, Q, Array(12).fill(8e6)), { kind: "lender" }), pack: async () => sealed({ recordsOf: () => NONE }) }));
  assert.match(lender, /Falcon found neither of them in the reports it has/);
  const quiet = await render(await shownFor(false, { pack: async () => sealed({ recordsOf: () => NONE }) }));
  assert.match(quiet, /None reported from Jul 1, 2024 to Dec 26, 2026/);
  assert.doesNotMatch(quiet, /does not have these filings/);
  const uncovered = await render(await shownFor(false, { financials: async () => null, pack: async () => sealed({ recordsOf: () => ({ ...NONE, through: { insider: null, buybacks: null, sheet: null } }) }) }));
  assert.equal(uncovered.split("does not have these filings").length, 4);
  assert.match(await render(await shownFor(false, { pack: async () => sealed({ placeOf: () => -1 }) })), /not in the files/);
  const down = await render(await shownFor(true, { pack: async () => null }));
  assert.match(down, /Could not read these/);
  assert.match(down, /Falcon has no prices of this company/);
});

test("one part may fail alone, a company without events says since when they are collected, and an unknown one is no error", async () => {
  const only = (sql: string) => (sql.includes("falcon.companies") ? base(sql) : assert.fail("down"));
  const data = await shownFor(true, { query: (async (sql: string) => only(sql)) as unknown as Query, projection: async () => assert.fail("down") });
  assert.deepEqual([data.events, data.prices!.forecast], [null, null]);
  assert.match(await render(data), /Could not read the events.*There is no projection for this company yet|There is no projection for this company yet.*Could not read the events/s);
  const quiet = await shownFor(false, { query: (async (sql: string) => (sql.includes("e.accession") ? [] : base(sql))) as unknown as Query });
  assert.match(await render(quiet), /No events\. Falcon collects them since Dec 22, 2026/);
  assert.equal(await loadCompany(asked(true, { query: (async () => []) as unknown as Query })), null);
});

test("five events and five trades until somebody asks for all", async () => {
  const many = { ...NONE, ...records, insider: Array.from({ length: 7 }, (_, i) => ({ ...records.insider[0], url: `https://www.sec.gov/i${i}` })) };
  const data = await shownFor(false, { pack: async () => sealed({ recordsOf: () => many }) });
  const few = await render(data);
  assert.equal(few.split("https://www.sec.gov/i").length - 1, 5);
  assert.match(few, /href="\/company\/A\?events=all"[^>]*>Show all 7/);
  assert.match(few, /href="\/company\/A\?trades=all"[^>]*>Show all 7/);
  const all = await render(data, { page: 1, events: true, trades: true });
  assert.equal(all.split("https://www.sec.gov/i").length - 1, 7);
  assert.doesNotMatch(all, /Show all 7/);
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

test("closes: marks on the day or the next one with trading, a break where prices cannot be compared, and a kind with too many left out", () => {
  const weekend = Date.parse("2026-12-12T15:00:00Z");
  const files = market([{ close, breaks: [dayAt("2026-06-01")], events: [["earnings", moment("2026-10-29", 8)], ["officer", weekend], ["late", weekend], ["insider", moment("2026-11-02", 1)], ...Array.from({ length: 13 }, (_, i): ["offering", number] => ["offering", moment("2026-03-02", 1) + i])] }]);
  const got = closesOf(files, 0)!;
  assert.deepEqual(got.marks.map((m) => [got.days[m.at], m.filed.map((f) => f.type)]), [["2026-10-29", ["earnings"]], ["2026-12-14", ["officer", "late"]]]);
  assert.deepEqual([got.left, got.cuts], [["offering"], [dayAt("2026-06-01")]]);
  assert.equal(closesOf(market([{ close: () => NaN }]), 0), null);
});

test("the last close: its day, how far it is from earlier ones, and why a change is not known", () => {
  const all = (first = 0, breaks: number[] = [], stop = LAST + 1) => closesOf(market([{ first, breaks, close: (d) => (d >= stop ? NaN : close(d)) }]), 0)!;
  const { day, close: last, behind, changes } = lastCloseOf(all(), DAYS[LAST]);
  assert.deepEqual([day, last, behind], ["2026-12-24", 53.31, null]);
  assert.deepEqual(changes.map((c) => [c.name, c.change!.toFixed(4)]), [["1 day", "0.2367"], ["1 month", "0.2367"], ["1 year", "0.3328"]]);
  assert.deepEqual(lastCloseOf(all(LAST - 60), DAYS[LAST]).changes[2], { name: "1 year", change: null, why: "Not traded then" });
  assert.equal(lastCloseOf(all(0, [LAST - 100]), DAYS[LAST]).changes[2].why, "Not known");
  assert.equal(lastCloseOf(all(0, [], LAST - 3), DAYS[LAST]).behind, "2026-12-24");
});

test("a year is the same at the top and in what stands out, also when it began on a day without trading", () => {
  const began = dayAt("2025-12-24");
  const files = market([{ close: (d) => (d === began ? NaN : d < began ? 40 : 50) }]);
  const closes = closesOf(files, 0)!;
  const top = lastCloseOf(closes, DAYS[LAST]).changes[2].change;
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

/* ------------------------------------------------------------------ the projection */

const SPLITS = { days: DAYS, splits: [], breaks: [] };
const all = closesOf(pack(), 0)!;

test("the test's results on the page are those of the file", () => {
  const { reports: r } = JSON.parse(readFileSync("../../research/projection/final.json", "utf8")).months3;
  const two = r["Version 2"].all;
  assert.deepEqual(TESTED, { half: Math.round(two.in50 * 100) / 100, most: Math.round(two.in80 * 100) / 100, outcomes: two.n, better: Math.round((1 - two.loss / r["(b)"].all.loss) * 100) / 100 });
});

test("the projection in words, and none of the words that would promise something", async () => {
  assert.equal(inWords("3 months", LOCKED.months3), "In 3 months: middle $43.23. Half of the outcomes lie between $37.17 and $49.29, 8 of 10 between $31.13 and $57.31.");
  const html = await render(await shownFor(true));
  assert.match(html, /Falcon does not know whether the price will go up or down/);
  assert.match(html, /48% of 175,795 outcomes .* 79% .* only 1% better/s);
  assert.doesNotMatch(html, /50% chance/);
  for (const none of ["It is a fund.", "No projections are locked yet."]) assert.match(await render(await shownFor(true, { projection: async () => ({ none }) })), new RegExp(none.startsWith("It") ? `There is no projection\\. ${none}` : `>${none}`));
});

test("a split since the lock: the same in today's shares, or nothing when it is not known", () => {
  const now = inTodaysShares(LOCKED, { ...SPLITS, splits: [[dayAt("2026-12-22"), 10]] })!;
  assert.equal(now.months3.p50.toFixed(4), "4.3230");
  assert.equal(inTodaysShares(LOCKED, { ...SPLITS, splits: [[dayAt("2026-12-21"), 10]] })!.close, LOCKED.close);
  const unknown = projectedOf(LOCKED, all, { ...SPLITS, breaks: [dayAt("2026-12-22")] });
  assert.ok("none" in unknown && /split/.test(unknown.none));
});

test("the fan opens from its close, holds the numbers of the words at 3 and 12 months, and is cut off when it is very wide", () => {
  const fan = fanOf(all, LOCKED)!;
  const top = fan.levels.at(-1)!.value;
  const [low] = fan.levels.map((l) => l.value);
  const y = (n: number) => 100 * (1 - (n - low) / (top - low));
  const points = fan.most.slice(1, -1).split("L").map((p) => p.split(" ").map(Number));
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.02, `${a} is not ${b}`);
  near(points[0][1], y(LOCKED.close));
  near(points.find(([x]) => x === 100)![1], y(83.53));
  near(points.findLast(([x]) => x === 100)![1], y(19.37));
  assert.equal(fan.capped, null);
  assert.ok(fan.now < fan.months3 && fan.months3 < 100 && fan.since !== null);
  const wide = fanOf(all, { ...LOCKED, months12: { ...LOCKED.months12, p90: 4000 } })!;
  assert.ok(wide.capped! >= CAP * LOCKED.close && wide.capped! < 2 * CAP * LOCKED.close);
  assert.ok(!/-\d/.test(wide.most), "nothing is drawn outside of the box");
  assert.equal(fanOf(all, { ...LOCKED, day: "2024-01-01" }), null);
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

test("a workflow reacts to a company unless a rule about its sector is in the way, and says what else it asks", () => {
  const buy = { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null } as const;
  const sector = (is: string) => ({ kind: "condition", join: "and", rules: [{ rule: "sector", is }, { rule: "debt", is: "less" }] }) as never;
  const late = { kind: "event", event: "late" } as const;
  const one = flow({ e: late, c: sector("Energy"), a: buy }, "ec", "ca");
  assert.deepEqual(reactsOf(one, "Energy"), { events: ["late"], asks: ["debt"] });
  assert.deepEqual(reactsOf(one, "Health"), { events: [], asks: [] });
  assert.deepEqual(reactsOf(flow({ e: late, a: buy }), "Energy").events, [], "a box without a way to an action");
});
