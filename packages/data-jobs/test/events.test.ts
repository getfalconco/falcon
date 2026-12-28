import assert from "node:assert/strict";
import { test } from "node:test";
import { nyInstant } from "../src/calendar.ts";
import { companyRows, saveCompanies } from "../src/companies.ts";
import { eventsJob, rulesVersion, saveEvents, type EventsDeps } from "../src/events.ts";
import { runEvents } from "../src/jobs.ts";
import { database, deps, fakeDatabento } from "./helpers.ts";

const NOW = nyInstant("2026-12-22", 10 * 60);
const CIKS = { "1": ["Alpha Inc", ["AAA", "AAA.B"]], "2": ["Beta Inc", ["BBB"]] } as never;
const acc = (n: number) => `0000000001-26-${String(n).padStart(6, "0")}`;

/** SEC with filings 1..n. Odd ones are events, even ones are dropped by the rules. */
function sec(n: number) {
  const s = {
    n,
    completed: [] as string[],
    judged: [] as string[],
    failOn: null as number | null,
    limitAfter: Infinity,
    filings: (async (o: any) => {
      const pending = new Map((o.pending ?? []).map((p: any) => [p.accession, { ...p }]));
      const row = (i: number) => ({ id: i, accession: acc(i), cik: "1", company: "Alpha Inc", symbols: ["AAA"], form: "8-K", items: ["8.01"], headline: "h", summary: "", documents: [], url: `https://www.sec.gov/Archives/edgar/data/1/x/${acc(i)}-index.htm`, publishedAt: new Date(NOW - 60_000 * (100 - i)).toISOString() });
      if (o.limit === 0) for (let i = 1; i <= s.n; i++) if (!pending.has(acc(i))) pending.set(acc(i), { ...row(i), tries: 0 });
      const filings: any[] = [];
      let stoppedBy = "done";
      if (o.limit !== 0)
        for (const [a, p] of [...pending] as Array<[string, any]>) {
          if (s.completed.length >= s.limitAfter) {
            stoppedBy = "limit";
            break;
          }
          const { tries: _t, cik: _c, seenAt: _s, ...f } = p;
          filings.push(f);
          s.completed.push(a);
          pending.delete(a);
        }
      return { filings, pending: [...pending.values()], next: { feed: 4, indexDays: ["2026-12-21"] }, ciks: CIKS, counts: { feeds: 8, indexDays: 0 }, stoppedBy };
    }) as unknown as NonNullable<EventsDeps["filings"]>,
    events: (async (o: any) => {
      const events: any[] = [], dropped: any[] = [];
      for (const f of o.filings) {
        const i = Number(f.accession.slice(-6));
        if (s.failOn === i) throw new Error("SEC answered HTTP 503");
        s.judged.push(f.accession);
        if (i % 2 === 0) dropped.push({ accession: f.accession });
        else
          events.push({ accession: f.accession, ticker: "AAA", symbols: ["AAA"], company: f.company, form: f.form, amendment: false, items: f.items, type: "contract ended", strength: "strong", rule: "item 1.02", reason: "r", evidence: "e", also: [], url: f.url, documentUrl: null, ex991: null, ex992: null, happened: { date: "2026-12-21", basis: "not found in the filing" }, acceptedAt: f.publishedAt, seenAt: f.seenAt, seenBasis: "given with the filing", size: { group: "small", marketCapUsdBn: 1, asOf: "2026-12-06" }, price: null, priceSource: "Yahoo", news: { status: "not checked" }, judgedAsOf: new Date(NOW).toISOString(), fresh: false });
      }
      return { events, dropped, counts: {} };
    }) as unknown as NonNullable<EventsDeps["events"]>,
  };
  return s;
}

test("events: saved once with their three times, and nothing is read twice", async () => {
  const { db, owner } = await database();
  const s = sec(90);
  const d = { filings: s.filings, events: s.events, nowMs: NOW, log: () => undefined };
  assert.equal(await eventsJob(db, d), true);
  assert.equal(await eventsJob(db, d), true);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 45);
  assert.equal(s.completed.length, 90, "the second run asked SEC for no filing, kept or dropped");
  const e = (await owner("select cik::int, happened_on::text as h, accepted_at, seen_at from falcon.events where accession = $1", [acc(1)]))[0];
  assert.equal(e.cik, 1);
  assert.equal(e.h, "2026-12-21");
  assert.equal(new Date(e.seen_at).getTime(), NOW);
  assert.ok(new Date(e.accepted_at).getTime() < NOW);
  s.n = 92;
  await eventsJob(db, d);
  assert.equal(s.completed.length, 92);
  assert.equal((await owner("select count(*)::int as n from falcon.runs where state is not null"))[0].n, 1, "only the newest run keeps the state");
});

test("events: after a failure the next run goes on where the last saved batch ended", async () => {
  const { db, owner } = await database();
  const s = sec(90);
  const d = { filings: s.filings, events: s.events, nowMs: NOW, log: () => undefined };
  // Newest first, 40 at a time: 90..51, 50..11, 10..1.
  s.failOn = 20;
  assert.equal(await eventsJob(db, d), false);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 20);
  s.failOn = null;
  assert.equal(await eventsJob(db, { ...d, nowMs: NOW + 900_000 }), true);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 45);
  assert.equal(new Date((await owner("select seen_at from falcon.events where accession = $1", [acc(1)]))[0].seen_at).getTime(), NOW, "first seen by the run that failed");
  assert.equal(new Set(s.judged).size, 90);
});

test("events: at SEC's rate limit it stops, keeps what it has and finishes next time", async () => {
  const { db, owner } = await database();
  const s = sec(90);
  s.limitAfter = 50;
  const d = { filings: s.filings, events: s.events, nowMs: NOW, log: () => undefined };
  assert.equal(await eventsJob(db, d), false);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 25);
  s.limitAfter = Infinity;
  assert.equal(await eventsJob(db, d), true);
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 45);
  assert.equal(s.completed.length, 90);
});

test("events: nothing runs while SEC is closed", async () => {
  const { db, owner } = await database();
  const s = sec(4);
  const d = deps(db, fakeDatabento(), { events: { filings: s.filings, events: s.events } });
  await runEvents({ ...d, nowMs: nyInstant("2026-12-25", 600) });
  await runEvents({ ...d, nowMs: nyInstant("2026-12-22", 23 * 60) });
  assert.equal((await owner("select count(*)::int as n from falcon.runs"))[0].n, 0);
  await runEvents({ ...d, nowMs: NOW });
  assert.equal((await owner("select count(*)::int as n from falcon.events"))[0].n, 2);
});

test("companies: a new ticker closes the old one, a swap works, a short list is refused", async () => {
  const { db, owner } = await database();
  const known = { generatedAt: "2026-12-06", companies: { AAA: [7372, "Information Technology", 12, "large"] } } as never;
  const list = (ciks: Record<string, unknown>) => companyRows(ciks as never, known);
  const first = await saveCompanies(db, list(CIKS), "2026-12-01");
  assert.equal(first.changed, 3, "two companies and SPY");
  assert.equal((await saveCompanies(db, list(CIKS), "2026-12-02")).changed, 0);
  await saveCompanies(db, list({ "1": ["Alpha Inc", ["BBB"]], "2": ["Beta Inc", ["AAA"]] }), "2026-12-10");
  const rows = await owner("select cik::int, ticker, ticker_history as h, sector from falcon.companies where cik < 3 order by cik");
  assert.deepEqual(rows.map((r) => r.ticker), ["BBB", "AAA"]);
  assert.deepEqual(rows[0].h, [{ ticker: "AAA", from: null, to: "2026-12-10" }, { ticker: "BBB", from: "2026-12-10", to: null }]);
  // Gone from SEC's list for a day and back under the same ticker: its history goes on.
  await saveCompanies(db, list({ "1": ["Alpha Inc", ["BBB"]], "3": ["Gamma Inc", ["CCC"]] }), "2026-12-11");
  await saveCompanies(db, list({ "1": ["Alpha Inc", ["BBB"]], "2": ["Beta Inc", ["AAA"]], "3": ["Gamma Inc", ["CCC"]] }), "2026-12-12");
  assert.deepEqual((await owner("select ticker, ticker_history->-1 as h from falcon.companies where cik = 2"))[0], { ticker: "AAA", h: { ticker: "AAA", from: "2026-12-10", to: null } });
  await assert.rejects(saveCompanies(db, list({ "1": ["Alpha Inc", ["BBB"]] }), "2026-12-13"), /not used/);
});

test("events: a row says which rules judged it, and an old filing never looks as if it was seen in time or fresh", async () => {
  const { db, owner } = await database();
  const s = sec(3);
  const { filings } = await s.filings({} as never);
  const pending = (await s.filings({ limit: 0 } as never)).pending;
  assert.equal(filings.length, 0);
  const { events } = await s.events({ filings: pending } as never);
  const fresh = events.map((e) => ({ ...e, fresh: true, seenAt: new Date(NOW).toISOString() }));
  assert.equal(await saveEvents(db.query, fresh.slice(0, 1)), 1);
  assert.equal(await saveEvents(db.query, fresh, "backfill"), 1, "the one stored live stays as it is");
  const rows = await owner("select origin, seen_at is null as unseen, fresh, rules from falcon.events order by accession");
  assert.deepEqual(rows, [{ origin: "live", unseen: false, fresh: true, rules: rulesVersion() }, { origin: "backfill", unseen: true, fresh: null, rules: rulesVersion() }]);
  assert.match(rulesVersion(), /^[0-9a-f]{12}$/);
  await assert.rejects(owner("update falcon.events set fresh = true where origin = 'backfill'"), /check/);
  await assert.rejects(db.query("update falcon.events set type = 'x'"), /permission denied/);
  await assert.rejects(db.query("delete from falcon.events"), /permission denied/);
});
