// Run: pnpm --filter web test
// The list "Why did it not buy?": what it sends, that nothing worked out from prices is in it for whoever may not see that, and its words.
import assert from "node:assert/strict";
import Module from "node:module";
import { test } from "node:test";
import { TERMS_VERSION } from "../../../lib/terms";
import { packOf, sampleData } from "../workflows/fixtures/invented";
import { DAYS, at, flow, small } from "../workflows/fixtures/small";
import { EXAMPLES } from "../workflows/examples";
import { against } from "../workflows/compare";
import { aheadOf, stopsOf } from "../workflows/evidence";
import type { Body, Flow, TradeBox } from "../workflows/model";
import { nextOpen, type Pack } from "../workflows/pack";
import type { RealPack } from "../workflows/pack-files";
import { reasonOf } from "../workflows/reasons";
import { LISTED } from "../workflows/stops";
import { countOne, gather, pageOf } from "./count";
import { comparedOf, saidOf, sumOf, type Comparison, type Skips } from "./words";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
delete process.env.ADMIN_USER_IDS;
delete process.env.FALCON_PRICE_VIEWS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";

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
const { _resolveFilename: resolve } = Module as unknown as { _resolveFilename: (...all: unknown[]) => string };
Object.assign(Module, { _resolveFilename: (name: string, ...rest: unknown[]) => (name === "server-only" ? "server-only" : resolve(name, ...rest)) });
replace("server-only", {});
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

/** The third day of the small data, as the sentences say it. */
const said3 = new Date(`${DAYS[2]}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const E: Body = { kind: "event", event: "impairment" };
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 3, lossLimit: null };
const FELL: Flow = flow({ e: E, c: { kind: "condition", join: "and", rules: [{ rule: "move", way: "fell", percent: 10, days: 1 }] }, a: BUY }, "ec", "ca");
/** AAA rises 3.7% on the day before its event, BBB falls 20%. */
const base = small([["AAA", at(2, 8)], ["BBB", at(2, 9)]], { prices: { AAA: DAYS.map((_, d): [number, number] => (d < 2 ? [100, 100] : [103.7, 103.7])), BBB: DAYS.map((_, d): [number, number] => (d < 2 ? [50, 50] : [40, 40])) } });
let market: Pack = { ...base, offer: { ...base.offer!, boxes: { ...base.offer!.boxes, "rule:move": "real", "event:jump": "real" } } };
const real = () => ({ ...market, built: "test", placeOf: () => -1, cikOf: () => "1" }) as unknown as RealPack;
const files = require("../workflows/pack-files") as typeof import("../workflows/pack-files");
replace(require.resolve("../workflows/pack-files"), { ...files, packNow: async () => real() });

const TIMES: { flow: Flow; [more: string]: unknown }[] = [{ user_id: ME, workflow_id: "33333333-3333-4333-8333-333333333333", name: "After a fall", version: 1, flow: FELL, since: new Date(at(1, 1)).toISOString(), until: null }];
globalThis.fetch = (async (input: string) => {
  const { pathname } = new URL(String(input));
  if (pathname.endsWith("/user")) return Response.json(person());
  if (pathname.endsWith("/account_terms")) return Response.json([{ version: TERMS_VERSION, accepted_at: "2026-06-01T00:00:00Z" }]);
  return Response.json(pathname.endsWith("/demo_workflow_times") ? TIMES : pathname.endsWith("/demo_workflows") ? [{ id: TIMES[0].workflow_id }] : []);
}) as typeof fetch;

const { GET } = require("./route") as typeof import("./route");
const { POST } = require("../workflows/skipped/route") as typeof import("../workflows/skipped/route");
const said = async (r: Response) => [r.status, r.status < 300 ? await r.json() : null] as const;
const all = async (query = "") => said(await GET(new Request(`https://${HOST}/skipped${query}`)));
const one = async (more: object = {}) =>
  said(await POST(new Request(`https://${HOST}/workflows/skipped`, { method: "POST", headers: { host: HOST, origin: `https://${HOST}`, "content-type": "application/json" }, body: JSON.stringify({ flow: FELL, ...more }) })));

test("the owner sees the number of a price condition and may compare; a tester sees the same counts, without either", async () => {
  for (const ask of [() => all(), () => one()]) {
    account = "owner@example.com";
    const [, mine] = (await ask()) as [number, Skips];
    assert.deepEqual([mine.signals, mine.trades, mine.reasons.map((r) => [r.name, r.at, r.count]), mine.compare], [2, 1, [["Price move before the event", true, 1]], true]);
    assert.equal(mine.rows[0].text, "Its price rose 3.7% in 1 trading day, and had to fall at least 10%");
    account = "tester@example.com";
    const [, theirs] = (await ask()) as [number, Skips];
    assert.deepEqual([theirs.signals, theirs.trades, theirs.reasons], [mine.signals, mine.trades, mine.reasons]);
    assert.equal(theirs.rows[0].text, "Its price had to fall at least 10% in 1 trading day");
    assert.ok(!("compare" in theirs));
    assert.doesNotMatch(JSON.stringify(theirs), /3\.7|rose/);
  }
});

test("an event that is itself a move or a volume: a tester gets the kind and the day, without what was measured", async () => {
  const never: Body = { kind: "condition", join: "and", rules: [{ rule: "move", way: "rose", percent: 90, days: 1 }] };
  const moved = flow({ e: { kind: "event", event: "jump", percent: 10, way: "fell" }, c: never, a: BUY }, "ec", "ca");
  TIMES[0].flow = moved;
  for (const ask of [() => all(), () => one({ flow: moved })]) {
    account = "owner@example.com";
    const [, mine] = (await ask()) as [number, Skips];
    assert.deepEqual(mine.rows.map((r) => [r.ticker, r.event]), [["BBB", `Price fell 20% on ${said3}`]]);
    account = "tester@example.com";
    const [, theirs] = (await ask()) as [number, Skips];
    assert.deepEqual(theirs.rows.map((r) => [r.ticker, r.event]), [["BBB", `Large price move on ${said3}`]]);
    assert.doesNotMatch(JSON.stringify(theirs), /fell|20%|0\.2/);
  }
  TIMES[0].flow = FELL;
  account = "owner@example.com";
  const busy = { type: "volume", company: 1, at: at(2, 16), day: 3, n: 2, value: 5.2, lot: 0 } as const;
  assert.deepEqual([reasonOf(market, busy).text, reasonOf(market, busy, false).text], [`5.2 times the usual volume on ${said3}`, `Unusual volume on ${said3}`]);
});

test("the comparison is there only for whoever may see what comes from prices", async () => {
  account = "tester@example.com";
  assert.deepEqual([(await all("?compare=1"))[0], (await one({ compare: true }))[0]], [404, 404]);
  process.env.FALCON_PRICE_VIEWS = "testers";
  assert.deepEqual([(await all("?compare=1"))[0], (await one({ compare: true }))[0]], [200, 200]);
  delete process.env.FALCON_PRICE_VIEWS;
  account = "owner@example.com";
  const [, answer] = (await one({ compare: true })) as unknown as [number, Comparison];
  // Fewer than 30: only how many there were.
  assert.deepEqual(Object.values(answer), [{ cases: 1, trades: 1 }]);
});

test("a question that makes no sense, and nobody signed in", async () => {
  for (const query of ["?skip=-1", "?skip=x", "?skip=1.5", `?reason=${"x".repeat(501)}`]) assert.equal((await all(query))[0], 400, query);
  for (const more of [{ skip: "1" }, { reason: 1 }, { compare: "1" }, { flow: null }]) assert.equal((await one(more))[0], 400, JSON.stringify(more));
  assert.deepEqual((await all("?reason=nothing"))[1]!.rows, []);
  account = "";
  assert.deepEqual([(await all())[0], (await one())[0]], [401, 401]);
  account = "owner@example.com";
});

function done<T>(work: Generator<void, T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

test("page by page: every skipped signal once, the newest first, alone and by reason", async () => {
  const pack = packOf(sampleData());
  for (const { flow, name } of EXAMPLES) {
    const counted = await countOne("me", { flow }, { ...pack, built: name } as unknown as RealPack);
    const first = pageOf(counted, pack, {}, true);
    assert.equal(first.reasons.reduce((n, r) => n + r.count, 0), first.signals - first.trades, name);
    for (const reason of [undefined, ...first.reasons.map((r) => r.key)]) {
      const rows = [];
      for (let page = pageOf(counted, pack, { reason }, true); page.rows.length > 0; page = pageOf(counted, pack, { reason, skip: rows.length }, true)) rows.push(...page.rows);
      const count = reason === undefined ? first.signals - first.trades : first.reasons.find((r) => r.key === reason)!.count;
      assert.equal(rows.length, Math.min(count, LISTED), name);
      assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
      assert.deepEqual(rows.map((r) => r.day), rows.map((r) => r.day).sort().reverse());
      assert.ok(rows.every((r) => r.text && r.event && !/undefined|NaN/.test(JSON.stringify(r))));
    }
  }
});

test("two boxes that ask the same are two reasons, and a workflow of two versions is one", () => {
  const debt = (times: number): Body => ({ kind: "condition", join: "and", rules: [{ rule: "move", way: "fell", percent: times, days: 1 }] });
  const twice = flow({ e: E, c: debt(1), d: debt(30), a: BUY }, "ec", "cd", "da");
  const stops = done(stopsOf(twice, market));
  assert.deepEqual(gather([{ stops, flow: twice, workflow: "w", name: "W" }], 5).reasons.map((r) => r.name), ["Price move before the event, Condition 1", "Price move before the event, Condition 2"]);
  const single = done(stopsOf(FELL, market));
  const versions = gather([1, 2].map(() => ({ stops: single, flow: FELL, workflow: "w", name: "W" })), 5);
  assert.deepEqual(versions.reasons.map((r) => [r.name, r.count]), [["Price move before the event", 2]]);
  const others = gather(["v", "w"].map((w) => ({ stops: single, flow: FELL, workflow: w, name: w.toUpperCase() })), 5);
  assert.deepEqual(others.reasons.map((r) => [r.name, r.by]), [["Price move before the event", "V"], ["Price move before the event", "W"]]);
});

test("better or worse: the same days and costs for both, by the week, and nothing clear when the two are the same", () => {
  const pack = packOf(sampleData());
  const cases = pack.recorded.flatMap((e) => (e.type === "impairment" ? [{ company: e.company, box: { ...BUY, days: 10 }, day: nextOpen(pack, e.at) }] : []));
  const [same, few] = done(against([{ stopped: cases, trades: cases }, { stopped: cases.slice(0, 5), trades: cases }], pack, pack.days.length));
  assert.ok(same.cases >= 30);
  assert.deepEqual([same.ahead, "ahead" in few], [null, false]);
  assert.ok(few.cases <= 5);
  // A loss limit changes nothing: both are held to the end.
  const tight = cases.map((c) => ({ ...c, box: { ...c.box, lossLimit: 1 } }));
  assert.deepEqual(done(against([{ stopped: tight, trades: cases }], pack, pack.days.length)), [same]);
  // Many trades of few weeks say nothing; the same over many weeks do.
  const made = (weeks: number, difference: number, turn = 1) => Array.from({ length: 60 }, (_, i) => ({ week: i % weeks, difference: difference + ((i * turn) % 7) / 100, costs: 0.01, held: 5 }));
  assert.equal(aheadOf(made(5, 0.2), made(5, 0)), null);
  assert.ok(Math.abs(aheadOf(made(20, 0.2), made(20, 0))! - 0.2) < 1e-9);
  assert.ok(aheadOf(made(20, -0.2), made(20, 0))! < 0);
  assert.equal(aheadOf(made(20, 0.001, 3), made(20, 0)), null);
});

test("the words", () => {
  const skips = { signals: 38, trades: 6, again: 0, waiting: 0, reasons: [{ key: "a", name: "Debt and cash", at: true, count: 21 }], total: 32, rows: [] } satisfies Skips;
  assert.equal(`${sumOf(skips)} ${saidOf(skips)}`, "38 signals, 6 trades. 21 stopped at Debt and cash.");
  assert.equal(saidOf({ ...skips, waiting: 1, again: 2, reasons: [{ key: "b", name: "No free place", at: false, count: 1200 }] }), "1,200 stopped: no free place. Some signals led to more than one trade, 2 more in all. 1 more waits for an open to come.");
  assert.equal(`${sumOf({ signals: 0, trades: 0 })} ${saidOf({ ...skips, signals: 0, trades: 0, reasons: [] })}`, "0 signals, 0 trades. ");
  assert.deepEqual(
    [{ cases: 0, trades: 50 }, { cases: 12, trades: 50 }, { cases: 40, trades: 8 }, { cases: 40, trades: 50, ahead: null }, { cases: 40, trades: 50, ahead: 0.014 }, { cases: 1, trades: 1 }, { cases: 400, trades: 50, ahead: -0.02 }].map(comparedOf),
    ["No case to follow", "12 cases, too few", "40 cases, but only 8 trades", "40 cases, no clear difference", "40 cases, 1.4 points better", "1 case, too few", "400 cases, 2.0 points worse"],
  );
});
