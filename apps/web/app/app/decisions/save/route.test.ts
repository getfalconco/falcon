// Run: pnpm --filter web test
// One decision from the click to the answer, day by day, with invented prices and a service of our own instead of the
// network. The service keeps the moments like the database does; that nobody can change a reason or a moment there is
// tried on the real migration in packages/data-jobs/test/decisions-table.test.ts.
import assert from "node:assert/strict";
import Module from "node:module";
import { beforeEach, mock, test } from "node:test";
import { TERMS_VERSION } from "../../../../lib/terms";
import { packAfter } from "../../workflows/fixtures/cut";
import { DAYS, at, small } from "../../workflows/fixtures/small";
import type { Pack } from "../../workflows/pack";
import type { FilesPack } from "../../workflows/pack-files";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";
delete process.env.ALERTS_DISCORD_WEBHOOK_URL;

const HOST = "app.getfalcon.co";
const ME = "22222222-2222-4222-8222-222222222222";
let account = "owner@example.com";
const person = () => ({ id: ME, aud: "authenticated", email: account, email_confirmed_at: "2026-06-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-06-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
replace(require.resolve("next/headers"), {
  cookies: () => ({ getAll: () => (account ? [{ name: "sb-test-auth-token", value: `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}` }] : []), set: () => {} }),
  headers: () => new Headers({ host: HOST }),
});
// Next has this one itself, and it does nothing on a server.
const { _resolveFilename: resolve } = Module as unknown as { _resolveFilename: (...all: unknown[]) => string };
Object.assign(Module, { _resolveFilename: (name: string, ...rest: unknown[]) => (name === "server-only" ? "server-only" : resolve(name, ...rest)) });
replace("server-only", {});
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

const FILING = "0000000001-26-000007";
const read = async (sql: string, [asked]: [string[]]) =>
  sql.includes("falcon.companies")
    ? [{ cik: "1", name: "AAA CORP", ticker: "AAA" }, { cik: "2", name: "BBB CORP", ticker: "BBB" }].filter((c) => asked.includes(c.cik))
    : [{ accession: FILING, cik: "1", type: "impairment", form: "8-K", items: "2.06", evidence: "", url: "https://www.sec.gov/Archives/edgar/data/1/x-index.htm", day: "2026-06-01" }].filter((f) => asked.includes(f.accession));
replace(require.resolve("../../../../lib/falcon/db"), { read, claimAlert: async () => null });

/** On Friday, June 5, it opens 12% lower and stays there. */
const PRICES = { AAA: DAYS.map((_, d): [number, number] => (d < 4 ? [100, 100] : [88, 88])) };
let market: Pack = small([], { prices: PRICES });
const files = require("../../workflows/pack-files") as typeof import("../../workflows/pack-files");
replace(require.resolve("../../workflows/pack-files"), { ...files, packNow: async () => ({ ...market, built: market.days.at(-1), placeOf: (cik: string) => (Number(cik) <= 3 ? Number(cik) - 1 : -1), cikOf: (company: number) => String(company + 1) }) as unknown as FilesPack });

/* The service: rows with its own moments, and the three things that can be done with one. */
type Row = Record<string, any> & { id: string };
let rows: Row[] = [];
let notes: Row[] = [];
let there = true;
let refuse: string | null = null;
/** The tables that were asked for. */
let asked: string[] = [];
let calls: { method: string; path: string; body: any }[] = [];
const now = () => new Date().toISOString();
const id = () => `${String(rows.length + notes.length + 1).padStart(8, "0")}-1111-4111-8111-111111111111`;
const problem = (code: string, status = 400) => Response.json({ code, message: "secret" }, { status });
globalThis.fetch = (async (input: string, init: { method?: string; body?: string } = {}) => {
  const { pathname } = new URL(String(input));
  if (pathname.endsWith("/user")) return Response.json(person());
  const [table, method, body] = [pathname.split("/").at(-1)!, init.method ?? "GET", init.body ? JSON.parse(init.body) : null];
  if (table === "account_terms") return Response.json([{ version: TERMS_VERSION, accepted_at: "2026-06-01T00:00:00Z" }]);
  asked.push(table);
  if (method !== "GET") calls.push({ method, path: table, body });
  if (!table.includes("decision")) return Response.json([]);
  if (!there) return problem("PGRST205", 404);
  if (method === "GET") return Response.json(table === "demo_decisions" ? rows : notes);
  if (refuse) return problem(refuse);
  if (table === "demo_decisions") rows.push({ id: id(), user_id: ME, ...body, decided_at: now(), taken_back_at: null, closed_at: null, answer: null, answered_at: null });
  else if (table === "demo_decision_notes") notes.push({ id: id(), user_id: ME, ...body, written_at: now() });
  else {
    const row = rows.find((r) => r.id === body.decision);
    if (!row || row.answer) return Response.json(false);
    Object.assign(row, table.startsWith("take") ? { taken_back_at: now() } : table.startsWith("close") ? { closed_at: now() } : { answer: body.held, answered_at: now() });
    return Response.json(true);
  }
  return new Response(null, { status: 201 });
}) as unknown as typeof fetch;

const { POST } = require("./route") as typeof import("./route");
const { loadMyDecisions, decisionsAreFor } = require("../my-decisions") as typeof import("../my-decisions");
const { loadMyPortfolio, myHeldTickers } = require("../../my-portfolio") as typeof import("../../my-portfolio");

Object.assign(globalThis, { React: require("react") });
require.extensions[".css"] = (module) => {
  module.exports = {};
};
const { default: DecisionsPage } = require("../page") as typeof import("../page");

const WHY = "The market forgets how good its next results will be.";
const WISH = { do: "decide", cik: "1", side: "buy", size: 5, days: 4, reason: WHY, wrong: { kind: "price", percent: 10 }, accession: FILING };
const post = async (body: object, headers: Record<string, string> = {}): Promise<[number, any]> => {
  const response = await POST(new Request(`https://${HOST}/decisions/save`, { method: "POST", headers: { host: HOST, origin: `https://${HOST}`, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  return [response.status, await response.json().catch(() => null)];
};
const mine = async () => (await loadMyDecisions(read as never))!;
/** It is so many hours after the open of this day, and the prices are known up to the close of `known`. */
const itIs = (day: number, hours: number, known: number) => {
  mock.timers.setTime(at(day, hours));
  market = packAfter(small([], { prices: PRICES }), known);
};

const quiet = console.error;
let logged: string[] = [];
console.error = (...a: unknown[]) => void logged.push(a.join(" "));
process.on("exit", () => (console.error = quiet));
mock.timers.enable({ apis: ["Date"], now: at(1, 8) });
beforeEach(() => {
  [rows, notes, calls, logged, there, refuse, account] = [[], [], [], [], true, null, "owner@example.com"];
  delete process.env.FALCON_PRICE_VIEWS;
  itIs(1, 8, 1);
});

const whoItIs = () => ({ id: ME, email: account, verified: true });

test("without the tables nothing fails, nothing is saved and nothing is offered", async () => {
  there = false;
  assert.equal(await decisionsAreFor(whoItIs()), false);
  assert.equal(await loadMyDecisions(read as never), null);
  assert.deepEqual([(await loadMyPortfolio()).positions, await myHeldTickers()], [[], []]);
  assert.equal((await post(WISH))[0], 503);
  there = true;
  assert.equal(await decisionsAreFor(whoItIs()), false, "it is not asked for at every page");
  mock.timers.setTime(at(2, 0));
  assert.equal(await decisionsAreFor(whoItIs()), true);
  there = false;
  assert.equal(await decisionsAreFor(whoItIs()), true);
});

test("from the click to the answer", async () => {
  // Tuesday evening. The moment is the service's: what the browser says of it does not even get there.
  assert.deepEqual(await post({ ...WISH, decided_at: "2020-01-01T00:00:00Z", user_id: "1" }), [200, { opens: "2026-06-03" }]);
  assert.deepEqual(calls, [{ method: "POST", path: "demo_decisions", body: { cik: 1, side: "buy", size: 5, days: 4, reason: WHY, wrong_kind: "price", wrong_value: 10, accession: FILING } }]);
  let [d] = (await mine()).shown;
  assert.deepEqual([d.ticker, d.state, d.opens, d.can, d.event?.day, d.reason, d.wrong], ["AAA", "waiting", "2026-06-03", ["back"], "2026-06-01", WHY, "The price falls by 10%"]);
  assert.deepEqual((await loadMyPortfolio()).coming.signals.map((s) => [s.ticker, s.by.hand, s.reason.text]), [["AAA", true, WHY]]);
  assert.deepEqual(await post(WISH), [409, { problem: "You have already decided on this stock. That trade waits for its open." }]);

  // Wednesday evening: it was opened. It is too late to take it back and too early to answer.
  itIs(2, 8, 2);
  [d] = (await mine()).shown;
  assert.deepEqual([d.state, d.opened, d.day, d.days, d.ends, d.can, d.proof], ["open", "2026-06-03", 1, 4, "2026-06-09", ["close"], null]);
  assert.deepEqual(await myHeldTickers(), ["AAA"]);
  assert.match((await post(WISH))[1].problem, /^Your own trade already holds this stock/);
  assert.match((await post({ do: "answer", id: d.id, held: "yes" }))[1].problem, /^It cannot be answered now/);

  // Friday evening: what would prove it wrong has happened. It is told on both pages, and the position stays.
  itIs(4, 8, 4);
  [d] = (await mine()).shown;
  assert.deepEqual([d.state, d.proof!.text], ["open", "On June 5 the price closed 10% or more below where it was opened."]);
  const portfolio = await loadMyPortfolio();
  assert.deepEqual([portfolio.positions.length, portfolio.cards[0].title, portfolio.unanswered], [1, "This is what you said would prove you wrong", undefined]);
  assert.equal((await post({ do: "note", id: d.id, text: "  It fell more than I thought. " }))[0], 200);

  // Tuesday morning it was sold, and with that day's prices the page asks.
  itIs(6, 1, 5);
  assert.deepEqual((await mine()).shown[0].can, ["close"], "the price of today's open is not known yet");
  itIs(6, 8, 6);
  [d] = (await mine()).shown;
  assert.deepEqual([d.state, d.closed, d.can, d.note], ["closed", "2026-06-09", ["answer"], "Its horizon of 4 trading days ended"]);
  // 5,000 dollars, 12% down, and the costs of both ways. The two others did not move.
  assert.deepEqual([d.profit, d.share, d.against], [-647, -0.129, -0.129]);
  assert.deepEqual(d.notes, [{ text: "It fell more than I thought.", at: new Date(at(4, 8)).toISOString() }]);
  assert.equal((await loadMyPortfolio()).unanswered, 1);
  assert.equal((await post({ do: "answer", id: d.id, held: "maybe" }))[0], 400);
  assert.deepEqual(await post({ do: "answer", id: d.id, held: "no" }), [200, {}]);
  const last = await mine();
  assert.deepEqual([last.shown[0].answer, last.shown[0].can, last.summary], ["no", [], { finished: 1, groups: null }]);
  assert.equal((await loadMyPortfolio()).unanswered, undefined);
  assert.equal((await post({ do: "answer", id: d.id, held: "yes" }))[0], 409, "an answer is given once");
  assert.equal(last.shown[0].reason, WHY);
  assert.ok(calls.every((c) => c.method === "POST"), "nothing is ever changed in a table");
});

test("taken back before the open it stays in the list and is never a trade", async () => {
  await post({ ...WISH, accession: null });
  assert.deepEqual(await post({ do: "back", id: rows[0].id }), [200, {}]);
  itIs(5, 8, 5);
  assert.deepEqual((await mine()).shown.map((s) => [s.state, s.can]), [["back", []]]);
  assert.deepEqual([(await loadMyPortfolio()).positions, await myHeldTickers()], [[], []]);
});

test("it refuses strangers, other sites, no reason, unknown companies and filings of others", async () => {
  account = "stranger@example.com";
  assert.equal((await post(WISH))[0], 401);
  account = "owner@example.com";
  assert.equal((await post(WISH, { origin: "https://evil.example" }))[0], 403);
  for (const more of [{ reason: "Too short." }, { do: "buy" }, { do: "note", id: "1" }, { do: "back" }, { size: 50 }, { reason: "x".repeat(501) }]) assert.equal((await post({ ...WISH, ...more }))[0], 400, JSON.stringify(more).slice(0, 60));
  assert.equal((await post({ ...WISH, more: "x".repeat(6000) }))[0], 413);
  assert.deepEqual(await post({ ...WISH, cik: "2" }), [409, { problem: "This filing is not one of this company." }]);
  assert.match((await post({ ...WISH, cik: "77", accession: null }))[1].problem, /no prices of this company/);
  assert.deepEqual(calls, []);
});

test("for whoever may not see what is worked out from prices there is none of it, and rows from before are not counted", async () => {
  // Decided while it was open to testers.
  account = "tester@example.com";
  process.env.FALCON_PRICE_VIEWS = "testers";
  assert.equal((await post(WISH))[0], 200);
  assert.equal(await decisionsAreFor(whoItIs()), true);
  itIs(2, 8, 2);
  assert.deepEqual(await myHeldTickers(), ["AAA"]);

  for (const value of [undefined, "owner", "tester"]) {
    if (value === undefined) delete process.env.FALCON_PRICE_VIEWS;
    else process.env.FALCON_PRICE_VIEWS = value;
    [calls, asked] = [[], []];
    for (const body of [WISH, { do: "back", id: rows[0].id }, { do: "note", id: rows[0].id, text: "More" }, {}, { do: "x".repeat(9000) }]) assert.deepEqual(await post(body), [404, { problem: "Not found" }]);
    assert.equal(await decisionsAreFor(whoItIs()), false);
    assert.equal(await loadMyDecisions(read as never), null);
    const portfolio = await loadMyPortfolio();
    assert.deepEqual([portfolio.positions, portfolio.coming.signals, portfolio.everOn, await myHeldTickers()], [[], [], false, []]);
    assert.doesNotMatch(JSON.stringify(portfolio), /unanswered|hand|forgets/);
    assert.ok(!asked.some((table) => table.includes("decision")), "nobody even asks for them");
    assert.equal(rows.length, 1, "and they are kept");
  }
  await assert.rejects(async () => DecisionsPage(), /NEXT_NOT_FOUND/);
  process.env.FALCON_PRICE_VIEWS = "testers";
  assert.deepEqual(await myHeldTickers(), ["AAA"], "they are there again");
});

test("the limits are said, and a problem never carries what was written", async () => {
  for (const [code, said] of [["FAL05", /20 decisions in the last 24 hours/], ["FAL04", /1,000 decisions/]] as const) {
    refuse = code;
    const [status, answer] = await post(WISH);
    assert.equal(status, 409);
    assert.match(answer.problem, said);
  }
  refuse = "23514";
  assert.deepEqual(await post(WISH), [503, { problem: "It could not be saved. Try again in a moment." }]);
  assert.ok(logged.length > 0);
  assert.doesNotMatch(logged.join("\n"), /forgets|secret|owner@/);
});
