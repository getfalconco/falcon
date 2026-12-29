// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { guarded } from "../data/read";
import { find } from "./find";
import { asker, isSlash, tidy, type Answer } from "./lookup";

const apple = { cik: "320193", ticker: "AAPL", name: "Apple Inc.", sector: "Information Technology" };

test("a company in the answer has SEC's number, the ticker, the name and the sector, and nothing else", async () => {
  const query = (async () => [{ ...apple, symbols: ["AAPL"] }]) as unknown as Query;
  assert.deepEqual(await find(query, "aapl"), [apple]);
});

test("a text is cut and cleaned, goes in as a parameter, and an empty one asks nothing", async () => {
  const asked: { sql: string; params: unknown[] }[] = [];
  const query = (async (sql: string, params: unknown[]) => (asked.push({ sql, params }), [])) as unknown as Query;
  for (const nothing of ["", "   ", "\0", " \0 "]) assert.deepEqual(await find(query, nothing), []);
  assert.equal(asked.length, 0);
  await find(query, `x'; drop table a; --\0${"y".repeat(500)}`);
  assert.doesNotMatch(asked[0].sql, /drop/);
  assert.equal(asked[0].params.at(-1), 8);
  for (const p of asked[0].params.slice(0, -1) as string[]) assert.ok(p.length <= 90 && !p.includes("\0"));
  assert.equal(tidy(` ${"a".repeat(79)} b`), "a".repeat(79));
});

test("without an account nothing is asked", async () => {
  await assert.rejects(find(guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query), "a"), /^Error: no$/);
});

const later = () => new Promise((done) => setImmediate(done));
/** A server that answers when the test says so. */
function server() {
  const calls: { q: string; signal: AbortSignal; reply: (companies: unknown, status?: number) => void; fail: () => void }[] = [];
  const get = (url: string, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((done, fail) => calls.push({ q: new URL(url, "http://x").searchParams.get("q")!, signal, reply: (companies, status = 200) => done(Response.json({ companies }, { status })), fail: () => fail(new Error("down")) }));
  return { calls, get };
}

test("it waits 200 ms after the last key, and asks once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, get } = server();
  const ask = asker(() => undefined, get);
  ask("a");
  t.mock.timers.tick(199);
  ask("ap");
  t.mock.timers.tick(199);
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(calls.map((c) => c.q), ["ap"]);
  ask("app", true);
  assert.deepEqual(calls.map((c) => c.q), ["ap", "app"]);
});

test("an old answer never replaces a newer one, not even when it could not be called back", async () => {
  const { calls, get } = server();
  const told: Answer[] = [];
  const ask = asker((a) => told.push(a), get);
  ask("a", true);
  ask("ap", true);
  assert.ok(calls[0].signal.aborted && !calls[1].signal.aborted);
  calls[1].reply([apple]);
  await later();
  calls[0].reply([{ ...apple, ticker: "A" }]);
  await later();
  assert.deepEqual(told, [{ text: "ap", companies: [apple], known: null }]);
  // An emptied field wants no answer at all.
  ask("app", true);
  ask("");
  calls[2].reply([apple]);
  await later();
  assert.equal(told.length, 1);
});

test("a search that failed is told apart from one that found nothing", async () => {
  const { calls, get } = server();
  const told: Answer[] = [];
  const ask = asker((a) => told.push(a), get);
  for (const end of [(c: (typeof calls)[0]) => c.reply([]), (c: (typeof calls)[0]) => c.fail(), (c: (typeof calls)[0]) => c.reply([], 401), (c: (typeof calls)[0]) => c.reply("<html>")]) {
    ask("zz", true);
    end(calls.at(-1)!);
    await later();
  }
  assert.deepEqual(told.map((a) => a.companies), [[], null, null, null]);
});

test('"/" leads to the search, but not while somebody types, with a modifier or over a dialog', () => {
  const key = { key: "/", ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false, isComposing: false };
  const place = (inside: boolean) => ({ closest: () => (inside ? {} : null) });
  assert.ok(isSlash(key, null, false));
  assert.ok(isSlash(key, place(false), false));
  assert.ok(!isSlash(key, place(true), false));
  assert.ok(!isSlash(key, place(false), true));
  for (const other of [{ key: "a" }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { defaultPrevented: true }, { isComposing: true }]) assert.ok(!isSlash({ ...key, ...other }, null, false));
});
