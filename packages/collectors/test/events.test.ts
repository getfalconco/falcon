// The event catcher: rules, item parsing, dates, prices, news and the fresh flag. Saved filing excerpts, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { dropWithoutReading, judge, type Filing } from "../src/analysis/events/judge.ts";
import { parseLateFeed, parseLateIndex } from "../src/analysis/events/late.ts";
import { BENZINGA_LAG_S, checkNews } from "../src/analysis/events/news.ts";
import { officerChange } from "../src/analysis/events/officer.ts";
import { judgeOffering, prospectusDate } from "../src/analysis/events/offering.ts";
import { movedLittle, priceMove, type Close } from "../src/analysis/events/prices.ts";
import { ITEM_RULES, PHRASE_RULES } from "../src/analysis/events/rules.ts";
import { collectEvents, isFresh, sizeGroup } from "../src/analysis/events/run.ts";
import { evidence, firstDate, itemSections, itemText, splitSentences } from "../src/analysis/events/text.ts";
import { nyseSessions } from "../src/shared/abnormal.ts";
import { htmlBlocks, itemNumber, ITEM_WORDS } from "../src/shared/edgar.ts";
import { BENZINGA_DATETIME_LAG_S } from "../src/sources/news/collect.ts";

const sample = (name: string) => fs.readFileSync(new URL(`./samples/events/${name}`, import.meta.url), "utf8");
const filing = (over: Partial<Filing>): Filing => ({ accession: "0000000001-26-000001", symbols: ["ACME"], company: "Acme Corp", form: "8-K", items: ["8.01"], headline: "", url: "https://www.sec.gov/x", documents: [{ type: "8-K", description: "", url: "https://www.sec.gov/Archives/edgar/data/1/2/a.htm" }], publishedAt: "2026-12-16T21:30:00.000Z", ...over });
const eightK = (...paras: string[]) => `<html><body><p>Date of Report (Date of earliest event reported): December 15, 2026</p>${paras.map((p) => `<p>${p}</p>`).join("")}<p>SIGNATURES</p><p>Item 9.99 after the signature</p></body></html>`;

/* ---------------------------------------------------------------- the table */

test("the table covers every item EDGAR names, once, and EDGAR's own titles lead to the same numbers", () => {
  const items = ITEM_RULES.map((r) => r.item);
  assert.equal(new Set(items).size, items.length);
  for (const known of Object.keys(ITEM_WORDS)) assert.ok(items.includes(known), known);
  for (const r of ITEM_RULES) if (!r.item.startsWith("6.")) assert.equal(itemNumber(r.title), r.item, r.title);
});

test("the owner's list: strong and medium items", () => {
  const of = (o: string) => ITEM_RULES.filter((r) => r.outcome === o).map((r) => r.item);
  assert.deepEqual(of("strong"), ["1.02", "1.03", "1.05", "2.04", "2.05", "2.06", "3.01", "4.02"]);
  assert.deepEqual(of("medium"), ["1.01", "2.01", "3.02", "4.01", "5.01"]);
  assert.deepEqual([of("earnings"), of("officer"), of("phrases")], [["2.02"], ["5.02"], ["7.01", "8.01"]]);
});

test("every phrase matches its own examples and not its counterexamples", () => {
  for (const p of PHRASE_RULES) {
    const hit = (s: string) => p.match.test(s) && !p.not?.test(s);
    assert.ok(p.yes.length && p.no.length, p.id);
    for (const s of p.yes) assert.ok(hit(s), `${p.id} should match: ${s}`);
    for (const s of p.no) assert.ok(!hit(s), `${p.id} should not match: ${s}`);
  }
});

/* ---------------------------------------------------------------- items and text */

test("a real filing with two items (Cable One): both are read, the evidence is word for word", () => {
  const html = sample("cabo-8k.htm");
  const s = itemSections(htmlBlocks(html));
  assert.deepEqual([...s.keys()], ["2.04", "3.01"]);
  const d = judge(filing({ symbols: ["CABO"], company: "Cable One, Inc.", items: ["2.04", "3.01"] }), 4841, html);
  assert.ok(d.kept);
  assert.deepEqual(d.matches.map((m) => [m.rule, m.strength]), [["item 2.04", "strong"], ["item 3.01", "strong"]]);
  assert.deepEqual(d.happened, { date: "2026-12-23", basis: "date of earliest event on the 8-K cover" });
  assert.match(d.matches[1]!.evidence!, /^On December 23, 2026, the NYSE notified the Company that it has determined to commence proceedings to delist/);
  const all = htmlBlocks(html).join(" ");
  for (const m of d.matches) assert.ok(all.includes(m.evidence!));
});

test("items: headings in odd shapes, a pointer to another item, and nothing past the signatures", () => {
  const b = htmlBlocks(eightK("ITEM 1.01 Entry into a Material Definitive Agreement.", "On December 15, 2026, Acme entered into a purchase agreement with Beta LLC for its mines in Nevada.", "Section 3 - Securities Item 3.02. Unregistered Sales of Equity Securities.", "The information set forth in Item 1.01 is incorporated by reference into this Item 3.02."));
  const s = itemSections(b);
  assert.deepEqual([...s.keys()], ["1.01", "3.02"]);
  assert.match(evidence(itemText(s, "3.02", "Unregistered Sales of Equity Securities"), /sold/)!, /^On December 15, 2026, Acme entered/);
});

test("sentences are not cut at abbreviations", () => {
  assert.deepEqual(splitSentences("Acme, Inc. (the “Company”) signed with Beta Corp. of the U.S. Department on Dec. 3. It paid $1.5 million."), ["Acme, Inc. (the “Company”) signed with Beta Corp. of the U.S. Department on Dec. 3.", "It paid $1.5 million."]);
});

test("dates in the filing's words, and none for an impossible one", () => {
  assert.equal(firstDate("December 9, 2026"), "2026-12-09");
  assert.equal(firstDate("Dec. 9th, 2026"), "2026-12-09");
  assert.equal(firstDate("12/9/2026"), "2026-12-09");
  assert.equal(firstDate("February 30, 2026"), null);
});

/* ---------------------------------------------------------------- what stays and what goes */

test("results go to their own group, with a stronger item ahead of them", () => {
  const text = eightK("Item 2.02 Results of Operations and Financial Condition.", "On December 15, 2026, Acme issued a press release announcing its results for the quarter ended October 31, 2026.", "Item 2.05 Costs Associated with Exit or Disposal Activities.", "On December 14, 2026, the board approved a plan to reduce the workforce by about 20%.");
  const only = judge(filing({ items: ["2.02", "9.01"] }), null, text);
  assert.ok(only.kept && only.matches[0]!.strength === "earnings");
  const both = judge(filing({ items: ["2.02", "2.05", "9.01"] }), null, text);
  assert.ok(both.kept);
  assert.deepEqual(both.matches.map((m) => m.strength), ["strong", "earnings"]);
});

test("8.01: a phrase, or unsorted; never a guess", () => {
  const go = (p: string) => judge(filing({ items: ["8.01"] }), null, eightK("Item 8.01 Other Events.", p));
  const buyback = go("On December 15, 2026, the board of Acme authorized a new $500 million share repurchase program.");
  assert.ok(buyback.kept && buyback.matches[0]!.rule === "8.01 phrase: buyback");
  const other = go("On December 15, 2026, Acme opened a visitor center next to its headquarters in Ohio.");
  assert.ok(other.kept && other.matches[0]!.strength === "unsorted");
  const unread = judge(filing({ items: ["8.01"] }), null, null);
  assert.ok(unread.kept && unread.matches[0]!.strength === "unsorted" && unread.matches[0]!.evidence === null);
});

test("funds, shells, asset-backed trusts and routine items are left out", () => {
  assert.match(dropWithoutReading(filing({ items: ["1.01"] }), 6770)!, /^Shell/);
  assert.match(dropWithoutReading(filing({ items: ["1.01"] }), 6189)!, /^Asset-backed/);
  assert.match(dropWithoutReading(filing({ company: "Example Bitcoin ETF", items: ["8.01"] }), null)!, /^Fund/);
  assert.match(dropWithoutReading(filing({ items: ["5.07", "9.01"] }), 3571)!, /^Routine: 5.07 vote results/);
  assert.equal(dropWithoutReading(filing({ items: ["2.01", "5.06"] }), 6770), null, "a shell that just became a company stays");
  const spac = eightK("Units, each consisting of one Class A ordinary share and one-half of one warrant", "Item 1.01 Entry into a Material Definitive Agreement.", "The Company extended the date to complete its initial business combination; the sponsor deposited $100,000 into the trust account.");
  assert.deepEqual(judge(filing({ company: "Newname Ltd", items: ["1.01"] }), null, spac), { kept: false, reason: "Shell company (blank check)." });
  assert.equal(judge(filing({ items: ["2.02"] }), null, eightK("Commission File Number: 814-00663", "Item 2.02 Results.")).kept, false, "a business development company is a fund");
});

test("5.02: CEO or CFO only, interim and co-CEO included, the unclear is uncertain", () => {
  const v = (s: string) => officerChange([s]).verdict;
  assert.equal(v("On December 15, 2026, Acme announced that it has appointed Jane Roe, age 41, as Chief Financial Officer."), "change");
  assert.equal(v("On December 17, 2026, Bradley Heine, Chief Financial Officer of Alico, Inc., notified the Company of his intent to resign from his position."), "change");
  assert.equal(v("The board appointed Jane Roe as interim Chief Executive Officer, effective immediately."), "change");
  assert.equal(v("John Doe will step down as Co-Chief Executive Officer on March 1, 2027."), "change");
  assert.equal(v("The board appointed Ann Poe as Chief Operating Officer, reporting to the Chief Executive Officer."), "other");
  assert.equal(v("On December 17, 2026, Sam Lee was elected to the board of directors."), "other");
  assert.equal(v("The committee approved bonuses for its named executive officers, including the Chief Executive Officer."), "pay");
  assert.notEqual(v("Mr. Poe, the new general counsel, previously served as Chief Financial Officer of Beta Corp."), "change");
  assert.equal(v("Upon the appointment of a permanent Chief Executive Officer, Mr. Hilmer will become Executive Vice Chairman."), "uncertain");
});

test("offerings: new shares stay; debt, resales, at-the-market programs and supplements go", () => {
  const kind = (...b: string[]) => judgeOffering("424B5", b).kind;
  assert.equal(kind("PROSPECTUS SUPPLEMENT", "We are offering 1,500,000 shares of our common stock, par value $0.001 per share, at $4.00 per share."), "offering");
  assert.equal(kind("$500,000,000", "5.250% Senior Notes due 2036", "We are offering $500,000,000 of our senior notes."), "drop");
  assert.equal(kind("28,708,379 Shares of Common Stock", "This prospectus relates to the resale by the selling stockholders of our common stock."), "drop");
  assert.equal(kind("Up to $80,000,000 of Common Stock", "We have entered into a sales agreement with Aegis Capital Corp. relating to shares of our common stock offered by this prospectus supplement."), "drop");
  assert.equal(kind("PROSPECTUS SUPPLEMENT NO. 4", "This supplement updates the prospectus on our common stock."), "drop");
});

test("a prospectus is dated by itself, not by the older base prospectus printed with it", () => {
  const cover = ["(To Prospectus dated September 4, 2026)", "Prospectus Dated September 4, 2026", "December 14, 2026"];
  assert.equal(prospectusDate(cover, "2026-11-14"), "2026-12-14");
  assert.equal(prospectusDate(cover.slice(0, 2), "2026-11-14"), null);
  assert.equal(prospectusDate(["SUBJECT TO COMPLETION, DATED DECEMBER 16, 2026"], "2026-11-16"), "2026-12-16");
});

test("saved filings: an amendment that only attaches agreements, a CFO who resigns, a bank loan, a share offering", () => {
  const text = (name: string) => htmlBlocks(sample(name)).join(" ");
  assert.deepEqual(judge(filing({ company: "JUPITER NEUROSCIENCES, INC.", form: "8-K/A", items: ["1.01", "5.02", "5.03", "9.01"] }), 2834, sample("juns-8ka.htm")), { kept: false, reason: "Amendment that only adds copies of agreements." });
  const cfo = judge(filing({ company: "ALICO, INC.", items: ["5.02"], publishedAt: "2026-12-22T21:30:00.000Z" }), 100, sample("alco-8k.htm"));
  assert.ok(cfo.kept);
  assert.deepEqual([cfo.matches[0]!.type, cfo.matches[0]!.strength, cfo.happened], ["CEO or CFO change", "medium", { date: "2026-12-17", basis: "date in the quoted sentence" }]);
  assert.ok(text("alco-8k.htm").includes(cfo.matches[0]!.evidence!));
  assert.deepEqual(judge(filing({ company: "Otter Tail Corp", items: ["1.01", "2.03", "9.01"] }), 4911, sample("ottr-8k.htm")), { kept: false, reason: "Routine: 1.01 bank loan or notes." });
  const offer = judge(filing({ company: "EZGO Technologies Ltd.", form: "424B5", items: [] }), 3751, sample("ezgo-424b5.htm"));
  assert.ok(offer.kept && offer.matches[0]!.type === "share offering" && text("ezgo-424b5.htm").includes(offer.matches[0]!.evidence!));
});

test("an amendment with a new fact stays; one with only a deal's financial statements goes", () => {
  const go = (items: string[], ...p: string[]) => judge(filing({ form: "8-K/A", items }), null, eightK(...p));
  const fact = go(["4.02"], "Item 4.02 Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review.", "On December 15, 2026, the committee concluded that the statements for 2025 should also no longer be relied upon.");
  assert.ok(fact.kept && fact.matches[0]!.strength === "strong");
  assert.equal(go(["2.01", "9.01"], "This Amendment No. 1 amends the report of October 3, 2026 to include the financial statements required by Item 9.01.", "Item 2.01 Completion of Acquisition or Disposition of Assets.", "The deal closed on October 1, 2026.").kept, false);
});

test("a table of contents before the items does not end the reading", () => {
  const b = htmlBlocks(eightK("Item 2.02 Results of Operations and Financial Condition", "Signatures", "Exhibits", "Item 2.02 Results of Operations and Financial Condition", "On December 15, 2026, Acme issued a press release announcing its results for the quarter."));
  assert.match(evidence(itemText(itemSections(b), "2.02", "Results of Operations and Financial Condition"))!, /^On December 15/);
});

test("several items: the event is the most telling one, dated by its own sentence", () => {
  const d = judge(filing({ items: ["1.01", "2.01", "9.01"], publishedAt: "2026-12-16T21:30:00.000Z" }), null, eightK("Item 1.01 Entry into a Material Definitive Agreement.", "On December 11, 2026, Acme entered into a transition services agreement with Beta Corp.", "Item 2.01 Completion of Acquisition or Disposition of Assets.", "On December 16, 2026, Acme completed its previously announced acquisition of Beta Corp. for $915 million."));
  assert.ok(d.kept);
  assert.deepEqual(d.matches.map((m) => m.type), ["deal closed", "material agreement"]);
  assert.deepEqual(d.happened, { date: "2026-12-16", basis: "date in the quoted sentence" });
});

test("a loan is left out, unless it shows trouble or the company announced it", () => {
  const go = (items: string[], p: string) => judge(filing({ items }), null, eightK("Item 1.01 Entry into a Material Definitive Agreement.", p));
  const loan = "On December 15, 2026, Acme entered into an amended credit agreement with its banks that moves the maturity to 2031.";
  assert.equal(go(["1.01", "2.03"], loan).kept, false);
  assert.equal(go(["1.01", "7.01"], loan).kept, true);
  assert.equal(go(["1.01"], "On December 15, 2026, Acme entered into a forbearance agreement under its credit agreement.").kept, true);
});

test("a first notice for a price under $1 is medium, a delisting decision strong", () => {
  const go = (p: string) => { const d = judge(filing({ items: ["3.01"] }), null, eightK("Item 3.01 Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing.", p)); return d.kept ? [d.matches[0]!.type, d.matches[0]!.strength] : null; };
  assert.deepEqual(go("On December 15, 2026, Nasdaq notified Acme that it no longer meets the minimum bid price requirement and has 180 days to comply."), ["price under $1 notice", "medium"]);
  assert.deepEqual(go("On December 15, 2026, Acme received a staff determination to delist its shares under the minimum bid price requirement."), ["listing notice", "strong"]);
  const later = " If it does not comply by then, it may get a second period if it meets the requirement for market value of publicly held shares; otherwise it may appeal a delisting determination to a Hearings Panel.";
  assert.deepEqual(go("On December 15, 2026, Nasdaq notified Acme that it no longer meets the minimum bid price requirement." + later), ["price under $1 notice", "medium"]);
  assert.deepEqual(go("On December 15, 2026, Nasdaq notified Acme that it fails the minimum bid price requirement and is not eligible for a compliance period after its reverse split." + later), ["listing notice", "strong"]);
});

test("a buyback under 3% of the company's value is left out; with no known value it stays", () => {
  const go = (cap: number | null) => judge(filing({ items: ["8.01"] }), null, eightK("Item 8.01 Other Events.", "On December 15, 2026, the board of Acme authorized a new $5 million share repurchase program."), null, cap).kept;
  assert.deepEqual([go(0.2), go(0.1), go(null)], [false, true, true]);
});

test("6-K: kept for a phrase, a CEO or CFO change or results, else left out", () => {
  const go = (...p: string[]) => judge(filing({ form: "6-K", items: [] }), null, `<html><body><p>Form 20-F Form 40-F</p>${p.map((x) => `<p>${x}</p>`).join("")}<p>SIGNATURES</p></body></html>`);
  const cfo = go("On December 11, 2026, Mr. Ji resigned as the Chief Financial Officer of Acme Ltd.");
  assert.ok(cfo.kept && cfo.matches[0]!.rule === "6-K officer");
  assert.deepEqual(cfo.happened, { date: "2026-12-11", basis: "first date in the report" });
  const results = go("Acme Announces Third Quarter 2026 Financial Results");
  assert.ok(results.kept && results.matches[0]!.strength === "earnings");
  assert.equal(go("Acme to Announce Third Quarter 2026 Financial Results on January 5").kept, false);
  assert.equal(go("On December 14, 2026, Acme purchased 30,000 of its own shares.").kept, false);
});

/* ---------------------------------------------------------------- late filings */

test("a saved late notice (Maison Solutions): the reason in its own words and the day it was signed", () => {
  const d = judge(filing({ company: "Maison Solutions Inc.", form: "NT 10-Q", items: [] }), 5411, sample("mss-nt10q.htm"));
  assert.ok(d.kept);
  assert.deepEqual([d.matches[0]!.strength, d.happened], ["strong", { date: "2026-12-15", basis: "date signed on the notice" }]);
  assert.match(d.matches[0]!.evidence!, /^Maison Solutions Inc\. .*unable to timely file/);
});

test("late notices are found in the daily index and in the feed", () => {
  const line = "NT 10-Q          Acme Corp                                                     1234567     20261215    edgar/data/1234567/0001234567-26-000011.txt";
  assert.deepEqual(parseLateIndex(`${line}\n${line.replace("NT 10-Q ", "NT 20-F ")}`), [{ form: "NT 10-Q", cik: "1234567", accession: "0001234567-26-000011" }]);
  const xml = `<entry><title>NT 10-K - Acme Corp (0001234567) (Filer)</title><id>urn:tag:sec.gov,2008:accession-number=0001234567-26-000012</id></entry>`;
  assert.deepEqual(parseLateFeed(xml), [{ form: "NT 10-K", cik: "1234567", accession: "0001234567-26-000012" }]);
});

/* ---------------------------------------------------------------- prices */

/** Closes for every session of a span: 100, with one jump. */
const closes = (from: string, to: string, jumpOn = "", jump = 1): Close[] => { let c = 100; return nyseSessions(from, to).map((date, i) => ({ date, close: (c *= date === jumpOn ? jump : i % 2 ? 1.01 : 1 / 1.01) })); };

test("price move: five sessions before the filing's New York day to the last close at the time of the check", () => {
  const bars = closes("2026-07-01", "2026-12-24", "2026-12-17", 1.1);
  // 01:30 UTC on the 17th is still the evening of the 16th in New York.
  const p = priceMove(bars, Date.parse("2026-12-17T01:30:00Z"), Date.parse("2026-12-17T21:00:01Z"))!;
  assert.deepEqual([p.fromDate, p.toDate, p.sessions], ["2026-12-09", "2026-12-17", 6]);
  // One second before the close of the 17th, the last close is the 16th's.
  assert.equal(priceMove(bars, Date.parse("2026-12-17T01:30:00Z"), Date.parse("2026-12-17T20:59:59Z"))!.toDate, "2026-12-16");
  // Filed on a Saturday: the session is Monday, five sessions back is the Monday before.
  assert.equal(priceMove(bars, Date.parse("2026-12-19T15:00:00Z"), Date.parse("2026-12-21T22:00:00Z"))!.fromDate, "2026-12-14");
  assert.ok(p.normalMove! > 0);
});

test("the normal move only uses closes from before the filing", () => {
  const at = Date.parse("2026-12-17T14:00:00Z");
  const a = priceMove(closes("2026-07-01", "2026-12-18"), at, Date.parse("2026-12-18T22:00:00Z"))!;
  const b = priceMove(closes("2026-07-01", "2026-12-18", "2026-12-17", 3), at, Date.parse("2026-12-18T22:00:00Z"))!;
  assert.equal(a.normalMove, b.normalMove);
  assert.notEqual(a.move, b.move);
});

test("missing prices are null, and too little history has no normal move", () => {
  const at = Date.parse("2026-12-17T14:00:00Z");
  const now = Date.parse("2026-12-18T22:00:00Z");
  assert.equal(priceMove([], at, now), null);
  const bars = closes("2026-07-01", "2026-12-18");
  assert.equal(priceMove(bars.filter((b) => b.date !== "2026-12-10"), at, now), null, "no close five sessions before");
  assert.equal(priceMove(bars.filter((b) => b.date !== "2026-12-18"), at, now), null, "halted: no last close");
  const young = priceMove(closes("2026-11-20", "2026-12-18"), at, now)!;
  assert.equal(young.normalMove, null);
  assert.equal(movedLittle(young), null);
});

/* ---------------------------------------------------------------- news and fresh */

test("news: the window, the company's own name, clickbait, and Benzinga's clock", () => {
  assert.equal(BENZINGA_LAG_S, BENZINGA_DATETIME_LAG_S);
  const at = (iso: string) => Date.parse(iso) / 1000;
  const q = { ticker: "ACME", company: "Acme Robotics Inc", fromDate: "2026-12-15", toMs: Date.parse("2026-12-17T21:30:00Z"), checkedAtMs: Date.parse("2026-12-26T12:00:00Z") };
  const go = (headline: string, datetime: number, source = "Yahoo") => checkNews([{ id: 1, headline, datetime, source, url: "u", summary: "" }], q);
  assert.equal(go("Acme Robotics cuts a fifth of its staff", at("2026-12-16T12:00:00Z")).status, "found");
  assert.equal(go("Acme Robotics cuts a fifth of its staff", at("2026-12-15T04:59:00Z")).status, "not found in scanned sources", "before New York midnight of the event date");
  assert.equal(go("Acme Robotics cuts a fifth of its staff", at("2026-12-17T22:00:00Z")).status, "not found in scanned sources", "after the check");
  assert.equal(go("Stocks fall as yields rise", at("2026-12-16T12:00:00Z")).status, "not found in scanned sources");
  assert.equal(go("Acme Robotics cuts a fifth of its staff", at("2026-12-17T18:00:00Z"), "Benzinga").status, "not found in scanned sources", "really 22:00");
  const none = checkNews([], q);
  assert.deepEqual([none.status, none.from, none.to, none.checkedAt], ["not found in scanned sources", "2026-12-15T05:00:00.000Z", "2026-12-17T21:30:00.000Z", "2026-12-26T12:00:00.000Z"]);
});

test("fresh: strong or medium, news looked for and not found, a small move; anything missing is not fresh", () => {
  const none = { status: "not found in scanned sources" as const };
  const small = { move: 0.05, normalMove: 0.04 };
  assert.equal(isFresh("strong", none, small), true);
  assert.equal(isFresh("medium", none, { move: -0.05, normalMove: 0.04 }), true);
  assert.equal(isFresh("medium", none, { move: -0.06, normalMove: 0.04 }), false, "1.5 normal moves is not less than 1.5");
  assert.equal(isFresh("earnings", none, small), false);
  assert.equal(isFresh("unsorted", none, small), false);
  assert.equal(isFresh("strong", { status: "found" }, small), false);
  assert.equal(isFresh("strong", { status: "not checked" }, small), false);
  assert.equal(isFresh("strong", none, null), false);
  assert.equal(isFresh("strong", none, { move: 0, normalMove: null }), false);
});

test("size groups", () => {
  assert.deepEqual([null, 0, 1.9, 2, 9.9, 10].map(sizeGroup), ["unknown", "small", "small", "mid", "mid", "large"]);
});

test("a whole run: amendment marked, times told apart, news from the event date, dropped rows with a reason", async () => {
  const doc = eightK("Item 4.02 Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review.", "On December 15, 2026, the audit committee concluded that the statements for the quarter ended June 30, 2026 should no longer be relied upon.");
  const asked: unknown[] = [];
  const r = await collectEvents({
    filings: [filing({ form: "8-K/A", items: ["4.02"] }), filing({ accession: "0000000001-26-000002", items: ["5.07"] }), filing({ accession: "0000000001-26-000003", items: ["4.02"], seenAt: "2026-12-16T21:31:00.000Z" })],
    get: async () => doc,
    closes: async () => closes("2026-07-01", "2026-12-18"),
    news: async (...a) => (asked.push(a), []),
    asKnownHours: 24,
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  });
  assert.equal(r.events.length, 2);
  const [a, b] = r.events as [(typeof r.events)[0], (typeof r.events)[0]];
  assert.deepEqual([a.amendment, a.strength, a.happened.date, a.acceptedAt, a.seenAt, a.seenBasis, a.judgedAsOf], [true, "strong", "2026-12-15", "2026-12-16T21:30:00.000Z", "2026-12-26T12:00:00.000Z", "time of this run", "2026-12-17T21:30:00.000Z"]);
  assert.deepEqual([b.amendment, b.seenAt, b.seenBasis], [false, "2026-12-16T21:31:00.000Z", "given with the filing"]);
  assert.deepEqual(asked[0], ["ACME", "2026-12-15", Date.parse("2026-12-17T21:30:00.000Z")]);
  assert.equal(a.price!.toDate, "2026-12-17");
  assert.deepEqual(r.dropped.map((d) => d.reason), ["Routine: 5.07 vote results."]);
  const blind = await collectEvents({ filings: [filing({ items: ["4.02"] })], get: async () => doc, closes: async () => [], now: () => Date.parse("2026-12-26T12:00:00Z") });
  assert.deepEqual([blind.events[0]!.news.status, blind.events[0]!.price, blind.events[0]!.fresh], ["not checked", null, false]);
});
