import assert from "node:assert/strict";
import zlib from "node:zlib";
import { test } from "node:test";
import { filingTables, formsIn, insidersIn, joined, knownAt, roleOf, table, unzip, withOwners, type Tables } from "../src/insider.ts";

const sub = (a: string, o: Record<string, string> = {}) => ({ ACCESSION_NUMBER: a, FILING_DATE: "05-AUG-2026", DOCUMENT_TYPE: "4", ISSUERCIK: "0000000007", AFF10B5ONE: "0", ...o });
const own = (a: string, rel: string, title = "") => ({ ACCESSION_NUMBER: a, RPTOWNER_RELATIONSHIP: rel, RPTOWNER_TITLE: title });
const trade = (a: string, o: Record<string, string> = {}) => ({ ACCESSION_NUMBER: a, SECURITY_TITLE: "Common Stock", TRANS_DATE: "04-AUG-2026", TRANS_CODE: "S", EQUITY_SWAP_INVOLVED: "0", TRANS_SHARES: "100", TRANS_PRICEPERSHARE: "10", TRANS_ACQUIRED_DISP_CD: "D", SHRS_OWND_FOLWNG_TRANS: "900", ...o });
const read = (t: Tables, close: number | null = 10, usual: number | null = null) => insidersIn([t], new Set([7]), () => close, () => usual);

test("one row per filing and side, with the sum of its trades and the highest role", () => {
  const { rows } = read({
    submissions: [sub("a", { AFF10B5ONE: "true" })],
    owners: [own("a", "TenPercentOwner"), own("a", "Director,Officer", "President & CEO")],
    trades: [trade("a"), trade("a", { TRANS_SHARES: "50", TRANS_PRICEPERSHARE: "12" }), trade("a", { TRANS_CODE: "P", TRANS_ACQUIRED_DISP_CD: "A", TRANS_SHARES: "3" })],
  });
  assert.deepEqual(rows.map((r) => [r.day, r.side, r.value, r.role, r.planned]), [["2026-08-05", 1, 1600, "CEO", true], ["2026-08-05", 0, 30, "CEO", true]]);
});

test("a correction, a gift, another paper, a wrong price and an old story are left out", () => {
  const one = (s: Record<string, string>, t: Record<string, string>, close: number | null = 10) => read({ submissions: [sub("a", s)], owners: [own("a", "Director")], trades: [trade("a", t)] }, close);
  assert.equal(one({}, {}).rows.length, 1);
  assert.deepEqual(one({ DOCUMENT_TYPE: "4/A" }, {}).out, { corrections: 1 });
  assert.equal(one({}, { TRANS_CODE: "G" }).rows.length, 0);
  assert.equal(one({ ISSUERCIK: "8" }, {}).rows.length, 0);
  assert.deepEqual(one({}, { SECURITY_TITLE: "8% Series C Preferred Stock" }).out, { "another paper than the share": 1 });
  assert.deepEqual(one({}, { TRANS_PRICEPERSHARE: "4015" }, 41).out, { "price far from the market": 1 });
  assert.equal(one({}, { TRANS_PRICEPERSHARE: "4015" }, null).rows.length, 1);
  assert.deepEqual(one({}, { TRANS_PRICEPERSHARE: "" }).out, { "no price": 1 });
  assert.deepEqual(one({}, { TRANS_DATE: "01-JUN-2026" }).out, { "reported over 30 days late": 1 });
  assert.deepEqual(read({ submissions: [sub("a")], owners: [own("a", "Director")], trades: [trade("a")] }, 10, 4).out, { "filings far above what is traded": 1 });
});

test("a trade that two holders report counts once, two people's equal trades count twice", () => {
  const both = (left: string, shares = "100") =>
    read({ submissions: [sub("a"), sub("b")], owners: [own("a", "TenPercentOwner"), own("b", "TenPercentOwner")], trades: [trade("a", { TRANS_SHARES: shares }), trade("b", { TRANS_SHARES: shares, SHRS_OWND_FOLWNG_TRANS: left })] }).rows.length;
  assert.equal(both("900"), 1);
  assert.equal(both("20"), 2);
  assert.equal(both("20", "34567"), 1, "a large one is the same trade even with other holdings");
});

test("a joint trade filed in other pieces counts once, the same sum weeks later counts again", () => {
  const two = (day: string) =>
    read({ submissions: [sub("a"), sub("b", { FILING_DATE: day })], owners: [own("a", "Director"), own("b", "Director")], trades: [trade("a", { TRANS_SHARES: "30000" }), trade("b", { TRANS_SHARES: "10000" }), trade("b", { TRANS_SHARES: "20000" })] }).rows.map((r) => r.accession);
  assert.deepEqual(two("06-AUG-2026"), ["a"]);
  assert.deepEqual(two("25-AUG-2026"), ["a", "b"]);
});

test("only the head of the whole company is its CEO", () => {
  for (const t of ["CEO", "Chairman, President & CEO", "Co-Chief Executive Officer", "Interim CEO", "CEO and CFO"]) assert.equal(roleOf("Officer", t), "CEO", t);
  for (const t of ["CEO EMEA", "Chief Executive Officer - KFC", "CEO, Data", "Senior Advisor to the CEO", "General Counsel"]) assert.equal(roleOf("Officer", t), "Officer", t);
  assert.equal(roleOf("Officer", "EVP & Chief Financial Officer"), "CFO");
  assert.equal(roleOf("Director,TenPercentOwner", ""), "Director");
  assert.equal(roleOf("Other", "Trustee"), null);
});

test("a filing counts as known at 22:00 New York, after that day's close", () => {
  assert.equal(new Date(knownAt("2026-08-05") * 1000).toISOString(), "2026-08-06T02:00:00.000Z");
  assert.equal(new Date(knownAt("2026-12-04") * 1000).toISOString(), "2026-12-05T03:00:00.000Z");
});

test("who a filing is about, and since when a company's people report", () => {
  const by = (a: string, cik: string, rel = "Officer") => ({ ...own(a, rel), RPTOWNERCIK: cik });
  const { rows, since } = read({
    submissions: [sub("a"), sub("b", { FILING_DATE: "06-AUG-2026" }), sub("c", { FILING_DATE: "03-AUG-2026", DOCUMENT_TYPE: "3" }), sub("d", { FILING_DATE: "07-AUG-2026" }), sub("e", { ISSUERCIK: "8", FILING_DATE: "01-AUG-2026" })],
    owners: [by("a", "0000000021"), by("b", "21"), by("d", "5", "TenPercentOwner"), by("d", "22", "Director")],
    trades: [trade("a"), trade("b", { TRANS_SHARES: "7" }), trade("d", { TRANS_SHARES: "9" })],
  });
  assert.deepEqual(rows.map((r) => [r.accession, r.person]), [["a", "21"], ["b", "21"], ["d", "22"]], "the one with the row's role, written alike");
  assert.deepEqual([...since], [[7, "2026-08-03"]], "also a filing without a trade, only of the companies asked for");
  // Kept before the owner's number was: it is in the day's list, beside the company.
  const old = { submissions: [sub("a")], owners: [own("a", "Officer")], trades: [trade("a")] };
  assert.equal(read(withOwners(old, [7, 21])).rows[0]!.person, "21");
  assert.equal(read(withOwners(old, [])).rows[0]!.person, "a", "without a list each filing is somebody of its own");
  const known = { ...old, owners: [by("a", "33")] };
  assert.equal(withOwners(known, [7, 21]), known);
});

test("SEC's zip and its tables are read", () => {
  const body = Buffer.from("A\tB\r\n1\t2\r\n");
  const packed = zlib.deflateRawSync(body);
  const local = Buffer.alloc(30 + 5);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(5, 26);
  local.write("x.tsv", 30);
  const central = Buffer.alloc(46 + 5);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt16LE(5, 28);
  central.write("x.tsv", 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + packed.length, 16);
  assert.deepEqual(table(unzip(Buffer.concat([local, packed, central, end]), new Set(["x.tsv"])).get("x.tsv")!.toString()), [{ A: "1", B: "2" }]);
  assert.throws(() => unzip(Buffer.from("no"), new Set()), /not a whole zip/);
});

const FORM = `<SEC-DOCUMENT><XML><ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000000007</issuerCik></issuer>
<reportingOwner><reportingOwnerId><rptOwnerCik>1</rptOwnerCik></reportingOwnerId><reportingOwnerRelationship><isDirector>1</isDirector><isOfficer>true</isOfficer><isTenPercentOwner>0</isTenPercentOwner><officerTitle>President &amp; CEO</officerTitle></reportingOwnerRelationship></reportingOwner>
<aff10b5One>true</aff10b5One><nonDerivativeTable>
<nonDerivativeTransaction><securityTitle><value>Common Stock</value></securityTitle><transactionDate><value>2026-10-02-05:00</value></transactionDate><transactionCoding><transactionCode>S</transactionCode><equitySwapInvolved>0</equitySwapInvolved></transactionCoding><transactionAmounts><transactionShares><value>100</value></transactionShares><transactionPricePerShare><value>10.5</value><footnoteId id="F1"/></transactionPricePerShare><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts><postTransactionAmounts><sharesOwnedFollowingTransaction><value>900</value></sharesOwnedFollowingTransaction></postTransactionAmounts></nonDerivativeTransaction>
<nonDerivativeTransaction><securityTitle><value>Common Stock</value></securityTitle><transactionDate><value>2026-10-02</value></transactionDate><transactionCoding><transactionCode>S</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>5</value></transactionShares><transactionPricePerShare><footnoteId id="F2"/></transactionPricePerShare><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts></nonDerivativeTransaction>
<nonDerivativeTransaction><transactionDate><value>2026-10-02</value></transactionDate><transactionCoding><transactionCode>G</transactionCode></transactionCoding></nonDerivativeTransaction>
</nonDerivativeTable></ownershipDocument></XML>`;

test("a single filing gives the same rows as the bulk file would, and goes through the same rules", () => {
  const t = filingTables(FORM, "x", "2026-10-05")!;
  assert.deepEqual(t.owners, [{ ACCESSION_NUMBER: "x", RPTOWNERCIK: "1", RPTOWNER_RELATIONSHIP: "Director,Officer", RPTOWNER_TITLE: "President & CEO" }]);
  assert.equal(t.trades.length, 2, "gifts are not kept");
  const { rows, out } = read(t, 10);
  assert.deepEqual(rows.map((r) => [r.cik, r.day, r.side, r.value, r.role, r.planned]), [[7, "2026-10-05", 1, 1050, "CEO", true]]);
  assert.deepEqual(out, { "no price": 1 });
  assert.equal(filingTables("<html>nothing</html>", "x", "2026-10-05"), null);
  assert.equal(insidersIn([joined([t, filingTables(FORM, "y", "2026-10-06")!])], new Set([7]), () => 10).rows.length, 1, "told twice in two filings");
});

test("a day's index gives each Form 4 with everybody it is listed under", () => {
  const line = (form: string, cik: number, a: string) => `${form.padEnd(17)}${"NAME INC".padEnd(62)}${String(cik).padEnd(12)}20261005    edgar/data/${cik}/${a}.txt`;
  const index = [line("4", 7, "0000000001-26-000001"), line("4", 99, "0000000001-26-000001"), line("4/A", 7, "0000000001-26-000002"), line("4", 98, "0000000001-26-000003"), line("424B2", 7, "0000000001-26-000004")].join("\n");
  assert.deepEqual(formsIn(index), { "0000000001-26-000001": [7, 99], "0000000001-26-000003": [98] });
});
