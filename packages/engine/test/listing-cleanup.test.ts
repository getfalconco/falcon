/**
 * scripts/listing-cleanup.ts: the spot checks (pure parts and the runner on
 * fake sources) and the --apply transaction on a fake in-memory Postgres
 * (copy to prices_daily_quarantine, spot checks, counts, delete, rollback on
 * any failure).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ENGINE_ROOT } from "../src/http.ts";
import {
  CUT,
  QUARANTINE_REASON,
  SQL,
  applyCleanup,
  firstSessionOnOrAfter,
  htmlText,
  judgeDates,
  pickSpotChecks,
  runSpotChecks,
  tradingDatesInText,
  type AdjustEntry,
  type CutEntry,
  type Db,
  type SpotCheck,
} from "../scripts/listing-cleanup.ts";

const REPO = path.resolve(ENGINE_ROOT, "..", "..");
const cutEntry = (ticker: string, listedFrom: string, cik = 1): CutEntry => ({ ticker, listedFrom, action: "cut", cik, verify: { source: "finnhub-ipo" }, evidence: `${ticker} evidence for the test` });

describe("cleanup spot checks", () => {
  it("first session on or after a date skips weekends and NYSE holidays", () => {
    assert.equal(firstSessionOnOrAfter("2025-05-09"), "2025-05-09");
    assert.equal(firstSessionOnOrAfter("2026-01-17"), "2026-01-20"); // Saturday, then MLK Day
    assert.equal(firstSessionOnOrAfter("2025-12-25"), "2025-12-26");
  });

  it("checks every cut ticker when there are 5 or fewer, else 5 distinct ones", () => {
    const three = ["A", "B", "C"];
    assert.deepEqual(pickSpotChecks(three, 5, () => 0.99), three);
    const many = Array.from({ length: 12 }, (_, i) => `T${i}`);
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const got = pickSpotChecks(many, 5, rand);
    assert.equal(got.length, 5);
    assert.equal(new Set(got).size, 5);
    assert.ok(got.every((t) => many.includes(t)));
    assert.equal(pickSpotChecks(CUT).length, Math.min(5, CUT.length));
  });

  it("reads the first trading day under a ticker from a filing's sentence", () => {
    const html =
      "<p>Toronto, May 6, 2025. Results of the meeting.</p><p>The ticker symbol is changing from &#147;GOLD&#148; to &#147;B&#148;, effective at the start of trading on May&nbsp;9, 2025. The new CUSIP applies from May 12, 2025.</p>";
    assert.deepEqual(tradingDatesInText(htmlText(html), "B"), ["2025-05-09"]);
    assert.deepEqual(tradingDatesInText("Its common shares began trading today, February 19, 2026, on the NYSE under the symbol “ ARIS ”.", "ARIS"), ["2026-02-19"]);
    assert.deepEqual(tradingDatesInText("Shares will trade as NYSE: CALY from Jan. 16, 2026.", "CALY"), ["2026-01-16"]);
    // A quoted ticker without a trading verb, or another ticker, gives nothing.
    assert.deepEqual(tradingDatesInText("Class “B” shares were issued on March 3, 2025.", "B"), []);
    assert.deepEqual(tradingDatesInText("Trading under “CALY” starts January 16, 2026.", "CAL"), []);
  });

  it("a mismatch, a second date or no date fails the check", () => {
    assert.deepEqual(judgeDates("2026-01-16", ["2026-01-16"]), { sessions: ["2026-01-16"], ok: true });
    assert.equal(judgeDates("2026-01-20", ["2026-01-17"]).ok, true); // a Saturday maps to the next session
    assert.equal(judgeDates("2026-01-16", ["2026-01-15"]).ok, false);
    assert.equal(judgeDates("2026-02-19", ["2026-02-05", "2026-02-19"]).ok, false);
    assert.equal(judgeDates("2026-02-19", []).ok, false);
  });

  it("runs each entry's source and checks the SEC still maps the ticker to its CIK", async () => {
    const entries: CutEntry[] = [
      cutEntry("NEW", "2026-06-12", 10),
      { ...cutEntry("REN", "2026-01-16", 20), verify: { source: "sec-filing", doc: "0001/a.htm", label: "8-K" } },
      cutEntry("OFF", "2025-07-31", 30),
      cutEntry("CIK", "2025-07-31", 40),
      { ...cutEntry("GONE", "2026-01-16", 50), verify: { source: "sec-filing", doc: "0002/b.htm", label: "6-K" } },
      cutEntry("ERR", "2025-07-31", 60),
    ];
    const ciks: Record<string, number> = { NEW: 10, REN: 20, OFF: 30, CIK: 41, GONE: 50, ERR: 60 };
    const ipos: Record<string, string> = { NEW: "2026-06-12", OFF: "2025-07-30" };
    const checks = await runSpotChecks(entries, {
      secCik: async (t) => ciks[t] ?? null,
      finnhubIpo: async (t) => {
        if (t === "ERR") throw new Error("socket hang up");
        return ipos[t] ?? null;
      },
      secDoc: async (cik, doc) => (doc === "0001/a.htm" && cik === 20 ? "Shares will begin trading under “REN” on or about January 16, 2026." : null),
    });
    assert.deepEqual(
      checks.map((c) => [c.ticker, c.ok]),
      [["NEW", true], ["REN", true], ["OFF", false], ["CIK", false], ["GONE", false], ["ERR", false]],
    );
    assert.match(checks[3]!.note, /CIK 41/);
    assert.match(checks[5]!.note, /socket hang up/);
  });

  it("the real list's SEC sources are filing paths the checker can fetch", () => {
    for (const e of CUT) if (e.verify.source === "sec-filing") assert.match(e.verify.doc, /^\d{18}\/[\w.-]+\.htm$/);
  });
});

/* ------------------------------------------------------------------ a fake Postgres */

type PRow = { ticker: string; date: string; open: number; high: number; low: number; close: number; volume: number; source: string; created_at: string; updated_at: string };
type QRow = PRow & { quarantined_at: string; reason: string; listing_start: string };
type SplitRow = { ticker: string; date: string; ratio: number; source: string; detail?: string };
type ListingRow = { ticker: string; listed_from: string; status: string; source: string; detail: string };
type State = { prices: PRow[]; quarantine: QRow[]; splits: SplitRow[]; listings: Map<string, ListingRow> };

/** Enough of Postgres for applyCleanup: prices_daily, prices_daily_quarantine, prices_splits and prices_listings, with begin/commit/rollback (now() fixed per transaction). */
function cleanupDb(prices: PRow[], opts: { splits?: SplitRow[]; listings?: Array<{ ticker: string; status: string }>; shortDelete?: boolean } = {}) {
  let state: State = {
    prices: [...prices],
    quarantine: [],
    splits: [...(opts.splits ?? [])],
    listings: new Map((opts.listings ?? []).map((l) => [l.ticker, { ...l, listed_from: "2000-01-01", source: "detected", detail: "" }])),
  };
  let saved: State | null = null;
  let now = "";
  let clock = 0;
  const copy = (s: State): State => ({ prices: s.prices.map((r) => ({ ...r })), quarantine: s.quarantine.map((r) => ({ ...r })), splits: s.splits.map((r) => ({ ...r })), listings: new Map([...s.listings].map(([k, v]) => [k, { ...v }])) });
  const cutOf = (p: unknown[]) => new Map((p[0] as string[]).map((t, i) => [t, (p[1] as string[])[i]!]));
  const before = (m: Map<string, string>) => (r: { ticker: string; date: string }) => m.has(r.ticker) && r.date < m.get(r.ticker)!;
  const log: string[] = [];
  const db: Db & { state: () => State; log: string[] } = {
    state: () => state,
    log,
    async query(sql, p = []) {
      log.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
      switch (sql) {
        case "begin":
          saved = copy(state);
          now = `t${++clock}`;
          return { rows: [] };
        case "commit":
          saved = null;
          return { rows: [] };
        case "rollback":
          if (saved) state = saved;
          saved = null;
          return { rows: [] };
        case SQL.cutListingOf:
          return { rows: [...state.listings.values()].filter((l) => l.status === "cut" && (p[0] as string[]).includes(l.ticker)) };
        case SQL.upsertListing:
          state.listings.set(String(p[0]), { ticker: String(p[0]), listed_from: String(p[1]), status: "cut", source: "manual", detail: String(p[2]) });
          return { rows: [], rowCount: 1 };
        case SQL.quarantine: {
          const m = cutOf(p);
          const rows = state.prices.filter(before(m)).map((r) => ({ ...r, quarantined_at: now, reason: String(p[2]), listing_start: m.get(r.ticker)! }));
          state.quarantine.push(...rows);
          return { rows: [], rowCount: rows.length };
        }
        case SQL.countQuarantinedNow:
          return { rows: [{ n: state.quarantine.filter((r) => r.quarantined_at === now).length }] };
        case SQL.countToDelete:
          return { rows: [{ n: state.prices.filter(before(cutOf(p))).length }] };
        case SQL.deletePrices: {
          const hit = before(cutOf(p));
          const n = state.prices.filter(hit).length;
          state.prices = state.prices.filter((r) => !hit(r));
          // A writer racing the delete: one row fewer than counted.
          return { rows: [], rowCount: opts.shortDelete ? n - 1 : n };
        }
        case SQL.deleteSplits: {
          const hit = before(cutOf(p));
          const n = state.splits.filter(hit).length;
          state.splits = state.splits.filter((r) => !hit(r));
          return { rows: [], rowCount: n };
        }
        case SQL.upsertSplit:
          state.splits = state.splits.filter((r) => !(r.ticker === p[0] && r.date === p[1]));
          state.splits.push({ ticker: String(p[0]), date: String(p[1]), ratio: Number(p[2]), source: "manual", detail: String(p[3]) });
          return { rows: [], rowCount: 1 };
        default:
          throw new Error(`unexpected sql: ${sql.slice(0, 80)}`);
      }
    },
  };
  return db;
}

describe("cleanup quarantine transaction", () => {
  const px = (ticker: string, date: string, close: number): PRow => ({ ticker, date, open: close, high: close, low: close, close, volume: 100, source: "EQUS.SUMMARY", created_at: "c", updated_at: "u" });
  const prices = () => [
    px("NEW", "2026-04-02", 21.9),
    px("NEW", "2026-04-06", 21.98),
    px("NEW", "2026-06-12", 160.95),
    px("REN", "2024-10-09", 50.4),
    px("REN", "2026-01-16", 14.8),
    px("KEEP", "2025-05-27", 0.5),
    px("KEEP", "2026-06-01", 8.88),
  ];
  const cut = [cutEntry("NEW", "2026-06-12"), cutEntry("REN", "2026-01-16")];
  const adjust: AdjustEntry[] = [{ ticker: "KEEP", listedFrom: "2026-06-01", action: "adjust", cik: 3, ratio: 1e-5, evidence: "same issuer, ADS ratio change" }];
  const pass = async (): Promise<SpotCheck[]> => cut.map((e) => ({ ticker: e.ticker, listedFrom: e.listedFrom, source: "fake", dates: [e.listedFrom], sessions: [e.listedFrom], ok: true, note: "" }));

  it("copies, spot-checks, counts, then deletes, in one transaction", async () => {
    const db = cleanupDb(prices(), { splits: [{ ticker: "NEW", date: "2025-03-03", ratio: 2, source: "detected" }] });
    const seen: string[] = [];
    const r = await applyCleanup(db, {
      cut,
      adjust,
      backedUp: 3,
      spotCheck: async () => {
        // The copy is in place and nothing is deleted yet when the spot checks run.
        seen.push(`${db.state().quarantine.length} quarantined, ${db.state().prices.length} prices`);
        return pass();
      },
    });
    assert.deepEqual(seen, ["3 quarantined, 7 prices"]);
    assert.deepEqual({ ...r, checks: r.checks.length }, { listings: 2, quarantined: 3, deleted: 3, splitsDeleted: 1, adjusted: 1, checks: 2 });
    const s = db.state();
    assert.deepEqual(s.prices.map((x) => `${x.ticker} ${x.date}`), ["NEW 2026-06-12", "REN 2026-01-16", "KEEP 2025-05-27", "KEEP 2026-06-01"]);
    assert.deepEqual(s.quarantine.map((q) => `${q.ticker} ${q.date} ${q.listing_start} ${q.close}`), ["NEW 2026-04-02 2026-06-12 21.9", "NEW 2026-04-06 2026-06-12 21.98", "REN 2024-10-09 2026-01-16 50.4"]);
    assert.ok(s.quarantine.every((q) => q.reason === QUARANTINE_REASON && q.created_at === "c" && q.updated_at === "u"));
    assert.deepEqual([...s.listings.values()].map((l) => `${l.ticker} ${l.listed_from} ${l.status} ${l.source}`), ["NEW 2026-06-12 cut manual", "REN 2026-01-16 cut manual"]);
    assert.deepEqual(s.splits, [{ ticker: "KEEP", date: "2026-06-01", ratio: 1e-5, source: "manual", detail: "same issuer, ADS ratio change" }]);
    assert.equal(db.log[0], "begin");
    assert.equal(db.log.at(-1), "commit");
    assert.ok(db.log.indexOf("insert into public.prices_daily_quarantine") < db.log.indexOf("delete from public.prices_daily"));
    assert.equal(db.log.filter((l) => l === "begin").length, 1);
  });

  it("a failed spot check rolls back the copy and deletes nothing", async () => {
    const db = cleanupDb(prices());
    await assert.rejects(
      applyCleanup(db, { cut, adjust, backedUp: 3, spotCheck: async () => (await pass()).map((c, i) => (i === 1 ? { ...c, ok: false, note: "first session 2026-01-20" } : c)) }),
      /spot check failed for REN \(first session 2026-01-20\)/,
    );
    const s = db.state();
    assert.equal(s.prices.length, 7);
    assert.equal(s.quarantine.length, 0);
    assert.equal(s.listings.size, 0);
    assert.equal(db.log.at(-1), "rollback");
    assert.ok(!db.log.includes("delete from public.prices_daily"));
  });

  it("no spot check at all also rolls back", async () => {
    const db = cleanupDb(prices());
    await assert.rejects(applyCleanup(db, { cut, adjust, backedUp: 3, spotCheck: async () => [] }), /no spot check ran/);
    assert.equal(db.state().quarantine.length, 0);
  });

  it("aborts when the quarantine, the rows to delete and the CSV backup disagree", async () => {
    const db = cleanupDb(prices());
    await assert.rejects(applyCleanup(db, { cut, adjust, backedUp: 2, spotCheck: pass }), /counts differ: inserted 3, in quarantine 3, to delete 3, CSV backup 2/);
    assert.equal(db.state().prices.length, 7);
    assert.equal(db.state().quarantine.length, 0);
  });

  it("aborts when the delete removes a different number of rows than were quarantined", async () => {
    const db = cleanupDb(prices(), { shortDelete: true });
    await assert.rejects(applyCleanup(db, { cut, adjust, backedUp: 3, spotCheck: pass }), /deleted 2 rows but quarantined 3/);
    assert.equal(db.state().prices.length, 7);
    assert.equal(db.state().quarantine.length, 0);
  });

  it("refuses to adjust a ticker that prices_listings cuts", async () => {
    const db = cleanupDb(prices(), { listings: [{ ticker: "KEEP", status: "cut" }] });
    await assert.rejects(applyCleanup(db, { cut, adjust, backedUp: 3, spotCheck: pass }), /KEEP kept and adjusted here but cut in prices_listings/);
    assert.equal(db.state().quarantine.length, 0);
  });

  it("the quarantine migration has the prices_daily columns plus three, and migrate.ts lists it after the listings one", () => {
    const sql = fs.readFileSync(path.join(REPO, "apps/web/supabase/migrations/20261201_prices_daily_quarantine.sql"), "utf8");
    const daily = fs.readFileSync(path.join(REPO, "apps/web/supabase/migrations/20261120_prices_daily.sql"), "utf8");
    const cols = (s: string, table: string) => {
      const body = s.slice(s.indexOf(`create table if not exists public.${table} (`));
      return [...body.slice(0, body.indexOf(");")).matchAll(/^\s+([a-z_]+) [a-z]/gm)].map((m) => m[1]!).filter((c) => c !== "primary");
    };
    assert.deepEqual(cols(sql, "prices_daily_quarantine"), ["id", ...cols(daily, "prices_daily"), "quarantined_at", "reason", "listing_start"]);
    assert.match(sql, /enable row level security/);
    const migrate = fs.readFileSync(path.join(REPO, "packages/engine/scripts/migrate.ts"), "utf8");
    assert.ok(migrate.indexOf("20261201_prices_daily_quarantine.sql") > migrate.indexOf("20261130_prices_listings.sql"));
  });
});
