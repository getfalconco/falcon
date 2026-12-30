// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { guarded } from "../data/read";
import { find } from "./find";
import { searchHere } from "./here";
import { kept } from "./kept";
import { readList } from "./list";
import { asker, isSlash, tidy, type Answer } from "./lookup";
import { MOST, listed, pack, ranked, unpack } from "./rank";

const apple = { cik: "320193", ticker: "AAPL", name: "Apple Inc.", sector: "Information Technology" };
/** As the database gives it: the shortest ticker first, the ones without a ticker last. */
const co = (ticker: string | null, name: string, ...symbols: string[]) => listed({ cik: String(name.length * 1000 + (ticker ?? "").length), ticker: ticker!, name, sector: ticker === "GE" ? null : "Industrials", symbols: ticker ? [ticker, ...symbols] : symbols });
const LIST = [co("C", "CITIGROUP INC", "C-PN"), co("GE", "GENERAL ELECTRIC CO"), co("GEV", "GE VERNOVA INC."), co("BRK-B", "BERKSHIRE HATHAWAY INC", "BRK-A"), co("GELE", "The Gelec 100%_ Works"), co(null, "OLD GENERAL MERGER CORP", "OLDGE")];
const names = (q: string) => ranked(LIST, q).map((c) => c.ticker ?? c.name);

test("a company in the answer has SEC's number, the ticker, the name and the sector, and nothing else", async () => {
  assert.deepEqual(await find(async () => [listed({ ...apple, symbols: ["AAPL"] })], "aapl"), [apple]);
});

test("a text is cut and cleaned, and an empty one asks nothing", async () => {
  for (const nothing of ["", "   ", "\0", " \0 "]) assert.deepEqual(await find(() => assert.fail("asked"), nothing), []);
  assert.equal(tidy(` ${"a".repeat(79)} b`), "a".repeat(79));
});

test("the order: the ticker, another symbol, tickers and names that begin with it, a word that does, any other name", () => {
  assert.deepEqual(names("ge"), ["GE", "GEV", "GELE", "OLD GENERAL MERGER CORP"]);
  assert.deepEqual(names("general"), ["GE", "OLD GENERAL MERGER CORP"]);
  for (const q of ["brk.a", "BRK/A", "brk-a", "hathaway", "shire"]) assert.deepEqual(names(q), ["BRK-B"], q);
  // What stands for other characters in Postgres stands for itself.
  assert.deepEqual([names("%"), names("0%_"), names("_"), names("\\")], [["GELE"], ["GELE"], ["GELE"], []]);
  assert.equal(ranked(Array.from({ length: 50 }, () => LIST[0]), "c").length, MOST);
});

test("the browser finds the same as the server: nothing is lost on the way", async () => {
  const there = unpack(JSON.parse(JSON.stringify(pack(LIST))));
  assert.deepEqual(there.map((c) => ({ ...c, symbols: [c.ticker, ...c.symbols].filter(Boolean) })), LIST);
  for (const q of ["c", "g", "ge", "GEV", "c-pn", "oldge", "inc", "e", " "]) assert.deepEqual(ranked(there, tidy(q)), await find(async () => LIST, q), q);
});

test("the list has nothing beside what the search needs, and without an account nothing is asked", async () => {
  const sent = pack(await readList((async () => [{ ...apple, symbols: ["AAPL", "X"], market_cap_usd_bn: 1 }]) as unknown as Query));
  assert.deepEqual(sent, { sectors: [apple.sector], ciks: [320193], tickers: ["AAPL"], names: [apple.name], sector: [0], symbols: { 0: ["X"] } });
  await assert.rejects(readList(guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query)), /^Error: no$/);
});

test("what is kept is got once for everybody, anew when it is old, and an old one is better than none", async () => {
  let [time, asked, down] = [0, 0, false];
  const failures: unknown[] = [];
  const it = kept(async () => (asked++, down ? Promise.reject(new Error("down")) : asked), { long: 100, pause: 10, failed: (e) => failures.push(e), now: () => time });
  assert.equal(it.now(), null);
  assert.deepEqual(await Promise.all([it.get(), it.get()]), [1, 1]);
  [time, down] = [100, true];
  assert.deepEqual([await it.get(), await it.get(), asked, failures.length], [1, 1, 2, 1]);
  [time, down] = [110, false];
  assert.deepEqual([await it.get(), it.now()], [3, 3]);
  const never = kept(() => (asked++, Promise.reject(new Error("down"))), { long: 100, pause: 10, now: () => time });
  await assert.rejects(never.get());
  await assert.rejects(never.get());
  assert.equal(asked, 4);
  time = 120;
  await assert.rejects(never.get());
  assert.equal(asked, 5);
});

test("the browser gets the list and the followed companies once, and the later answer about those counts", async () => {
  let time = 0;
  const asked: string[] = [];
  const here = searchHere(async (url) => (asked.push(url), Response.json(url === "/search/list" ? pack(LIST) : { companies: [], known: { at: 5, ciks: ["1"] } })), () => time);
  assert.equal(here.find("ge"), null);
  here.ready();
  here.ready();
  await here.load();
  await later();
  assert.deepEqual(here.find("ge"), ranked(LIST, "ge"));
  here.hear({ at: 4, ciks: [] });
  here.hear(null);
  assert.deepEqual(here.known(), { at: 5, ciks: ["1"] });
  here.hear({ at: 6, ciks: ["2"] });
  assert.deepEqual(here.known()!.ciks, ["2"]);
  assert.deepEqual(asked.sort(), ["/search", "/search/list"]);
  time = 60_000;
  here.ready();
  assert.equal(asked.length, 3);
});

const later = () => new Promise((done) => setImmediate(done));
/** A browser that has no list until the test gives it one. */
function without() {
  let list: typeof LIST | null = null;
  let came = () => {};
  const loaded = new Promise<void>((done) => (came = done));
  return { find: (q: string) => list && ranked(list, q), load: () => loaded, hear: () => {}, give: () => ((list = LIST), came()) };
}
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
  const ask = asker(() => undefined, without(), get);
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
  const ask = asker((a) => told.push(a), without(), get);
  ask("a", true);
  ask("ap", true);
  assert.ok(calls[0].signal.aborted && !calls[1].signal.aborted);
  calls[1].reply([apple]);
  await later();
  calls[0].reply([{ ...apple, ticker: "A" }]);
  await later();
  assert.deepEqual(told, [{ text: "ap", companies: [apple] }]);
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
  const ask = asker((a) => told.push(a), without(), get);
  for (const end of [(c: (typeof calls)[0]) => c.reply([]), (c: (typeof calls)[0]) => c.fail(), (c: (typeof calls)[0]) => c.reply([], 401), (c: (typeof calls)[0]) => c.reply("<html>")]) {
    ask("zz", true);
    end(calls.at(-1)!);
    await later();
  }
  assert.deepEqual(told.map((a) => a.companies), [[], null, null, null]);
});

test("with the list every key is answered at once and nobody is asked; before it is there the first answer counts", async () => {
  const { calls, get } = server();
  const told: Answer[] = [];
  const here = without();
  const ask = asker((a) => told.push(a), here, get);
  ask("ge", true);
  here.give();
  await later();
  assert.deepEqual(told, [{ text: "ge", companies: ranked(LIST, "ge") }]);
  assert.ok(calls[0].signal.aborted);
  calls[0].reply([apple]);
  await later();
  ask("gev");
  ask("gevx");
  assert.deepEqual(told.slice(1).map((a) => a.companies?.length), [1, 0]);
  await later();
  assert.deepEqual([told.length, calls.length], [3, 1]);
});

test("the list after an answer of the server changes nothing, and after a failed one it answers", async () => {
  for (const [end, answers] of [[(c: ReturnType<typeof server>["calls"][0]) => c.reply([apple]), [1]], [(c: ReturnType<typeof server>["calls"][0]) => c.fail(), [undefined, 4]]] as const) {
    const { calls, get } = server();
    const told: Answer[] = [];
    const here = without();
    asker((a) => told.push(a), here, get)("ge", true);
    end(calls[0]);
    await later();
    here.give();
    await later();
    assert.deepEqual(told.map((a) => a.companies?.length), answers);
  }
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
