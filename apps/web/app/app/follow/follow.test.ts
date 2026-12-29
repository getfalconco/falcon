// Run: pnpm --filter web test
// Followed companies: what a click does in the browser, what the server asks and answers, and what the list says. Who may
// touch which row is tested as SQL (packages/data-jobs/test/follows-table.test.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React, { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/lib/falcon/db";
import { resultsFrom } from "../expected";
import { NotSaved, followKeeper, shownOf, type Save } from "./keeper";
import { isCik, type Known } from "./known";
import { follow, isCompany, loadFollows, readCompanies, unfollow } from "./store";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};
const later = () => new Promise((done) => setImmediate(done));

/** A server that answers when the test says so. */
function server() {
  const asked: { cik: string; follow: boolean; at: (at: number) => Promise<unknown>; fail: (error?: Error) => Promise<unknown> }[] = [];
  const save: Save = (cik, follow) => new Promise((done, refuse) => asked.push({ cik, follow, at: (at) => (done({ at }), later()), fail: (error = new Error("offline")) => (refuse(error), later()) }));
  return { asked, keeper: followKeeper(save) };
}
const NONE: Known = { at: 100, ciks: [] };

test("a click counts at once, and a page that was read later knows better", async () => {
  const { asked, keeper } = server();
  const on = (known: Known) => shownOf(keeper.of("1"), known, "1").on;
  assert.equal(on(NONE), false);
  void keeper.click("1", NONE);
  assert.equal(on(NONE), true, "before the server has answered");
  assert.equal(on({ at: 500, ciks: [] }), true, "a page that was read while it is being saved may not have it yet");
  await asked[0].at(200);
  assert.deepEqual([on(NONE), keeper.isBehind(NONE)], [true, true], "the page from before still has to say it");
  assert.deepEqual([on({ at: 300, ciks: [] }), keeper.isBehind({ at: 300, ciks: [] })], [false, false], "another device has stopped it since");
  assert.equal(on({ at: 300, ciks: ["1"] }), true);
  assert.equal(keeper.isBehind({ at: 150, ciks: ["1"] }), false);
});

test("what was not saved goes back, says why, and the next click tries again", async () => {
  const { asked, keeper } = server();
  let told = 0;
  keeper.listen(() => told++);
  void keeper.click("1", NONE);
  await asked[0].fail();
  assert.deepEqual(shownOf(keeper.of("1"), NONE, "1"), { ...keeper.of("1"), on: false, problem: "failed" });
  assert.equal(keeper.isBehind(NONE), false);
  void keeper.click("1", NONE);
  assert.deepEqual([keeper.of("1")!.on, keeper.of("1")!.problem], [true, null]);
  await asked[1].fail(new NotSaved("many"));
  assert.deepEqual([keeper.of("1")!.on, keeper.of("1")!.problem], [false, "many"]);
  assert.ok(told >= 4);
  // One that is followed stays followed when stopping fails.
  const mine = { at: 100, ciks: ["2"] };
  void keeper.click("2", mine);
  assert.equal(shownOf(keeper.of("2"), mine, "2").on, false);
  await asked[2].fail();
  assert.equal(shownOf(keeper.of("2"), mine, "2").on, true);
});

test("quick clicks are saved one after the other, and the last one stays", async () => {
  const { asked, keeper } = server();
  for (let i = 0; i < 2; i++) void keeper.click("1", NONE);
  assert.equal(keeper.of("1")!.on, false);
  assert.equal(asked.length, 1, "the second waits for the first");
  await asked[0].at(200);
  assert.deepEqual(asked.map((a) => a.follow), [true, false]);
  await asked[1].at(210);
  assert.deepEqual([keeper.of("1")!.on, keeper.of("1")!.busy, asked.length], [false, false, 2]);
  // Three clicks end where the first one led to: one request is enough.
  for (let i = 0; i < 3; i++) void keeper.click("1", NONE);
  await asked[2].at(220);
  assert.deepEqual([asked.length, keeper.of("1")!.on], [3, true]);
});

/** The table as the data API answers for it. */
function table(answer: (method: string, url: URL, body: unknown, prefer: string) => Response) {
  return createClient("https://test.invalid", "test", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => answer(init?.method ?? "GET", new URL(String(input)), init?.body ? JSON.parse(String(init.body)) : null, new Headers(init?.headers).get("prefer") ?? "") },
  });
}

test("without its table there is nothing to follow with, and any other failure is one", async () => {
  for (const code of ["PGRST205", "42P01"]) assert.equal(await loadFollows(table(() => Response.json({ code, message: "x" }, { status: 404 })), "u1"), null);
  await assert.rejects(loadFollows(table(() => Response.json({ code: "57P01", message: "secret" }, { status: 500 })), "u1"), /^Error: Could not read the followed companies \(57P01\)$/);
});

test("the account's rows and nobody else's, with the time before they were read", async () => {
  const began = Date.now();
  const rows = (user_id: string) =>
    table((_, url) => {
      assert.equal(url.searchParams.get("user_id"), "eq.u1");
      return Response.json([{ user_id, cik: 320193 }]);
    });
  const known = (await loadFollows(rows("u1"), "u1"))!;
  assert.deepEqual(known.ciks, ["320193"]);
  assert.ok(known.at >= began && known.at <= Date.now());
  await assert.rejects(loadFollows(rows("u2"), "u1"), /another user/);
});

test("following sends the number alone, twice is no problem, and a full list is told apart from a failure", async () => {
  const sent: unknown[] = [];
  const db = table((method, url, body, prefer) => {
    sent.push([method, body, url.searchParams.get("user_id"), url.searchParams.get("cik")]);
    if (method === "POST") assert.match(prefer, /ignore-duplicates/);
    return new Response(null, { status: 204 });
  });
  assert.equal(await follow(db, "320193"), true);
  await unfollow(db, "u1", "320193");
  assert.deepEqual(sent, [["POST", { cik: 320193 }, null, null], ["DELETE", null, "eq.u1", "eq.320193"]]);
  assert.equal(await follow(table(() => Response.json({ code: "FAL03", message: "x" }, { status: 400 })), "1"), false);
  await assert.rejects(follow(table(() => Response.json({ code: "57P01", message: "x" }, { status: 500 })), "1"), /57P01/);
  for (const bad of ["", "0", "01", "1.5", "-1", "12345678901", "1 or 1", 1, null]) assert.equal(isCik(bad), false, String(bad));
  assert.ok(isCik("320193"));
});

test("the list: only columns that may be shown, only as parameters, and one that left keeps its last ticker", async () => {
  const asked: { sql: string; params: unknown[] }[] = [];
  const row = { cik: "1", name: "A Co", ticker: "A", listed: true, type: "buyback", form: "8-K", items: ["8.01"], evidence: "The Board authorized a share repurchase program.", day: "2026-12-28" };
  const query = (async (sql: string, params: unknown[] = []) => (asked.push({ sql, params }), [row, { ...row, cik: "2", ticker: "GONE", listed: false, type: null, form: null, items: null, evidence: null, day: null }])) as unknown as Query;
  const [one, two] = await readCompanies(query, ["1", "2"]);
  assert.ok(one.event!.title.length > 5 && one.event!.day === "2026-12-28");
  assert.deepEqual(two, { cik: "2", name: "A Co", ticker: "GONE", listed: false, event: null });
  assert.ok(!("evidence" in one));
  await isCompany(query, "1");
  for (const { sql, params } of asked) {
    assert.doesNotMatch(sql, /\*|\b(fresh|news|price|prices|price_source|rule|rules|judged_as_of|also|reason)\b/);
    assert.equal(new Set(sql.match(/\$\d+/g)).size, params.length);
  }
  assert.deepEqual(await readCompanies((async () => assert.fail("asked")) as unknown as Query, []), []);
});

test("expected results: the newest estimate, from today on, and no day when none is known", () => {
  const pack = { days: ["2026-12-22", "2026-12-23"], sessions: ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2027-01-04"], announced: [{ company: 0, day: 5, at: 1 }, { company: 0, day: 4, at: 2 }, { company: 1, day: 5, at: 1 }, { company: 1, day: -1, at: 2 }, { company: 2, day: 2, at: 1 }] };
  const on = (today: string) => [0, 1, 2, 3, -1].map(resultsFrom(pack, today));
  assert.deepEqual(on("2026-12-29"), ["2026-12-29", null, null, null, null]);
  assert.deepEqual(on("2026-12-24")[2], "2026-12-24");
  // A weekend counts from the next day with trading on.
  assert.deepEqual(on("2026-12-26"), ["2026-12-29", null, null, null, null]);
  assert.deepEqual(on("2027-02-01"), [null, null, null, null, null]);
});

const render = (element: ReactElement) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as AppRouterInstance }, element));

test("the button says what it is about and whether it is pressed, and is not there when nobody knows", async () => {
  const { default: Follow } = await import("./Follow");
  const html = (known: Known | null) => render(createElement(Follow, { cik: "1", name: "A Co", known }));
  assert.match(html(NONE), /<button[^>]*type="button"[^>]*aria-pressed="false" aria-label="Follow A Co"/);
  assert.match(html({ at: 1, ciks: ["1"] }), /aria-pressed="true" aria-label="Follow A Co"/);
  assert.match(html(NONE), /role="status"><\/span>/);
  assert.equal(html(null), "");
});

test("the list on the Portfolio page: results are only expected, one that left says so and has no link", async () => {
  const { default: Followed } = await import("./Followed");
  const known = { at: Date.parse("2026-12-29T12:00:00Z"), ciks: ["1", "2", "3"] };
  const company = (cik: string, more = {}) => ({ cik, name: `Company ${cik}`, ticker: `T${cik}`, listed: true, event: { title: "Announced a buyback", day: "2026-12-28" }, results: "2027-01-30", ...more });
  const html = render(createElement(Followed, { known, companies: [company("1"), company("2", { listed: false, results: null }), company("3", { event: null, results: null })] }));
  assert.match(html, /Expected Jan 30, 2027/);
  assert.match(html, /No longer listed/);
  assert.match(html, /No event yet/);
  assert.match(html, /Not known/);
  assert.match(html, /href="\/company\/T1"/);
  assert.doesNotMatch(html, /href="\/company\/T2"/);
  assert.doesNotMatch(html, /\$|\d%|—|·|null|undefined/);
  assert.doesNotMatch(html, /Show all/);
  const many = Array.from({ length: 12 }, (_, i) => company(String(i + 1)));
  assert.match(render(createElement(Followed, { known, companies: many })), /Show all 12/);
  assert.equal(render(createElement(Followed, { known: { ...known, ciks: [] }, companies: [] })), "", "nothing while nothing is followed");
});
