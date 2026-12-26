// The market calendar's pure parts (src/calendar): options expirations with NYSE holidays, the Fed and BLS
// schedules, Nasdaq's dividend calendar, S&P index changes from news, PDUFA dates from filings, IPO lock-ups
// from 424B4 text, and the stored row. Fixtures are the shapes the sources answered on 2026-11-29 (cut down).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dividendEvent, money, parseNasdaqDividends, usDate } from "../src/sources/calendar/dividends.ts";
import { earningsEvent } from "../src/sources/calendar/earnings.ts";
import { compareEvents, etLabel } from "../src/sources/calendar/events.ts";
import { effectiveDate, indexEvent, mergeIndexChanges, parseIndexNews } from "../src/sources/calendar/index-changes.ts";
import { lockupEvents, parseLockup, prospectusDate } from "../src/sources/calendar/lockup.ts";
import { blsEvents, fomcEvents, parseBlsIcs, parseBlsSchedulePage, parseFedReleaseTime, parseFomcCalendar } from "../src/sources/calendar/macro.ts";
import { expirations, opexEvents, thirdFriday } from "../src/sources/calendar/opex.ts";
import { cleanDrug, currentPdufaDates, extractPdufa, pdufaEvent, type PdufaDate } from "../src/sources/calendar/pdufa.ts";
import { inScope, sp500 } from "../src/sources/calendar/scope.ts";
import { eftsHits, indexChanges } from "../src/sources/calendar/sources.ts";
import { collectCalendar } from "../src/sources/calendar/collect.ts";

describe("options expiration", () => {
  it("is the third Friday", () => {
    assert.equal(thirdFriday(2026, 12), "2026-12-18");
    assert.equal(thirdFriday(2027, 1), "2027-01-15");
    assert.equal(thirdFriday(2026, 5), "2026-05-15");
  });
  it("moves to Thursday when the Friday is an NYSE holiday", () => {
    // Juneteenth 2026 is the third Friday of June; Good Friday 2025 the third Friday of April.
    const jun = expirations("2026-06-01", "2026-06-30");
    assert.deepEqual(jun, [{ date: "2026-06-18", friday: "2026-06-19", kind: "quarterly", moved: true }]);
    assert.equal(expirations("2025-04-01", "2025-04-30")[0]!.date, "2025-04-17");
  });
  it("marks quarterly months and adds weeklies only when asked", () => {
    const dec = expirations("2026-12-01", "2026-12-31");
    assert.deepEqual(dec.map((x) => [x.date, x.kind]), [["2026-12-18", "quarterly"]]);
    const weekly = expirations("2026-12-01", "2026-12-31", true);
    // Christmas Friday 2026 moves to Thursday the 24th; New Year's Day 2027 to Thursday 2026-12-31.
    assert.deepEqual(weekly.map((x) => x.date), ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-24", "2026-12-31"]);
    assert.ok(weekly.filter((x) => x.kind === "weekly").every((x) => x.kind === "weekly"));
  });
  it("finds a moved expiration at the edge of the window", () => {
    assert.deepEqual(expirations("2026-06-18", "2026-06-18").map((x) => x.date), ["2026-06-18"]);
    assert.deepEqual(expirations("2026-06-19", "2026-06-30"), []);
  });
  it("makes all-day events", () => {
    const [e] = opexEvents("2026-12-01", "2026-12-31");
    assert.equal(e!.title, "Quarterly options expiration");
    assert.equal(e!.allDay, true);
    assert.equal(e!.start, "2026-12-18");
    assert.equal(e!.status, "confirmed");
  });
});

const FED_HTML = `
<div class="panel-heading"><h4><a id="45694">2027 FOMC Meetings</a></h4></div>
<div class="row fomc-meeting" "><div class="fomc-meeting__month col-xs-5"><strong>January</strong></div>
<div class="fomc-meeting__date col-xs-4">26-27</div></div>
<div class="panel-heading"><h4><a id="42828">2026 FOMC Meetings</a></h4></div>
<div class="row fomc-meeting" "><div class="fomc-meeting__month col-xs-5"><strong>October</strong></div>
<div class="fomc-meeting__date col-xs-4 col-lg-1">27-28</div>
<div class="col-xs-12"><strong>Statement:</strong><br><a href="/newsevents/pressreleases/monetary20261028a.htm">HTML</a></div></div>
<div class="fomc-meeting--shaded row fomc-meeting" "><div class="fomc-meeting--shaded fomc-meeting__month col-xs-5"><strong>December</strong></div>
<div class="fomc-meeting__date col-xs-4 col-lg-1">8-9*</div></div>
<div class="panel-heading"><h4><a id="1">2025 FOMC Meetings</a></h4></div>
<div class="fomc-meeting--shaded row fomc-meeting"><div class="fomc-meeting__month col-xs-5"><strong>August</strong></div>
<div class="fomc-meeting__date col-xs-4 col-lg-2">22 (notation vote)</div></div>
<div class="panel-heading"><h4><a id="2">2024 FOMC Meetings</a></h4></div>
<div class="row fomc-meeting" "><div class="fomc-meeting__month col-xs-5"><strong>Apr/May</strong></div>
<div class="fomc-meeting__date col-xs-4">30-1</div></div>`;

describe("FOMC calendar", () => {
  it("parses meetings, projections and the two-month row; skips notation votes", () => {
    const m = parseFomcCalendar(FED_HTML);
    assert.deepEqual(
      m.map((x) => [x.start, x.end, x.sep]),
      [
        ["2024-04-30", "2024-05-01", false],
        ["2026-10-27", "2026-10-28", false],
        ["2026-12-08", "2026-12-09", true],
        ["2027-01-26", "2027-01-27", false],
      ],
    );
    assert.equal(m[1]!.statementUrl, "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm");
  });
  it("reads the statement time and places the decision on the last day", () => {
    assert.equal(parseFedReleaseTime("<p>For release at 2:00 p.m. EDT</p>"), 14 * 60);
    assert.equal(parseFedReleaseTime("<p>no time</p>"), null);
    const ev = fomcEvents(parseFomcCalendar(FED_HTML), 14 * 60).find((e) => e.date === "2026-12-09")!;
    assert.equal(ev.title, "FOMC rate decision, with projections");
    assert.equal(ev.timeLabel, "2:00 PM ET");
    assert.equal(ev.start, "2026-12-09T19:00:00.000Z");
    assert.equal(ev.allDay, false);
    assert.equal(ev.details.meetingStart, "2026-12-08");
    // No time read: an all-day event, no invented time.
    const plain = fomcEvents(parseFomcCalendar(FED_HTML), null)[0]!;
    assert.equal(plain.allDay, true);
    assert.equal(plain.timeLabel, null);
  });
});

const BLS_ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:a",
  "DTSTART;TZID=US-Eastern:20261204T083000",
  "SUMMARY:Employment Situation",
  "LOCATION:Washington\\, DC",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART;TZID=US-Eastern:20261210T083000",
  "SUMMARY:Consumer Price ",
  " Index",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART;TZID=US-Eastern:20261218T100000",
  "SUMMARY:State Employment and Unemployment (Monthly)",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("BLS schedule", () => {
  it("parses events with folded lines and Eastern times", () => {
    const r = parseBlsIcs(BLS_ICS);
    assert.deepEqual(r, [
      { summary: "Employment Situation", date: "2026-12-04", minutes: 510 },
      { summary: "Consumer Price Index", date: "2026-12-10", minutes: 510 },
      { summary: "State Employment and Unemployment (Monthly)", date: "2026-12-18", minutes: 600 },
    ]);
  });
  it("keeps CPI and the jobs report at 8:30 ET", () => {
    const ev = blsEvents(parseBlsIcs(BLS_ICS));
    assert.deepEqual(ev.map((e) => [e.date, e.title, e.timeLabel]), [
      ["2026-12-04", "Jobs report (Employment Situation)", "8:30 AM ET"],
      ["2026-12-10", "CPI inflation report", "8:30 AM ET"],
    ]);
    // 08:30 EST is 13:30 UTC.
    assert.equal(ev[1]!.start, "2026-12-10T13:30:00.000Z");
    assert.equal(etLabel(14 * 60), "2:00 PM ET");
    assert.equal(etLabel(0), "12:00 AM ET");
  });
  // bls.gov/schedule/news_release/cpi.htm on 2026-11-29: the ICS above ends on 2026-12-30, the page runs through 2027.
  const CPI_PAGE = `<h2>Schedule of Releases for the Consumer Price Index</h2>
<table class="release-list"><thead><tr><th>Reference Month</th><th>Release Date</th><th>Release Time</th></tr></thead><tbody>
<tr class="release-list-odd-row">
<td>November 2026</td>
<td>Dec. 10, 2026</td>
<td>08:30 AM</td>
</tr>
<tr class="release-list-even-row">
<td>December 2026</td>
<td>Jan. 13, 2027</td>
<td>08:30 AM</td>
</tr>
<tr class="release-list-odd-row"><td>August 2027</td><td>Sept. 14, 2027</td><td>08:30 AM</td></tr>
</tbody></table>`;
  it("reads next year's dates from a release's schedule page", () => {
    assert.deepEqual(parseBlsSchedulePage(CPI_PAGE, "Consumer Price Index"), [
      { summary: "Consumer Price Index", date: "2026-12-10", minutes: 510 },
      { summary: "Consumer Price Index", date: "2027-01-13", minutes: 510 },
      { summary: "Consumer Price Index", date: "2027-09-14", minutes: 510 },
    ]);
  });
  it("merges the ICS and the schedule pages, one event per release and date", () => {
    const ev = blsEvents([...parseBlsIcs(BLS_ICS), ...parseBlsSchedulePage(CPI_PAGE, "Consumer Price Index")]);
    assert.deepEqual(ev.map((e) => e.id), ["macro:jobs:2026-12-04", "macro:cpi:2026-12-10", "macro:cpi:2027-01-13", "macro:cpi:2027-09-14"]);
  });
});

const NASDAQ_DIV = {
  data: {
    calendar: {
      asOf: "Tue, Dec 1, 2026",
      rows: [
        { companyName: "PepsiCo, Inc. Common Stock", symbol: "PEP", dividend_Ex_Date: "12/04/2026", payment_Date: "01/06/2027", record_Date: "12/04/2026", dividend_Rate: 1.48, indicated_Annual_Dividend: 5.92, announcement_Date: "11/18/2026" },
        { companyName: "Berkshire", symbol: "BRK.B", dividend_Ex_Date: "12/04/2026", payment_Date: "N/A", record_Date: "N/A", dividend_Rate: "0.25", indicated_Annual_Dividend: null, announcement_Date: "N/A" },
        { companyName: "No amount", symbol: "ZZZ", dividend_Ex_Date: "12/04/2026", dividend_Rate: 0 },
        { companyName: "Bad symbol", symbol: "abc^d", dividend_Ex_Date: "12/04/2026", dividend_Rate: 1 },
      ],
    },
  },
  status: { rCode: 200 },
};

describe("Nasdaq dividends", () => {
  it("parses rows, dates and amounts", () => {
    const r = parseNasdaqDividends(NASDAQ_DIV);
    assert.equal(r.length, 2);
    assert.deepEqual(r[0], { ticker: "PEP", company: "PepsiCo, Inc. Common Stock", exDate: "2026-12-04", recordDate: "2026-12-04", payDate: "2027-01-06", amount: 1.48, annual: 5.92, announced: "2026-11-18" });
    assert.equal(r[1]!.ticker, "BRK-B");
    assert.equal(r[1]!.payDate, null);
    assert.equal(usDate("N/A"), null);
    assert.deepEqual(parseNasdaqDividends({ data: null }), []);
  });
  it("makes an ex-date event with the record and pay dates", () => {
    const e = dividendEvent(parseNasdaqDividends(NASDAQ_DIV)[0]!);
    assert.equal(e.title, "PEP ex-dividend $1.48");
    assert.equal(e.date, "2026-12-04");
    assert.equal(e.details.payDate, "2027-01-06");
    assert.equal(money(0.476563), "$0.4766");
    assert.equal(money(0.5), "$0.50");
  });
});

describe("index changes", () => {
  const at = "2026-11-24T18:22:45.000Z";
  it("reads an S&P replacement with both tickers and the date", () => {
    const c = parseIndexNews({
      id: 1,
      headline: "Centuri Holdings Set to Join S&P SmallCap 600",
      summary: "Centuri Holdings Inc. (NYSE: CTRI) will replace DoubleVerify Holdings Inc. (NYSE: DV) in the S&P SmallCap 600 effective prior to the opening of trading on Tuesday, December 1. Nielsen Holdings is acquiring DoubleVerify.",
      publishedAt: at,
      symbols: ["CTRI", "SPGI"],
      url: "https://example.test/a",
    });
    assert.deepEqual(c.map((x) => [x.ticker, x.action, x.index, x.date, x.other]), [
      ["CTRI", "add", "S&P SmallCap 600", "2026-12-01", "DV"],
      ["DV", "remove", "S&P SmallCap 600", "2026-12-01", "CTRI"],
    ]);
  });
  it("reads a one-company headline with the date in the summary", () => {
    const c = parseIndexNews({ id: 2, headline: "SharkNinja To Join S&P 500 Index", summary: "SharkNinja is set to join the S&P 500 before the open on Dec. 2. Paycom Software will replace SharkNinja in the S&P MidCap 400.", publishedAt: at, symbols: ["SN"], url: "u" });
    assert.deepEqual(c.map((x) => [x.ticker, x.action, x.index, x.date]), [["SN", "add", "S&P 500", "2026-12-02"]]);
  });
  it("places nothing without a stated date", () => {
    assert.deepEqual(parseIndexNews({ id: 3, headline: "SharkNinja Stock to Join the S&P 500 as AES Leaves", summary: "The maker of Shark vacuums has been growing rapidly.", publishedAt: at, symbols: ["AES", "SN"], url: "u" }), []);
  });
  it("infers the year, rolling into January", () => {
    assert.equal(effectiveDate("effective prior to the open of trading on Monday, January 4", "2026-12-28"), "2027-01-04");
    assert.equal(effectiveDate("before trading opens on December 2", "2026-11-24"), "2026-12-02");
    assert.equal(effectiveDate("effective prior to the opening of trading on Wednesday, December 2, 2026", "2026-11-25"), "2026-12-02");
  });
  it("merges items, keeping the S&P link", () => {
    const a = parseIndexNews({ id: 4, headline: "SharkNinja Set To Join S&P 500", summary: "https://www.spglobal.com/spdji/en/documents/indexnews/announcements/20261123-1485689/1485689_aes.pdf Sharkninja Inc (NYSE:SN.) will replace AES Corp (NYSE:AES) in the S&P 500 before trading opens on December 2.", publishedAt: "2026-11-23T18:00:00Z", symbols: ["SN"], url: "u4" });
    const b = parseIndexNews({ id: 5, headline: "SharkNinja Set to Join the S&P 500 Index", summary: "SharkNinja, Inc. (NYSE: SN) is set to join the S&P 500® Index, effective prior to the opening of trading on Wednesday, December 2, 2026.", publishedAt: "2026-11-25T13:30:00Z", symbols: ["SN"], url: "u5" });
    const m = mergeIndexChanges([...a, ...b]);
    const sn = m.find((x) => x.ticker === "SN")!;
    assert.equal(sn.other, "AES");
    assert.ok(sn.spUrl?.includes("spglobal.com"));
    const e = indexEvent(sn);
    assert.equal(e.title, "SN joins S&P 500");
    assert.equal(e.details.replaces, "AES");
    assert.equal(indexEvent(m.find((x) => x.ticker === "AES")!).title, "AES leaves S&P 500");
  });
});

describe("PDUFA dates", () => {
  it("reads the common phrasings", () => {
    assert.deepEqual(extractPdufa("The FDA has assigned a Prescription Drug User Fee Act (“PDUFA”) target action date of February 28, 2027 for the NDA for AD109."), [
      { date: "2027-02-28", drug: null, quote: "The FDA has assigned a Prescription Drug User Fee Act (“PDUFA”) target action date of February 28, 2027 for the NDA for AD109." },
    ].map((x) => ({ ...x, drug: "AD109" })));
    const a = extractPdufa("remains under U.S. Food and Drug Administration (“FDA”) review with a February 28, 2027, Prescription Drug User Fee Act (“PDUFA”) goal date. Commercial readiness.");
    assert.equal(a[0]!.date, "2027-02-28");
    const b = extractPdufa("The FDA continues its review of the NDA for lorundrostat for the treatment of hypertension, with a Prescription Drug User Fee Act (PDUFA) target date of December 22, 2026.");
    assert.deepEqual(b.map((x) => [x.date, x.drug]), [["2026-12-22", "lorundrostat"]]);
    const c = extractPdufa("Potential FDA approval of bezuclastinib in GIST - PDUFA date of November 30, 2026 • Potential FDA approval of bezuclastinib in NonAdvSM - PDUFA date of December 30, 2026");
    assert.deepEqual(c.map((x) => [x.date, x.drug]), [["2026-11-30", "bezuclastinib"], ["2026-12-30", "bezuclastinib"]]);
    const d = extractPdufa("assigned a Prescription Drug User Fee Act (“PDUFA”) target action date of November 27, 2026, for BBP-418.");
    assert.equal(d[0]!.drug, "BBP-418");
  });
  it("keeps only the new date of an extension", () => {
    const r = extractPdufa("FDA has extended the Prescription Drug User Fee Act (PDUFA) target action date for its Biologics License Application (BLA) for Deramiocel from August 22, 2026 to November 22, 2026.");
    assert.deepEqual(r.map((x) => [x.date, x.drug]), [["2026-11-22", "Deramiocel"]]);
  });
  it("ignores the user-fee law, early approvals and another date's phrase", () => {
    assert.deepEqual(extractPdufa("PDUFA VII was reauthorized through September 30, 2027 by Congress."), []);
    assert.deepEqual(extractPdufa("the FDA approved a supplemental New Drug Application (sNDA) for IBTROZI, four months ahead of the January 4, 2027, target action date."), []);
    assert.deepEqual(extractPdufa("a continuing resolution that expires on December 11, 2026, before the March 31, 2027 target action date for the drug").map((x) => x.date), ["2027-03-31"]);
    assert.deepEqual(extractPdufa("Our cash runway extends into 2028. We paid the PDUFA fee."), []);
  });
  it("rejects common words and indication acronyms as drug names", () => {
    assert.equal(cleanDrug("filing"), null);
    assert.equal(cleanDrug("GIST"), null);
    assert.equal(cleanDrug("Application"), null);
    assert.equal(cleanDrug("MR-107A-02"), "MR-107A-02");
    assert.equal(cleanDrug("ANKTIVA"), "ANKTIVA");
  });
  it("keeps a company's current dates only", () => {
    const f = (filed: string, accession: string) => ({ ticker: "CAPR", company: "Capricor", cik: "1", accession, form: "8-K", filed, url: `https://www.sec.gov/${accession}` });
    const found: PdufaDate[] = [
      { date: "2026-08-22", drug: "Deramiocel", quote: "", filing: f("2026-07-01", "a") },
      { date: "2026-11-22", drug: "Deramiocel", quote: "", filing: f("2026-08-24", "b") },
      { date: "2026-11-22", drug: null, quote: "", filing: f("2026-11-10", "c") },
      { date: "2026-03-01", drug: "Old", quote: "", filing: f("2026-08-24", "b") },
    ];
    const cur = currentPdufaDates(found);
    assert.deepEqual(cur.map((x) => [x.date, x.drug, x.filing.accession]), [["2026-11-22", "Deramiocel", "c"]]);
    const e = pdufaEvent(cur[0]!);
    assert.equal(e.status, "company-disclosed");
    assert.equal(e.title, "CAPR FDA decision date (PDUFA): Deramiocel");
    assert.equal(e.sourceUrl, "https://www.sec.gov/c");
  });
});

const SIMPLE_424B4 = `PROSPECTUS
8,000,000 Shares
Example Bio, Inc.
Common Stock
Prospectus dated March 3, 2026
UNDERWRITING
We, our executive officers and directors, and holders of substantially all of our outstanding shares have agreed with the underwriters, subject to certain exceptions, not to dispose of or hedge any shares of our common stock (the lock-up) for a period of 180 days after the date of this prospectus. Approximately 41,250,000 shares of our common stock will be eligible for sale upon expiration of the lock-up agreements, beginning on the 181st day after the date of this prospectus. The lock-up ends on the date that is 180 days after the date of this prospectus.
The representatives may, in their sole discretion, release the securities subject to the lock-up agreements at any time.
Shares issued under Rule 701 may not be sold until 90 days after the date of this prospectus.`;

const STAGGERED = `Prospectus dated November 18, 2026
Lock-Up and Market Standoff Agreements
Certain of our stockholders are subject to lock-up agreements until the earlier to occur of (x) 6:00 AM Eastern Time on the second full trading day immediately following the Q1 Earnings Release Date or (y) immediately after the close of the trading day on the 180th day after the date of this prospectus, subject to specified early expiration provisions as follows:
a. on or after 6:00 AM Eastern Time on each of the dates that are 27 and 48 days, respectively, after the date of this prospectus, up to 6.0% of the aggregate number of lock-up securities held by such lock-up parties may be Transferred;
b. on or after 6:00 AM Eastern Time on each of the dates that are 62 and 76 days, respectively, after the date of this prospectus, up to an additional 7.0% of the lock-up securities may be Transferred.
Our co-founders are subject to the lock-up until immediately after the close of the trading day on the 365th day after the date of this prospectus. Provided that, on or after the date that is 195 days after the date of this prospectus, up to 20% of such lock-up securities may be subject to a hedging transaction.
For purposes of the foregoing, if the 180th Day or the 365th day after the date of this prospectus is not a trading day, references to the close of the trading day on such day refer to the close of the last trading day immediately preceding such day.`;

describe("IPO lock-ups", () => {
  it("reads a plain 180-day lock-up with the shares, not the Rule 701 holding period", () => {
    const t = parseLockup(SIMPLE_424B4);
    assert.equal(t.prospectusDate, "2026-03-03");
    // Day 180 after 2026-03-03 is Sunday 2026-08-30: the next session, 2026-08-31.
    assert.deepEqual(t.tiers.map((x) => [x.days, x.dayN, x.date, x.firstSale]), [[180, "2026-08-30", "2026-08-31", "2026-09-01"]]);
    assert.equal(t.shares, 41_250_000);
    assert.deepEqual(t.releases, []);
    assert.ok(t.conditions.some((c) => /underwriters can release/.test(c)));
  });
  it("reads staggered releases, tiers and the trading-day rule (the Anthropic shape)", () => {
    const t = parseLockup(STAGGERED);
    assert.equal(t.prospectusDate, "2026-11-18");
    // Day 27 after November 18, 2026 is Tuesday December 15.
    assert.deepEqual(t.releases.map((r) => [r.days, r.date, r.pcts]), [
      [27, "2026-12-15", [6]],
      [48, "2027-01-05", [6]],
      [62, "2027-01-19", [7]],
      [76, "2027-02-02", [7]],
    ]);
    assert.deepEqual(t.tiers.map((x) => [x.days, x.date]), [[180, "2027-05-17"], [365, "2027-11-18"]]);
    assert.ok(t.conditions.some((c) => /earnings release/.test(c)));
    const ev = lockupEvents(t, { ticker: "ANT", company: "Anthropic, PBC", cik: "2130357", form: "424B4", filed: "2026-11-19", accession: "0001628280-26-074944", url: "https://www.sec.gov/x" });
    const dec15 = ev.find((e) => e.date === "2026-12-15")!;
    assert.equal(dec15.title, "ANT lock-up early release (day 27, up to 6%)");
    assert.equal(dec15.status, "confirmed");
    assert.ok(ev.some((e) => e.title === "ANT lock-up expires (180 days)" && e.date === "2027-05-17"));
  });
  it("moves a tier on a weekend to the session before when the prospectus says so", () => {
    // Day 180 after 2026-03-02 is Saturday 2026-08-29.
    const t = parseLockup(STAGGERED.replace("November 18, 2026", "March 2, 2026"));
    assert.equal(t.tiers[0]!.dayN, "2026-08-29");
    assert.equal(t.tiers[0]!.date, "2026-08-28");
  });
  it("needs the prospectus date", () => {
    assert.equal(prospectusDate("no date here"), null);
    assert.deepEqual(parseLockup("lock-up for 180 days after the date of this prospectus").tiers, []);
  });
});

describe("events, scope and the collection", () => {
  it("sorts by date, timed first, then type", () => {
    const a = blsEvents(parseBlsIcs(BLS_ICS))[0]!;
    const b = opexEvents("2026-12-04", "2026-12-04", true)[0]!;
    assert.deepEqual([b, a].sort(compareEvents).map((x) => x.type), ["macro", "opex"]);
  });
  it("marks a disputed earnings date estimated", () => {
    const e = earningsEvent({ ticker: "MRVL", date: "2026-12-01", time: "after_close", status: "confirmed", conflict: true, source: "yahoo" });
    assert.equal(e.status, "estimated");
    assert.equal(e.title, "MRVL earnings (AMC)");
    assert.equal(earningsEvent({ ticker: "DG", date: "2026-12-03", time: "before_open", status: "confirmed", conflict: false, source: "nasdaq" }).status, "confirmed");
  });
  it("scopes earnings and dividends to the S&P 500 plus asked tickers, FDA to every company", () => {
    assert.ok(sp500().has("AAPL") && sp500().has("BRK-B"));
    assert.equal(inScope("dividend", "AAPL", new Set()), true);
    assert.equal(inScope("dividend", "ACNB", new Set()), false);
    assert.equal(inScope("fda", "COGT", new Set(["COGT"])), true);
    assert.equal(inScope("fda", "COGT", new Set()), true);
    assert.equal(inScope("lockup", "ANT", new Set()), true);
    assert.equal(inScope("macro", null, new Set()), true);
  });
  it("collects per type with a report; index changes come from the news passed in", async () => {
    const r = await collectCalendar({ types: ["opex", "index"], today: "2026-12-01", until: "2026-12-31", news: [] });
    assert.ok(r.events.length && r.events.every((e) => e.type === "opex" && e.date <= "2026-12-31"));
    assert.deepEqual(r.reports.map((x) => [x.type, x.problems.length]), [["opex", 0], ["index", 0]]);
    const none = await collectCalendar({ types: ["index"], today: "2026-12-01" });
    assert.deepEqual(none.reports[0]!.problems, ["index: no news passed in"]);
    const item = { id: 1, headline: "Rates hold", summary: "S&P 500 companies join the rally", publishedAt: "2026-12-01T00:00:00Z", symbols: [], url: "" };
    assert.equal(indexChanges([item]).counts.news, 0);
  });
  it("reads EDGAR full-text hits with the ticker", () => {
    const r = eftsHits({ hits: { total: { value: 1 }, hits: [{ _id: "0001193125-26-449926:cogt-ex99_1.htm", _source: { ciks: ["0001622229"], display_names: ["Cogent Biosciences, Inc.  (COGT)  (CIK 0001622229)"], file_date: "2026-11-05", form: "8-K", sics: ["2834"] } }, { _id: "x:y", _source: { ciks: ["1"], display_names: ["BRISTOL MYERS SQUIBB CO  (BMY, CELG-RI)  (CIK 0000014272)"] } }] } });
    assert.deepEqual(r.hits.map((h) => [h.accession, h.file, h.ticker, h.company]), [
      ["0001193125-26-449926", "cogt-ex99_1.htm", "COGT", "Cogent Biosciences, Inc."],
      ["x", "y", "BMY", "BRISTOL MYERS SQUIBB CO"],
    ]);
  });
});
