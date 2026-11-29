// The earnings calendar (src/options/earnings-calendar.ts, earnings-calendar-store.ts): parsing Yahoo's quote and
// calendar, Nasdaq's calendar and per-company status; reconciling them (confirmed over estimated, disputes flagged,
// the time of day); the stored row's lockable_since; and the lock rule (no lock on an estimated date, a disputed
// one, an unknown time or a confirmation after the snapshot). Fixtures are the shapes the sources answered on
// 2026-11-29.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calendarLockRefusal,
  canonTicker,
  isLockable,
  lockSnapshotMs,
  mergeCalendarRow,
  mergeSourceReads,
  nasdaqCalendarReads,
  nasdaqCompanyRead,
  reconcileReads,
  reconcileRelease,
  releasesForStraddles,
  yahooCalendarReads,
  yahooQuoteReads,
  type CalendarEntry,
  type CalendarRow,
  type SourceRead,
} from "../src/options/earnings-calendar.ts";
import { calendarLine, entriesFromReads, fetchEarningsCalendar, settledWithoutCompany, upsertCalendarSql, writeCalendar, type CalendarSources, type Queryable } from "../src/options/earnings-calendar-store.ts";

const Y = (date: string, time: SourceRead["time"], status: SourceRead["status"], via = "quote"): SourceRead => ({ source: "yahoo", date, time, status, via });
const N = (date: string, time: SourceRead["time"], status: SourceRead["status"], via = "calendar"): SourceRead => ({ source: "nasdaq", date, time, status, via });

describe("parsing", () => {
  it("Yahoo's quote: a confirmed next date with its time; the reported latest one apart; estimates and windows without a time", () => {
    // DG: Thursday 2026-12-03 07:30 New York, confirmed.
    assert.deepEqual(yahooQuoteReads({ earningsTimestamp: 1796304600, earningsTimestampStart: 1796304600, earningsTimestampEnd: 1796304600, isEarningsDateEstimate: false }), [Y("2026-12-03", "before_open", "confirmed")]);
    // HPE: reported 2026-11-23 (after the close), next 2027-03-02 estimated.
    const hpe = yahooQuoteReads({ earningsTimestamp: 1795467600, earningsTimestampStart: 1804021200, earningsTimestampEnd: 1804021200, isEarningsDateEstimate: true });
    assert.deepEqual(hpe, [Y("2027-03-02", "unknown", "estimated"), Y("2026-11-23", "after_close", "confirmed", "quote latest")]);
    // A window (start and end on different days) is an estimate even without the flag.
    const w = yahooQuoteReads({ earningsTimestampStart: Date.parse("2026-12-08T21:00:00Z") / 1000, earningsTimestampEnd: Date.parse("2026-12-12T21:00:00Z") / 1000 });
    assert.deepEqual(w, [Y("2026-12-08", "unknown", "estimated")]);
    // Midnight UTC exactly: a date without a time; no flag: no status.
    assert.deepEqual(yahooQuoteReads({ earningsTimestampStart: Date.parse("2026-12-09T00:00:00Z") / 1000 }), [Y("2026-12-09", "unknown", null)]);
    assert.deepEqual(yahooQuoteReads({}), []);
  });

  it("Yahoo's calendar by date: US offsets and symbols, no status, the time only when stated", () => {
    const cols = ["ticker", "eventname", "startdatetime", "startdatetimetype", "gmtOffsetMilliSeconds"].map((id) => ({ id }));
    const rows = [
      ["CASY", null, "2026-12-08T21:00:00.000Z", "TAS", -18_000_000],
      ["BF-B", null, "2026-12-03T11:00:00.000Z", "TNS", -18_000_000],
      ["RY.TO", null, "2026-12-03T11:00:00.000Z", "TAS", -18_000_000],
      ["ABC", null, "2026-12-03T11:00:00.000Z", "TAS", 3_600_000],
      ["XYZ", "Investor day", "2026-12-03T11:00:00.000Z", "TAS", -18_000_000],
    ];
    assert.deepEqual(yahooCalendarReads(cols, rows), [
      { ticker: "CASY", source: "yahoo", date: "2026-12-08", time: "after_close", status: null, via: "calendar" },
      { ticker: "BF-B", source: "yahoo", date: "2026-12-03", time: "unknown", status: null, via: "calendar" },
    ]);
  });

  it("Nasdaq's calendar: pre-market, after-hours, not supplied; class shares in the repo's spelling", () => {
    const json = {
      data: {
        rows: [
          { symbol: "DG", time: "time-pre-market" },
          { symbol: "CASY", time: "time-after-hours" },
          { symbol: "GME", time: "time-not-supplied" },
          { symbol: "BRK.B", time: "time-pre-market" },
          { symbol: "", time: "time-pre-market" },
        ],
      },
    };
    assert.deepEqual(
      nasdaqCalendarReads("2026-12-03", json).map((r) => [r.ticker, r.time, r.status]),
      [
        ["DG", "before_open", null],
        ["CASY", "after_close", null],
        ["GME", "unknown", null],
        ["BRK-B", "before_open", null],
      ],
    );
    assert.deepEqual(nasdaqCalendarReads("2026-12-05", { data: { rows: null } }), []);
    assert.equal(canonTicker("bf/b"), "BF-B");
  });

  it("Nasdaq per company: 'expected*' is the company's date, 'estimated' an algorithm's, no date nothing", () => {
    const dg = { data: { reportText: "Dollar General Corporation Common Stock is expected* to report earnings on  12/03/2026 before market open.  The report will be for the fiscal Quarter ending Oct 2026." } };
    assert.deepEqual(nasdaqCompanyRead(dg), N("2026-12-03", "before_open", "confirmed", "company"));
    const casy = { data: { reportText: "Casey's General Stores, Inc. Common Stock is expected* to report earnings on  12/08/2026 after market close." } };
    assert.deepEqual(nasdaqCompanyRead(casy), N("2026-12-08", "after_close", "confirmed", "company"));
    const gme = { data: { reportText: "GameStop Corporation Common Stock is estimated to report earnings on  12/08/2026. The upcoming earnings date is derived from an algorithm based on a company's historical reporting dates." } };
    assert.deepEqual(nasdaqCompanyRead(gme), N("2026-12-08", "unknown", "estimated", "company"));
    assert.equal(nasdaqCompanyRead({ data: { reportText: "Our vendor, Zacks Investment Research, hasn't provided us with the upcoming earnings report date." } }), null);
    assert.equal(nasdaqCompanyRead(null), null);
  });

  it("a source's calendar and company reads of one date merge: the company's status, the calendar's time", () => {
    const merged = mergeSourceReads(N("2026-12-08", "after_close", null), N("2026-12-08", "unknown", "confirmed", "company"));
    assert.deepEqual(merged, N("2026-12-08", "after_close", "confirmed", "company+calendar"));
    // An estimate keeps no time; another date: the company read alone.
    assert.equal(mergeSourceReads(N("2026-12-08", "after_close", null), N("2026-12-08", "unknown", "estimated", "company"))!.time, "unknown");
    assert.deepEqual(mergeSourceReads(N("2026-12-01", "after_close", null), N("2026-12-08", "unknown", "estimated", "company")), N("2026-12-08", "unknown", "estimated", "company"));
    assert.equal(mergeSourceReads(null, null), null);
  });
});

describe("reconciliation", () => {
  it("both sources agree: confirmed, undisputed, lockable", () => {
    const e = reconcileRelease("DG", [Y("2026-12-03", "before_open", "confirmed"), N("2026-12-03", "before_open", null)])!;
    assert.deepEqual([e.date, e.time, e.status, e.conflict, e.source], ["2026-12-03", "before_open", "confirmed", false, "yahoo"]);
    assert.equal(isLockable(e), true);
  });

  it("a company-confirmed date wins over another source's estimate, and the estimate disputes nothing", () => {
    // Yahoo still estimates Dec 10; Nasdaq has the company's Dec 8 after the close.
    const e = reconcileRelease("CASY", [Y("2026-12-10", "unknown", "estimated"), N("2026-12-08", "after_close", "confirmed", "company+calendar")])!;
    assert.deepEqual([e.date, e.time, e.status, e.conflict, e.source], ["2026-12-08", "after_close", "confirmed", false, "nasdaq"]);
    // A confirmed Yahoo date with Nasdaq's algorithm on another day: confirmed, undisputed.
    const f = reconcileRelease("X", [Y("2026-12-03", "after_close", "confirmed"), N("2026-12-02", "unknown", "estimated", "company")])!;
    assert.deepEqual([f.date, f.status, f.conflict], ["2026-12-03", "confirmed", false]);
  });

  it("sources that disagree flag the date (not lockable); a time disagreement leaves the time unknown", () => {
    const d = reconcileRelease("COO", [Y("2026-12-03", "after_close", "confirmed"), N("2026-12-02", "after_close", null)])!;
    assert.deepEqual([d.date, d.status, d.conflict, isLockable(d)], ["2026-12-03", "confirmed", true, false]);
    const both = reconcileRelease("Z", [Y("2026-12-03", "after_close", "confirmed"), N("2026-12-04", "before_open", "confirmed", "company")])!;
    assert.equal(both.conflict, true);
    const t = reconcileRelease("T", [Y("2026-12-03", "after_close", "confirmed"), N("2026-12-03", "before_open", null)])!;
    assert.deepEqual([t.time, t.conflict, isLockable(t)], ["unknown", true, false]);
  });

  it("nobody confirms: estimated; a read without a flag never confirms", () => {
    const e = reconcileRelease("GME", [Y("2026-12-08", "unknown", "estimated"), N("2026-12-08", "unknown", "estimated", "company")])!;
    assert.deepEqual([e.status, e.time, isLockable(e)], ["estimated", "unknown", false]);
    const u = reconcileRelease("U", [N("2026-12-08", "after_close", null)])!;
    assert.equal(u.status, "estimated");
    // Confirmed but no time anywhere: not lockable.
    assert.equal(isLockable(reconcileRelease("V", [Y("2026-12-08", "unknown", "confirmed")])!), false);
  });

  it("one read per source: the quote or company read over a calendar listing", () => {
    const e = reconcileRelease("X", [Y("2026-12-03", "unknown", null, "calendar"), Y("2026-12-03", "before_open", "confirmed")])!;
    assert.deepEqual([e.status, e.time, e.conflict], ["confirmed", "before_open", false]);
  });

  it("a reported release and the next one are two entries", () => {
    const es = reconcileReads("HPE", [Y("2027-03-02", "unknown", "estimated"), Y("2026-11-23", "after_close", "confirmed", "quote latest"), N("2026-11-23", "unknown", null)]);
    assert.deepEqual(
      es.map((e) => [e.date, e.status, e.time]),
      [
        ["2026-11-23", "confirmed", "after_close"],
        ["2027-03-02", "estimated", "unknown"],
      ],
    );
  });

  it("straddles are priced for confirmed dates only", () => {
    const entries = [reconcileRelease("DG", [Y("2026-12-03", "before_open", "confirmed")])!, reconcileRelease("GME", [Y("2026-12-08", "unknown", "estimated")])!, reconcileRelease("V", [Y("2026-12-08", "unknown", "confirmed")])!];
    const r = releasesForStraddles(entries);
    assert.deepEqual([...r.keys()], ["DG", "V"]);
    assert.deepEqual(r.get("DG"), [{ date: "2026-12-03", time: "before_open" }]);
  });
});

describe("the stored row and the lock rule", () => {
  const dg = (over: Partial<CalendarEntry> = {}): CalendarEntry => ({ ...reconcileRelease("DG", [Y("2026-12-03", "before_open", "confirmed")])!, ...over });
  const T1 = Date.parse("2026-11-30T12:30:00Z");
  const T2 = Date.parse("2026-12-01T22:00:00Z");
  const T3 = Date.parse("2026-12-02T12:30:00Z");

  it("lockable_since: set when the row becomes lockable, kept while it stays so with the same time, cleared otherwise", () => {
    const a = mergeCalendarRow(null, dg(), T1);
    assert.equal(a.lockable_since, new Date(T1).toISOString());
    assert.equal(a.first_seen_at, new Date(T1).toISOString());
    const b = mergeCalendarRow(a, dg(), T2);
    assert.equal(b.lockable_since, a.lockable_since);
    assert.equal(b.fetched_at, new Date(T2).toISOString());
    // Disputed for one fetch: cleared, and the next confirmation starts again.
    const c = mergeCalendarRow(b, dg({ conflict: true }), T2);
    assert.equal(c.lockable_since, null);
    assert.equal(mergeCalendarRow(c, dg(), T3).lockable_since, new Date(T3).toISOString());
    // The time changes: a new stretch.
    assert.equal(mergeCalendarRow(b, dg({ time: "after_close" }), T3).lockable_since, new Date(T3).toISOString());
    // An estimate: never lockable.
    const est = mergeCalendarRow(null, dg({ status: "estimated", time: "unknown" }), T1);
    assert.equal(est.lockable_since, null);
    assert.equal(mergeCalendarRow(est, dg(), T2).first_seen_at, new Date(T1).toISOString());
  });

  it("the snapshot is 15:45 New York, 12:45 on early-close days", () => {
    assert.equal(new Date(lockSnapshotMs("2026-12-02")).toISOString(), "2026-12-02T20:45:00.000Z");
    assert.equal(new Date(lockSnapshotMs("2026-11-27")).toISOString(), "2026-11-27T17:45:00.000Z");
  });

  it("locks only a confirmed, undisputed date with the straddle's known time, confirmed by the snapshot", () => {
    const rel = { ticker: "DG", date: "2026-12-03", time: "before_open" as const };
    const ok = mergeCalendarRow(null, dg(), T1);
    assert.equal(calendarLockRefusal([ok], rel, "2026-12-02"), null);
    assert.equal(calendarLockRefusal([ok], { ...rel, time: "unknown" }, "2026-12-02"), "time of day unknown");
    assert.equal(calendarLockRefusal([ok], { ...rel, time: "after_close" }, "2026-12-02"), "time differs from the calendar");
    assert.equal(calendarLockRefusal([], rel, "2026-12-02"), "not in the earnings calendar");
    assert.equal(calendarLockRefusal([mergeCalendarRow(null, dg({ status: "estimated" }), T1)], rel, "2026-12-02"), "estimated date");
    assert.equal(calendarLockRefusal([mergeCalendarRow(null, dg({ conflict: true }), T1)], rel, "2026-12-02"), "sources disagree");
    assert.equal(calendarLockRefusal([mergeCalendarRow(null, dg({ time: "unknown" }), T1)], { ...rel, time: "unknown" }, "2026-12-02"), "time of day unknown");
    // First confirmed by the 22:00 UTC run of the lock session itself: after its 20:45 snapshot.
    assert.equal(calendarLockRefusal([mergeCalendarRow(null, dg(), Date.parse("2026-12-02T22:00:00Z"))], rel, "2026-12-02"), "not confirmed by the snapshot");
    // The ticker's latest fetch lists another date only.
    const moved = mergeCalendarRow(null, { ...dg(), date: "2026-12-10" }, T2);
    assert.equal(calendarLockRefusal([ok, moved], rel, "2026-12-02"), "date no longer listed");
    // Another ticker's rows do not count.
    assert.equal(calendarLockRefusal([{ ...ok, ticker: "DLTR" }], rel, "2026-12-02"), "not in the earnings calendar");
  });
});

describe("fetch and store", () => {
  const sources = (over: Partial<CalendarSources> = {}): CalendarSources & { asked: string[][] } => {
    const asked: string[][] = [];
    return {
      asked,
      yahoo: async () => ({
        reads: new Map([
          ["DG", [Y("2026-12-03", "before_open", "confirmed")]],
          ["GME", [Y("2026-12-08", "unknown", "estimated")]],
          ["AAPL", [Y("2027-01-28", "unknown", "estimated")]],
        ]),
        problems: [],
      }),
      nasdaqCalendar: async (dates) => {
        assert.equal(dates[0], "2026-11-30");
        return {
          reads: [
            { ticker: "DG", ...N("2026-12-03", "before_open", null) },
            { ticker: "GME", ...N("2026-12-08", "unknown", null) },
            { ticker: "CASY", ...N("2026-12-08", "after_close", null) },
          ],
          problems: [],
        };
      },
      nasdaqCompanies: async (t) => {
        asked.push([...t]);
        return { reads: new Map([["CASY", N("2026-12-08", "unknown", "confirmed", "company")], ["GME", N("2026-12-08", "unknown", "estimated", "company")]]), problems: [] };
      },
      ...over,
    };
  };

  it("asks Nasdaq per company only for names not settled, and keeps only the window", async () => {
    const src = sources();
    const got = await fetchEarningsCalendar(["DG", "GME", "AAPL"], "2026-11-30", "2026-12-11", src);
    assert.deepEqual(src.asked, [["CASY", "GME"]]);
    assert.deepEqual(
      got.entries.map((e) => [e.ticker, e.date, e.time, e.status, e.conflict]),
      [
        ["DG", "2026-12-03", "before_open", "confirmed", false],
        ["CASY", "2026-12-08", "after_close", "confirmed", false],
        ["GME", "2026-12-08", "unknown", "estimated", false],
      ],
    );
    assert.deepEqual(got.counts, { entries: 3, confirmed: 2, estimated: 1, conflict: 0, timeKnown: 2, nasdaqLookups: 2 });
    assert.equal(settledWithoutCompany([Y("2026-12-03", "before_open", "confirmed"), N("2026-12-03", "before_open", null)]), true);
    assert.equal(settledWithoutCompany([Y("2026-12-03", "before_open", "confirmed"), N("2026-12-03", "unknown", null)]), false);
  });

  it("a source that fails only leaves its reads out", async () => {
    const got = await fetchEarningsCalendar(["DG"], "2026-11-30", "2026-12-11", sources({ nasdaqCalendar: async () => Promise.reject(new Error("blocked")), nasdaqCompanies: async () => Promise.reject(new Error("blocked")) }));
    assert.ok(got.problems.some((p) => p.includes("blocked")));
    assert.deepEqual(
      got.entries.filter((e) => e.ticker === "DG").map((e) => [e.status, e.time]),
      [["confirmed", "before_open"]],
    );
    assert.deepEqual(entriesFromReads(new Map(), "2026-11-30", "2026-12-11"), []);
  });

  it("writes merge with the stored row; a missing table is reported, not thrown", async () => {
    const store = new Map<string, CalendarRow>();
    const sqls: string[] = [];
    const db: Queryable = {
      async query(sql, p = []) {
        sqls.push(sql);
        if (sql.startsWith("select")) return { rows: [...store.values()].filter((r) => (p[0] as string[]).includes(r.ticker)) };
        assert.equal(sql, upsertCalendarSql(p.length / 10));
        for (let i = 0; i < p.length; i += 10) {
          const r = { ticker: p[i], report_date: p[i + 1], report_time: p[i + 2], status: p[i + 3], conflict: p[i + 4], source: p[i + 5], sources: JSON.parse(String(p[i + 6])), first_seen_at: p[i + 7], lockable_since: p[i + 8], fetched_at: p[i + 9] } as CalendarRow;
          store.set(`${r.ticker}|${r.report_date}`, r);
        }
        return { rows: [] };
      },
    };
    const e = reconcileRelease("DG", [Y("2026-12-03", "before_open", "confirmed")])!;
    assert.deepEqual(await writeCalendar(db, [e], Date.parse("2026-11-30T12:30:00Z")), { stored: true, rows: 1 });
    await writeCalendar(db, [e], Date.parse("2026-12-01T12:30:00Z"));
    const r = store.get("DG|2026-12-03")!;
    assert.equal(r.lockable_since, "2026-11-30T12:30:00.000Z");
    assert.equal(r.fetched_at, "2026-12-01T12:30:00.000Z");
    assert.match(upsertCalendarSql(1), /on conflict \(ticker, report_date\) do update set report_time = excluded\.report_time/);
    const missing: Queryable = { query: async () => Promise.reject(Object.assign(new Error("no table"), { code: "42P01" })) };
    assert.deepEqual(await writeCalendar(missing, [e], Date.now()), { stored: false, rows: 0 });
    assert.match(calendarLine({ entries: 1 }, { stored: false, rows: 0 }, []), /apply the migration/);
  });
});

describe("the 2026-11-29 window as the sources answered it", () => {
  it("MRVL and OKTA (Dec 1 after the close, Yahoo and Nasdaq agree) lock on Dec 1's 15:45, from a fetch before it", () => {
    for (const t of ["MRVL", "OKTA"]) {
      const e = reconcileReads(t, [Y("2026-12-01", "after_close", "confirmed"), N("2026-12-01", "after_close", null)])[0]!;
      assert.deepEqual([e.status, e.conflict, e.time, isLockable(e)], ["confirmed", false, "after_close", true]);
      // Stored by Monday's 22:00 UTC run, refreshed by Tuesday's 12:30 run; locked by the run of about Dec 2.
      const mon = mergeCalendarRow(null, e, Date.parse("2026-11-30T22:00:00Z"));
      const tue = mergeCalendarRow(mon, e, Date.parse("2026-12-01T12:30:00Z"));
      const later = mergeCalendarRow(tue, e, Date.parse("2026-12-02T01:30:00Z"));
      assert.equal(calendarLockRefusal([later], { ticker: t, date: "2026-12-01", time: "after_close" }, "2026-12-01"), null);
      // Had the first confirmed fetch come after the 20:45 UTC snapshot, nothing would lock.
      assert.equal(calendarLockRefusal([mergeCalendarRow(null, e, Date.parse("2026-12-01T22:00:00Z"))], { ticker: t, date: "2026-12-01", time: "after_close" }, "2026-12-01"), "not confirmed by the snapshot");
    }
  });

  it("DAVA (both sources estimate, different days) stays estimated; RGCO takes Nasdaq's company-confirmed Dec 1 over Yahoo's estimated Nov 30", () => {
    const dava = reconcileReads("DAVA", [Y("2026-11-30", "unknown", "estimated"), N("2026-12-01", "unknown", "estimated", "company+calendar")]);
    assert.equal(dava.length, 1);
    assert.deepEqual([dava[0]!.status, isLockable(dava[0]!)], ["estimated", false]);
    assert.equal(releasesForStraddles(dava).size, 0);
    const rgco = reconcileReads("RGCO", [Y("2026-11-30", "unknown", "estimated"), N("2026-12-01", "after_close", "confirmed", "company+calendar")])[0]!;
    assert.deepEqual([rgco.date, rgco.time, rgco.status, rgco.conflict, rgco.source], ["2026-12-01", "after_close", "confirmed", false, "nasdaq"]);
  });
});
