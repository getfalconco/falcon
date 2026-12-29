// Run: pnpm --filter web test
// The first questions: the ready workflows, what is said of their past, what is kept, and who gets what. Who may touch
// which row is tested as SQL (packages/data-jobs/test/first-answers-table.test.ts).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import React, { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openAt, tradingDays } from "../market";
import { evaluate } from "../workflows/evidence";
import { small } from "../workflows/fixtures/small";
import { cannotConnect, missing, withoutData } from "../workflows/flow";
import { NAME_LENGTH, RANKINGS, SECTORS, isTrade, newWorkflow, readWorkflow, type EventType, type Offer } from "../workflows/model";
import { PACK_FOLDER, readState, type FilesPack } from "../workflows/pack-files";
import { lastTime, lookBack } from "./look";
import { HOLDS, INTERESTS, holdOf, readyFor, type Hold, type Interest, type Look, type Past } from "./ready";
import { lastSaid, pastSaid } from "./say";
import { loadAnswers, readAnswers, saveAnswers } from "./store";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const ALL = (Object.keys(INTERESTS) as Interest[]).flatMap((interest) => (Object.keys(HOLDS) as Hold[]).map((hold) => ({ interest, hold, ...readyFor(interest, hold) })));

/** 100 companies at 10. On day `d` company `d` files its results; the next day its price rises to 11, or for every fourth falls to 5. */
const DAYS = tradingDays("2026-01-02", "2026-12-24");
function market(type: EventType = "earnings", count = 100): FilesPack {
  const names = Array.from({ length: count }, (_, i) => `C${i}`);
  const prices = Object.fromEntries(names.map((c, i) => [c, DAYS.map((_, d): [number, number] => (d <= i ? [10, 10] : d === i + 1 ? [10, 10] : i % 4 === 0 ? [5, 5] : [11, 11]))]));
  const pack = small(names.map((c, i): [string, number, EventType] => [c, openAt(DAYS[i]) + 10 * 3_600_000, type]), { prices, more: names }, DAYS);
  return { ...pack, sessions: DAYS, offer: { boxes: { "event:earnings": "real", "event:insider": "real" }, sectors: ["Energy"], details: false }, built: `${type} ${count}`, placeOf: () => -1, cikOf: () => assert.fail("not asked"), recordsOf: () => assert.fail("not asked") };
}

function complete(offer: Offer) {
  for (const { name, flow } of ALL) {
    assert.deepEqual(missing(flow, offer), [], name);
    assert.equal(withoutData(flow, offer).size, 0, name);
  }
}

test("each ready workflow is complete and is read back as it is: a workflow that is off", () => {
  assert.equal(ALL.length, 8);
  for (const { name, flow } of ALL) {
    const w = newWorkflow("w-1", name, flow);
    assert.deepEqual(readWorkflow(JSON.stringify(w), cannotConnect), { workflow: w }, name);
    assert.deepEqual([w.on, w.version, w.ran], [false, 1, null]);
    assert.ok(name.length <= NAME_LENGTH);
  }
  const keys = ["earnings", "insider", "buyback", "late", "restate", "impairment", "debt"].map((e) => `event:${e}`);
  complete({ boxes: Object.fromEntries([...keys, ...Object.keys(RANKINGS).map((k) => `ranking:${k}`)].map((k) => [k, "real" as const])), sectors: SECTORS, details: false });
});

test("the data on this machine has every box of them", { skip: !existsSync(path.join(PACK_FOLDER, "pack.json")) && "no data here" }, async () => complete((await readState()).offer));

test("the sentence says what the boxes do, and every short has a limit", () => {
  for (const { hold, said, flow } of ALL) {
    const [action] = flow.boxes.filter(isTrade);
    assert.deepEqual([action.days, action.size], [HOLDS[hold].days, 5]);
    assert.ok(said.includes(`${HOLDS[hold].days} trading days`), said);
    assert.equal(action.do === "short", / bets that the price falls\./.test(said));
    if (action.do === "short") assert.ok(said.includes(`a loss of ${action.lossLimit}%`));
    else assert.match(said, /buys the stock/);
  }
  assert.equal(holdOf({ interest: "bad", hold: null }), "weeks");
});

const WORDS = /[—–·]|target|will reach|buy signal|upside|should|guarantee|profitable/i;
const past = (p: Partial<Past> = {}): Look => ({ times: 1200, from: "2024-07-01", through: "2026-12-28", last: null, past: { trades: 551, lost: 308, average: 0.004, worst: -0.439, clear: null, left: 0, ...p } });

test("what is said of the past: the bad side always, no difference where there is none, and no promise", () => {
  assert.deepEqual(pastSaid(past()), [
    "From Jul 1, 2024 to Dec 28, 2026 this happened 1,200 times. It has room for 20 stocks at a time, so it would have made 551 trades.",
    "308 of them lost money. The worst one lost 43.9% of what was put in.",
    "On average a trade made 0.4% after costs. There was no clear difference to similar companies, so chance alone could have made this.",
  ]);
  assert.match(pastSaid(past({ worst: -1.218, average: -0.025 })).join(" "), /The worst one lost 121\.8% of what was put in\. A bet on a falling price can lose more than was put in\. On average a trade lost 2\.5%/);
  assert.match(pastSaid(past({ clear: "behind" })).join(" "), /clearly worse than similar companies/);
  assert.match(pastSaid(past({ clear: "ahead" })).join(" "), /says nothing about the next trades/);
  assert.match(pastSaid(past({ left: 1 })).at(-1)!, /^Not in these numbers: 1 trade whose company left the market\.$/);
  assert.match(pastSaid({ ...past(), past: null }).join(" "), /too few trades to say/);
  const without = pastSaid({ ...past(), past: undefined }).join(" ");
  assert.doesNotMatch(without, /%|average|551/);
  assert.match(without, /Many of its trades lost money\./);
  assert.equal(lastSaid({ ticker: "AAA", name: "Example", day: "2026-12-23" }), "The last time this happened: Dec 23, 2026, at Example.");
  for (const text of [...ALL.flatMap((r) => [r.name, r.said]), ...Object.values(INTERESTS).flatMap((i) => [i.name, i.about]), ...pastSaid(past()), without]) assert.doesNotMatch(text, WORDS, text);
});

test("its past is the count of the Workflows page, with the trades that lost", async () => {
  const pack = market();
  const { flow } = readyFor("results", "weeks");
  const { run } = evaluate(flow, pack);
  const look = await lookBack("somebody", flow, pack);
  const results = run.entries.flatMap((e) => (e.status === "closed" ? [e.trade!.result] : []));
  assert.ok(results.length >= 30 && results.some((r) => r < 0));
  assert.deepEqual([look.past!.trades, look.past!.lost], [run.total.trades, results.filter((r) => r < 0).length]);
  assert.equal(look.past!.worst, Math.round(Math.min(...results) * 1000) / 1000);
  assert.equal(look.past!.average, Math.round(run.total.result! * 1000) / 1000);
  assert.deepEqual([look.times, look.from, look.through], [100, DAYS[0], DAYS.at(-1)]);
  assert.deepEqual(look.last, { ticker: "C99", name: look.last!.name, day: DAYS[99] });
  assert.deepEqual(await lastTime("somebody", flow, pack), look.last, "the Portfolio page says the same");
  // Nothing that a price could be worked out from.
  assert.doesNotMatch(JSON.stringify(look), /price|shares|open|close/);
});

test("too few trades have no numbers, and what never happened has no last time", async () => {
  const { flow } = readyFor("results", "months");
  assert.equal((await lookBack("somebody", flow, market("earnings", 12))).past, null);
  const never = await lookBack("somebody", readyFor("insiders", "weeks").flow, market("earnings", 12));
  assert.deepEqual([never.times, never.last, never.past], [0, null, null]);
});

/** The data API as far as the table needs it. */
function api(reply: (method: string, url: URL, body: unknown) => Response) {
  const asked: { method: string; query: string; body: unknown }[] = [];
  const db = createClient("https://test.invalid", "test", {
    global: {
      fetch: async (input, init) => {
        const [url, body] = [new URL(String(input)), init?.body ? JSON.parse(String(init.body)) : null];
        asked.push({ method: init?.method ?? "GET", query: decodeURIComponent(url.search), body });
        return reply(init?.method ?? "GET", url, body);
      },
    },
  });
  return { db, asked };
}

test("the answers: one row, only one's own, and without the table nothing is kept and nothing fails", async () => {
  const mine = api((method) => (method === "GET" ? Response.json([{ user_id: "me", interest: "bad", hold: null }]) : new Response(null, { status: 201 })));
  assert.deepEqual(await loadAnswers(mine.db, "me"), { interest: "bad", hold: null });
  assert.equal(await saveAnswers(mine.db, "me", { interest: "results", hold: "weeks" }), true);
  assert.equal(await saveAnswers(mine.db, "me", { interest: null, hold: null }), true);
  assert.deepEqual(mine.asked.map((a) => [a.method, a.body]), [["GET", null], ["POST", { interest: "results", hold: "weeks" }], ["DELETE", null]]);
  assert.match(mine.asked[2].query, /user_id=eq\.me/);
  await assert.rejects(loadAnswers(mine.db, "you"), /another user/);
  const gone = api(() => Response.json({ code: "PGRST205", message: "no table" }, { status: 404 }));
  assert.equal(await loadAnswers(gone.db, "me"), null);
  assert.equal(await saveAnswers(gone.db, "me", { interest: "bad", hold: null }), false);
  const down = api(() => Response.json({ code: "57P01", message: "secret" }, { status: 400 }));
  await assert.rejects(saveAnswers(down.db, "me", { interest: "bad", hold: null }), /^Error: Could not save the first answers \(57P01\)$/);
  assert.deepEqual(readAnswers({ interest: "bad", hold: null }), { interest: "bad", hold: null });
  for (const wrong of [{}, { interest: "bad" }, { interest: "Apple", hold: null }, { interest: null, hold: 3 }, { interest: "toString", hold: null }]) assert.equal(readAnswers(wrong), null);
});

test("the route: what comes from prices is only in the answer for those who may see that", async () => {
  const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
  let user: unknown = { id: "1", email: "tester@example.com", verified: true };
  const server = require.resolve("../../../lib/auth/server");
  const packs = require.resolve("../workflows/pack-files");
  const loader = require("node:module") as { _load: (name: string, ...rest: unknown[]) => unknown };
  const real = loader._load;
  loader._load = (name, ...rest) => (name === "server-only" ? {} : real(name, ...rest));
  replace(server, { currentUser: async () => user, requireUser: async () => user, serverClient: () => ({}) });
  replace(packs, { ...require(packs), packNow: async () => market() });
  Object.assign(process.env, { ADMIN_EMAILS: "owner@example.com", FALCON_TESTERS: "tester@example.com" });
  delete process.env.ADMIN_USER_IDS;
  delete process.env.FALCON_PRICE_VIEWS;
  const { GET } = require("./route") as typeof import("./route");
  const ask = async (query: string) => {
    const response = await GET(new Request(`https://app.getfalcon.co/first?${query}`));
    return { status: response.status, body: (await response.json()) as Look };
  };
  const tester = await ask("interest=results&hold=weeks");
  assert.equal(tester.status, 200);
  assert.deepEqual(Object.keys(tester.body).sort(), ["from", "last", "through", "times"]);
  user = { id: "2", email: "owner@example.com", verified: true };
  const { body } = await ask("interest=results&hold=weeks");
  assert.ok(body.past!.trades >= 30);
  for (const query of ["interest=Apple&hold=weeks", "interest=results", "interest=results&hold=days", "cik=abc"]) assert.equal((await ask(query)).status, 400, query);
  user = null;
  assert.equal((await ask("interest=results&hold=weeks")).status, 401);
});

const html = (element: ReactElement) => renderToStaticMarkup(element).replace(/<svg.*?<\/svg>/g, "");

test("the empty Portfolio page always has something to do first, and offers one's own ready workflow", () => {
  const Ways = (require("./Ways") as typeof import("./Ways")).default;
  const names = (props: Parameters<typeof Ways>[0]) => [...html(createElement(Ways, props)).matchAll(/<b>(.*?)<\/b>/g)].map((m) => m[1]);
  const skipped = { interest: null, hold: null };
  assert.deepEqual(names({ waits: false, follows: false, ...skipped }), ["Answer three short questions", "Build a workflow of your own"]);
  assert.deepEqual(names({ waits: false, follows: null, ...skipped }), ["Answer three short questions", "Build a workflow of your own"], "without the table of followed companies");
  assert.deepEqual(names({ waits: false, follows: false, interest: "bad", hold: null }), ["Look at your ready workflow", "Follow companies you know", "Build a workflow of your own"]);
  assert.match(html(createElement(Ways, { waits: false, follows: true, interest: "bad", hold: "months" })), /Short after bad news, hold for months\. You turn it on yourself\./);
  assert.deepEqual(names({ waits: true, follows: false, ...skipped }), ["Follow companies you know"]);
  assert.deepEqual(names({ waits: true, follows: true, ...skipped }), []);
});

test("the account page: the answers in words, or the way to the questions", () => {
  const FirstAnswers = (require("../../account/FirstAnswers") as typeof import("../../account/FirstAnswers")).default;
  assert.match(html(createElement(FirstAnswers, { answers: { interest: "bad", hold: "weeks" } })), /interested in bad news, keeps a stock for weeks\..*href="\/\?questions=1".*Change them.*Delete them/);
  assert.match(html(createElement(FirstAnswers, { answers: null })), /href="\/\?questions=1">Answer the first questions/);
});
