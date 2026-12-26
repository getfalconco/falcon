// Numeric source citations: markup, number matching (Turkish and English formats), uncited numbers, stable ids.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dataNumbers, parseShown, readDigits, STORED_CUT, sameNumber, verifyCitation, type SourceEntry } from "../src/analysis/process/citations.ts";

const shown = (s: string) => {
  const x = parseShown(s);
  assert.ok(x, `parses ${s}`);
  return x;
};

test("readDigits: decimal comma, decimal point, grouped thousands, ambiguous groups", () => {
  assert.deepEqual(readDigits("58,9"), [{ v: 58.9, decimals: 1 }]);
  assert.deepEqual(readDigits("58.9"), [{ v: 58.9, decimals: 1 }]);
  assert.deepEqual(readDigits("1.234,56"), [{ v: 1234.56, decimals: 2 }]);
  assert.deepEqual(readDigits("1,234.56"), [{ v: 1234.56, decimals: 2 }]);
  assert.deepEqual(readDigits("1,234,567"), [{ v: 1234567, decimals: 0 }]);
  assert.deepEqual(readDigits("1,234"), [
    { v: 1234, decimals: 0 },
    { v: 1.234, decimals: 3 },
  ]);
  assert.deepEqual(readDigits("0,123"), [{ v: 0.123, decimals: 3 }]);
});

test("Turkish and English figures match their raw values at the shown precision", () => {
  // Percent written before the number (Turkish) or after; raw as a percent or a fraction.
  assert.ok(sameNumber(58.94, shown("%58,9")));
  assert.ok(sameNumber(0.5894, shown("%58,9")));
  assert.ok(sameNumber(58.94, shown("58.9%")));
  assert.ok(!sameNumber(59.2, shown("%58,9")));
  // Scale words: mlr / milyar / B / bn.
  assert.ok(sameNumber(1_234_000_000, shown("$1,2 mlr")));
  assert.ok(sameNumber(94_930_000_000, shown("94,9 milyar $")));
  assert.ok(sameNumber(1_234_000_000, shown("$1.2B")));
  assert.ok(!sameNumber(1_334_000_000, shown("$1,2 mlr")));
  // Raw already in the scaled unit.
  assert.ok(sameNumber(1.2, shown("$1,2 mlr")));
  // Percentage points, a fraction difference or points.
  assert.ok(sameNumber(-0.008, shown("-0,8 puan")));
  assert.ok(sameNumber(-0.8, shown("-0,8 puan")));
  assert.ok(!sameNumber(0.8, shown("-0,8 puan")), "an explicit sign must agree");
  // No sign written (direction in words): the size matches.
  assert.ok(sameNumber(-3.4, shown("%3,4")));
  // Unicode minus, multiples, plain decimals, grouped thousands.
  assert.ok(sameNumber(-12.31, shown("−12,3%")));
  assert.ok(sameNumber(2.48, shown("2,5x")));
  assert.ok(sameNumber(0.82, shown("0,82")));
  assert.ok(sameNumber(1_234_567, shown("1.234.567")));
  assert.ok(sameNumber(1234.4, shown("1,234")), "ambiguous: thousands");
  assert.ok(sameNumber(1.234, shown("1,234")), "ambiguous: decimals");
  assert.ok(sameNumber(271.49, shown("$271,49")));
  assert.ok(sameNumber(0.0005, shown("5 bps")));
});

const entry = (data: unknown, over: Partial<SourceEntry> = {}): SourceEntry => ({ id: "t2", name: "falcon_options", input: { ticker: "NVDA" }, ok: true, data, source: { label: "OPRA via Databento" }, cmd: "/options NVDA", ...over });

test("verifyCitation: field match, value elsewhere, mismatch, unresolved, failed tool", () => {
  const e = entry({ ticker: "NVDA", atmIv30Pct: 58.94, ivStanding: { percentile: 72, rank: 64.2 }, impliedMove20: 0.081 });
  const ok = verifyCitation({ label: "%58,9", ref: "t2", field: "atmIv30Pct" }, e);
  assert.equal(ok.status, "verified");
  assert.equal(ok.path, "atmIv30Pct");
  assert.equal(ok.value, 58.94);
  assert.equal(ok.cmd, "/options NVDA");
  assert.ok(ok.excerpt?.includes("58.94"));
  // A nested field by its leaf name.
  assert.equal(verifyCitation({ label: "64,2", ref: "t2", field: "rank" }, e).path, "ivStanding.rank");
  // Wrong field name but the figure is in the result: verified with a note.
  // Case and separators do not matter in a field name.
  assert.equal(verifyCitation({ label: "%8,1", ref: "t2", field: "implied_move_20" }, e).note, undefined);
  const moved = verifyCitation({ label: "%8,1", ref: "t2", field: "month_move" }, e);
  assert.equal(moved.status, "verified");
  assert.equal(moved.path, "impliedMove20");
  assert.ok(moved.note);
  // A made-up figure.
  const bad = verifyCitation({ label: "%61,3", ref: "t2", field: "atmIv30Pct" }, e);
  assert.equal(bad.status, "mismatch");
  assert.equal(bad.value, 58.94);
  assert.match(bad.note ?? "", /58\.94/);
  assert.equal(verifyCitation({ label: "%58,9", ref: "t9" }, undefined).status, "unresolved");
  assert.equal(verifyCitation({ label: "%58,9", ref: "t2" }, entry({ error: "x" }, { ok: false })).status, "mismatch");
  // Too few digits to match anywhere by chance: unchecked without a field.
  assert.equal(verifyCitation({ label: "%2", ref: "t2" }, e).status, "unchecked");
});

test("verifyCitation: numbers inside strings and the audit's prose", () => {
  const audit = entry(
    [
      'Falcon\'s independent audit of this test. Evidence label shown to the member: "Thin evidence".',
      "Numbers shown in the results panel (benchmark: SPY).",
      "- HEADLINE, out-of-sample, 2023-06-01 to 2025-06-30: CAGR +12.3% vs SPY +10.1% (difference +2.2 pts a year); Sharpe 0.84 vs SPY 0.71; max drawdown -18.4% vs SPY -24.5%; closed trades 37; exposure 64%",
      "- In-sample, 2018-01-02 to 2023-05-31: CAGR +15.0% vs SPY +11.9% (difference +3.1 pts a year); Sharpe 1.02 vs SPY 0.66; max drawdown -21.0% vs SPY -33.7%; closed trades 88; exposure 70%",
    ].join("\n"),
    { id: "audit", name: "audit_run", cmd: "/audit_run" },
  );
  const oos = verifyCitation({ label: "%12,3", ref: "audit", field: "oos.cagr" }, audit);
  assert.equal(oos.status, "verified");
  assert.match(oos.excerpt ?? "", /out-of-sample/);
  assert.equal(verifyCitation({ label: "0,84", ref: "audit", field: "oos.sharpe" }, audit).status, "verified");
  assert.equal(verifyCitation({ label: "-%18,4", ref: "audit", field: "max_dd" }, audit).status, "verified");
  assert.equal(verifyCitation({ label: "+2,2 puan", ref: "audit", field: "oos.excess" }, audit).status, "verified");
  assert.equal(verifyCitation({ label: "%13,5", ref: "audit", field: "oos.cagr" }, audit).status, "mismatch");
  // A string value with a unit.
  assert.equal(verifyCitation({ label: "$1,2 mlr", ref: "t2" }, entry({ revenue: "$1.2B (TTM)" })).status, "verified");
});

test("dataNumbers: data-like figures only (not dates, years, counts, item numbers or code)", () => {
  const text = [
    "AAPL 2026-11-14 kapanışı $271,49; IV %58,9, 3 gün önce 14.11.2026 tarihli 10-K ve Item 2.02.",
    "Gelir 94,9 milyar $ oldu, 2,5x çarpan ve 1.234.567 adet; 2025 yılında 8 çeyrek.",
    "Kod: `x = 1.5` ve [%12,3](src:audit \"oos.cagr\") atlanır; saat 15:45.",
  ].join("\n");
  assert.deepEqual(
    dataNumbers(text).map((n) => n.text),
    ["$271,49", "%58,9", "94,9 milyar", "2,5x", "1.234.567"],
  );
});

test("an indexed field names its own row", () => {
  const e = entry({ revenue: { lastQuarters: [{ value: 114_477_000_000 }, { value: 143_756_000_000 }] } });
  const ok = verifyCitation({ label: "$143,8 mlr", ref: "t2", field: "revenue.lastQuarters.1.value" }, e);
  assert.equal(ok.status, "verified");
  assert.equal(ok.note, undefined);
  // The right figure under the wrong row: found elsewhere, with a note.
  const other = verifyCitation({ label: "$143,8 mlr", ref: "t2", field: "revenue.lastQuarters[0].value" }, e);
  assert.equal(other.path, "revenue.lastQuarters[1].value");
  assert.ok(other.note);
});

/* An 8-K read with get_news_article: the main document first (many numbers: dates, items, file numbers), then EX-99.1. */
const mainDoc = [
  "[8-K main document]",
  "",
  "Item 2.02 Results of Operations and Financial Condition.",
  ...Array.from({ length: 30 }, (_, i) => `On November ${(i % 28) + 1}, 2026, the Company (Commission File Number 001-3${8000 + i}, IRS Employer No. 83-${2530000 + i}) furnished item 9.01 exhibit 99.${(i % 3) + 1} at 12555 Northborough Drive, Suite 600, Houston, Texas 77067.`),
].join("\n");
const pressRelease = [
  "[EX-99.1 (Press release)]",
  "",
  "Microvast Reports Third Quarter 2026 Financial Results",
  "Revenues of $45.8 million compared to $123.3 million in Q3 2025, a decrease of 62.8%.",
  "A $9.3 million write-down of obsolete inventories reduced gross margin by 20.4 percentage points.",
  "Net loss of $76.8 million included $35.7 million of non-cash impairment charges; adjusted EBITDA was negative $60.8 million.",
  "Cash, cash equivalents and restricted cash were $124.4 million.",
  "Condensed Consolidated Statements of Operations (in thousands of U.S. dollars, except share and per share data)",
  "| | Three Months Ended September 30, | |",
  "| | 2026 | 2025 |",
  "| Revenues | 45,812 | 123,301 |",
  "| Impairment of long-lived assets | (35,712) | — |",
  "| Net loss | (76,791) | (1,512) |",
  "| Net loss per share | $ (0.24) | $ (0.00) |",
].join("\n");
const filing = (text: string) =>
  entry({ id: 812, kind: "filing", form: "8-K", url: "https://www.sec.gov/Archives/edgar/data/1760689/000162828026072310/0001628280-26-072310-index.htm", content: "full_text", chars: text.length, truncated: false, text }, { name: "get_news_article", cmd: "/news MVST" });

test("filing text: a figure only in EX-99.1, thousands of characters in, is verified", () => {
  const text = `${mainDoc}\n\n${pressRelease}`;
  assert.ok(text.indexOf("$35.7 million") > 4_000, "the press release figure sits past the main document");
  const e = filing(text);
  for (const label of ["$35.7M", "$35.7 million", "$9.3M", "$76.8M", "$60.8 million", "35,7 milyon $", "$124.4 million", "62.8%", "%20,4"]) {
    const c = verifyCitation({ label, ref: "t2", field: "text" }, e);
    assert.equal(c.status, "verified", `${label}: ${c.note ?? ""}`);
    assert.equal(c.path, "text");
    assert.equal(c.note, undefined);
  }
  const c = verifyCitation({ label: "$35.7M", ref: "t2", field: "text" }, e);
  // The card shows the figure as the press release writes it and the passage around it, not the start of the 8-K.
  assert.equal(c.value, "$35.7 million");
  assert.match(c.excerpt ?? "", /impairment charges/);
  assert.doesNotMatch(c.excerpt ?? "", /Item 2\.02/);
});

test("filing text: table figures in thousands match the scaled figure at its precision", () => {
  const e = filing(`${mainDoc}\n\n${pressRelease}`);
  // "35,712" under "(in thousands ...)" is $35.7 million; "(76,791)" is a net loss of $76.8 million.
  for (const label of ["$35.71M", "$45.81 million", "$76.79M", "$123.3 million", "$1.51M", "35,712", "$45,812"]) {
    const c = verifyCitation({ label, ref: "t2", field: "text" }, e);
    assert.equal(c.status, "verified", `${label}: ${c.note ?? ""}`);
  }
  assert.equal(verifyCitation({ label: "$35.71M", ref: "t2", field: "text" }, e).value, "35,712 (in thousands)");
  // The unit declared in one excerpt carries to the next one (filing_text returns a section per excerpt).
  const excerpts = entry({ url: "https://www.sec.gov/Archives/edgar/data/1/x/ex991.htm", excerpts: ["Condensed Consolidated Balance Sheets (in thousands)\n| Cash | 98,113 |", "| Restricted cash | 26,287 |\n| Total current assets | 412,904 |"], source: "SEC EDGAR archive" }, { name: "filing_text" });
  assert.equal(verifyCitation({ label: "$26.3 million", ref: "t2", field: "excerpts" }, excerpts).status, "verified");
  assert.equal(verifyCitation({ label: "$412.9M", ref: "t2", field: "excerpts" }, excerpts).status, "verified");
});

test("filing text: a wrong figure is still flagged, and nothing matches by chance", () => {
  const e = filing(`${mainDoc}\n\n${pressRelease}`);
  for (const label of ["$36.1 million", "$76.9M", "$35.8M", "$9.4 million", "$61.8M", "63.8%"]) {
    const c = verifyCitation({ label, ref: "t2", field: "text" }, e);
    assert.equal(c.status, "mismatch", label);
    assert.match(c.note ?? "", /is not in text/);
    // No dump of the 8-K's first lines as "the source's value".
    assert.equal(c.value, undefined);
  }
  // A bare "9.01" or a rate is not an amount: "$9.0M" and "$62.8M" are not in the text.
  assert.equal(verifyCitation({ label: "$9.01M", ref: "t2", field: "text" }, e).status, "mismatch");
  assert.equal(verifyCitation({ label: "$62.8 million", ref: "t2", field: "text" }, e).status, "mismatch");
  // Bare numbers outside a table declared in thousands are not scaled.
  assert.equal(verifyCitation({ label: "$45.8 billion", ref: "t2", field: "text" }, e).status, "mismatch");
});

test("a result stored cut short: a figure past the cut is not checked, one before it still is", () => {
  const full = JSON.stringify({ id: 812, kind: "filing", text: `${mainDoc}\n\n${pressRelease}` });
  const at = full.indexOf("Net loss of");
  const stored = `${full.slice(0, at)}${STORED_CUT}`;
  const e = entry(stored, { name: "get_news_article" });
  const past = verifyCitation({ label: "$76.8M", ref: "t2", field: "text" }, e);
  assert.equal(past.status, "unchecked");
  assert.match(past.note ?? "", /^Could not check/);
  assert.equal(verifyCitation({ label: "$9.3M", ref: "t2", field: "text" }, e).status, "verified");
  // A complete result has no such excuse.
  assert.equal(verifyCitation({ label: "$77.9M", ref: "t2", field: "text" }, filing(`${mainDoc}\n\n${pressRelease}`)).status, "mismatch");
});

/* filing_text's income statement, as an MVST reply cited it: a net loss of 35,741 under "in thousands". */
const statement = entry(
  {
    url: "https://www.sec.gov/Archives/edgar/data/1760689/000176068926000045/mvst-20260930.htm",
    excerpts: ["CONDENSED CONSOLIDATED STATEMENTS OF OPERATIONS\n(In thousands of U.S. dollars, except share and per share data)\n| | Three Months Ended September 30, | |\n| | 2026 | 2025 |\n| Revenues | 45,812 | 123,301 |\n| Gross profit | 9,204 | 45,107 |\n| Net loss | (35,741) | (1,512) |"],
    source: "SEC EDGAR archive",
  },
  { name: "filing_text", cmd: "/filing_text" },
);

test("a scaled figure matches the table's thousands at its precision", () => {
  const c = verifyCitation({ label: "$35.7M", ref: "t2", field: "excerpts" }, statement);
  assert.equal(c.status, "verified");
  assert.equal(c.value, "35,741 (in thousands)");
  assert.equal(verifyCitation({ label: "$9.2 million", ref: "t2", field: "excerpts" }, statement).status, "verified");
  assert.equal(verifyCitation({ label: "$35.8M", ref: "t2", field: "excerpts" }, statement).status, "mismatch");
});

/* Negatives: a sign, a minus, the word, or accounting parentheses. */
const ebitda = entry(
  {
    url: "https://www.sec.gov/Archives/edgar/data/1760689/000162828026072310/ex991.htm",
    excerpts: [
      "Net loss of $76.8 million included $35.7 million of non-cash impairment charges; revenues were $45.8 million.\nRECONCILIATION OF NET LOSS TO ADJUSTED EBITDA\n(in thousands)\n| | Three Months Ended September 30, | |\n| | 2026 | 2025 |\n| Net loss (GAAP) | (76,791) | (1,512) |\n| Adjusted EBITDA (non-GAAP) | (60,798) | 14,206 |",
    ],
    source: "SEC EDGAR archive",
  },
  { name: "filing_text", cmd: "/filing_text" },
);

test("negatives: a minus, a unicode minus, the word and accounting parentheses read as negative", () => {
  for (const [label, v] of [["-$60.8M", -60.8e6], ["−60.8", -60.8], ["negative $60.8 million", -60.8e6], ["$(60.8) million", -60.8e6], ["($0.24)", -0.24], ["(60,798)", -60798], ["eksi %2,5", -2.5]] as const) {
    const s = shown(label);
    assert.ok(s.signed, `${label} is signed`);
    assert.ok(s.values.some((x) => Math.abs(x.v - v) < 1e-9), `${label}: ${JSON.stringify(s.values)}`);
  }
  assert.equal(shown("$(60.8) million").cur, true);
  // "(2025)" is a year and "EBITDA(1)" a footnote mark, not negatives.
  assert.equal(shown("(2025)").signed, false);
  assert.equal(parseShown("EBITDA(1)"), null);
});

test("negatives: a negative citation verifies against the table's (60,798) in thousands", () => {
  for (const label of ["-$60.8M", "negative $60.8 million", "$(60.8) million", "−$60.8M", "-60,8 milyon $", "(60,798)"]) {
    const c = verifyCitation({ label, ref: "t2", field: "excerpts" }, ebitda);
    assert.equal(c.status, "verified", `${label}: ${c.note ?? ""}`);
  }
  assert.equal(verifyCitation({ label: "-$60.8M", ref: "t2", field: "excerpts" }, ebitda).value, "60,798 (in thousands)");
  // The sign must agree: +$14.2M is the prior year's positive EBITDA, -$14.2M is not in the source.
  assert.equal(verifyCitation({ label: "+$14.2M", ref: "t2", field: "excerpts" }, ebitda).status, "verified");
  assert.equal(verifyCitation({ label: "-$14.2M", ref: "t2", field: "excerpts" }, ebitda).status, "mismatch");
  assert.equal(verifyCitation({ label: "+$60.8M", ref: "t2", field: "excerpts" }, ebitda).status, "mismatch");
  // A loss the source writes as a positive figure ("Net loss of $76.8 million") is the negative figure too; revenue is not.
  assert.equal(verifyCitation({ label: "-$76.8M", ref: "t2", field: "excerpts" }, ebitda).status, "verified");
  assert.equal(verifyCitation({ label: "-$45.8M", ref: "t2", field: "excerpts" }, ebitda).status, "mismatch");
});

const ids = [
  "[8-K main document]",
  "Pursuant to Rule 424B4, the prospectus on Form S-1 (File No. 333-271234) and the 10-K; CIK 0001760689; accession 0001628280-26-072310.",
  "Item 1.01 Entry into a Material Definitive Agreement. Items 2.02 and 9.01. Section 3.1 of the agreement; Note 7; Exhibit 10.2; Exhibits 99.1, 99.2 and 99.3.",
  "Microvast Holdings, Inc. (Commission File Number 001-38826; IRS Employer No. 83-2530539).",
].join("\n");

test("identifiers are not figures: form, exhibit, item and section numbers, CIKs, accession and file numbers", () => {
  const text = `Microvast filed a 424B4 and a Form S-1 (Exhibit 99.1, Exhibits 10.2 and 10.3), Items 2.02 and 9.01, Section 3.1, an 8-K and a 10-K; CIK 0001760689, accession 0001628280-26-072310. Revenue was $45.8M and gross margin 20.4%.`;
  assert.deepEqual(dataNumbers(text).map((n) => n.text), ["$45.8M", "20.4%"]);
  for (const label of ["Item 2.02", "424B", "424B4", "10-K", "8-K", "S-1", "Exhibit 99.1"]) assert.equal(parseShown(label), null, label);
  const e = filing(ids);
  for (const label of ["99.1", "10.2", "2.02", "1.01", "3.1", "$424B", "424", "1", "8", "10", "0001760689", "1,760,689", "333", "38,826", "83", "$7"]) {
    const c = verifyCitation({ label, ref: "t2", field: "text" }, e);
    assert.notEqual(c.status, "verified", `${label} matched ${String(c.value ?? "")}`);
  }
  // An identifier field is no match for a figure that does not name it: the filing's id 812 is not "$812M".
  assert.equal(verifyCitation({ label: "$812M", ref: "t2" }, filing(ids)).status, "mismatch");
  assert.equal(verifyCitation({ label: "812", ref: "t2", field: "id" }, filing(ids)).status, "verified");
});

test("a bare cited figure is not matched by scaling it to the table's thousands", () => {
  // "(36)" with no unit is not "(35,741)" in thousands, nor 35,741 read as 35.741 and rounded.
  for (const label of ["(36)", "36", "$36", "(35.7)"]) {
    const c = verifyCitation({ label, ref: "t2", field: "excerpts" }, statement);
    assert.equal(c.status, "mismatch", `${label}: ${String(c.value ?? "")}`);
  }
  // Written the same way as the table, it is the table's figure.
  assert.equal(verifyCitation({ label: "(35,741)", ref: "t2", field: "excerpts" }, statement).status, "verified");
  // A table cell that is (36) in thousands: "(36)" is that cell, not 35,741 rounded.
  const withCell = entry({ excerpts: [String((statement.data as { excerpts: string[] }).excerpts[0]).replace("| Net loss |", "| Impairment loss of long-lived assets | (35,741) | (36) |\n| Net loss |")] }, { name: "filing_text" });
  assert.equal(verifyCitation({ label: "(36)", ref: "t2", field: "excerpts" }, withCell).value, "36");
});

test("negatives: an unsigned figure matches a negative one unless the wording allows none", () => {
  assert.equal(verifyCitation({ label: "$60.8M", ref: "t2", field: "excerpts" }, ebitda).status, "verified");
  assert.equal(verifyCitation({ label: "$60.8M", ref: "t2", field: "excerpts", negOk: false }, ebitda).status, "mismatch");
});

test("a stray $1: par values, per-share figures and one-digit cells are not scaled by the table's unit", () => {
  const sheet = entry({
    excerpts: [
      "CONDENSED CONSOLIDATED BALANCE SHEETS\n(In thousands of U.S. dollars, except share and per share data)\n| Common stock, $0.001 par value; 750,000,000 shares authorized | 32 | 31 |\n| Other assets | 1 | 2 |\n| Total assets | 412,904 | 455,210 |\n| Net loss per share | $ (0.24) | $ (0.00) |",
      "Preferred stock (in millions)\n| Series A, $1 per share liquidation preference | — |",
    ],
  });
  for (const label of ["$1K", "$1 thousand", "$1M", "$1.0 million", "1.0x", "$240K", "$2K"]) {
    const c = verifyCitation({ label, ref: "t2", field: "excerpts" }, sheet);
    assert.equal(c.status, "mismatch", `${label} matched ${String(c.value ?? "")}`);
  }
  // As written they are still figures: the par value, the loss per share, the table's thousands.
  assert.equal(verifyCitation({ label: "$0.001", ref: "t2", field: "excerpts" }, sheet).status, "verified");
  assert.equal(verifyCitation({ label: "-$0.24", ref: "t2", field: "excerpts" }, sheet).status, "verified");
  assert.equal(verifyCitation({ label: "$412.9M", ref: "t2", field: "excerpts" }, sheet).status, "verified");
});
