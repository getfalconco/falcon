import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { sheetsIn } from "../src/balance.ts";
import { nyInstant } from "../src/calendar.ts";
import { coversIn, figuresAlong, filedIn, financialsBeside, financialsIn, isFund, monthOf, nearestMonth, packed, pick, rowsOf, tellsNetAssets, type FaceLine, type Figure, type Filed, type Lined, type Value } from "../src/financials.ts";

const m = (day: string) => monthOf(day);
const [Q1, Q2, Q3, Y] = [m("2025-03-31"), m("2025-06-30"), m("2025-09-30"), m("2025-12-31")];

/* ------------------------------------------------------------------ the lines of a statement */

const line = (statement: string, tag: string, label: string, value: number | null, more: Partial<FaceLine> = {}): FaceLine => ({ tag, own: false, statement, place: 0, label, values: value === null ? [] : [[Q1, statement === "BS" ? 0 : 3, value]], ...more });
const chosen = (figure: Lined, lines: FaceLine[], sic = 3571) => pick(lines, Q1, sic)[figure];
const value = (figure: Lined, lines: FaceLine[], sic?: number) => chosen(figure, lines, sic)?.v[0]?.[2] ?? null;
const SALES = "RevenueFromContractWithCustomerExcludingAssessedTax";

test("sales: the total, never one part of several", () => {
  assert.equal(value("revenue", [line("IS", SALES, "Net sales", 100)]), 100);
  assert.equal(value("revenue", [line("IS", SALES, "Product sales", 60), line("IS", "OperatingLeaseLeaseIncome", "Rental income", 40), line("IS", "Revenues", "Revenues", 100)]), 100);
  assert.equal(value("revenue", [line("IS", SALES, "Product sales", 60), line("IS", "Rents", "Rental revenue", 40, { own: true })]), null, "two parts and no total");
  assert.equal(value("revenue", [line("IS", SALES, "Product sales", 60), line("IS", "Rents", "Rental revenue", 40, { own: true }), line("IS", "All", "Total revenues", 100, { own: true })]), 100, "the company's own tag, by its words");
  assert.equal(value("revenue", [line("IS", SALES, "Sales and other operating revenues", 90), line("IS", "Revenues", "Total revenues and other income", 100)]), 90);
  assert.equal(value("revenue", [line("IS", "RevenueFromContractWithCustomerIncludingAssessedTax", "Sales", 110), line("IS", "ExciseAndSalesTaxes", "Excise taxes", 10), line("IS", SALES, "Net sales", 100)]), 100);
  assert.equal(value("revenue", [line("IS", "InvestmentIncomeInterest", "Interest income", 5)]), null, "interest is no sale");
});

test("banks, insurers and funds have no sales, and nothing similar is taken", () => {
  assert.equal(value("revenue", [line("IS", "Revenues", "Total revenues", 100)], 6022), null);
  assert.equal(value("revenue", [line("IS", "Revenues", "Total investment income", 100), line("IS", "NetInvestmentIncome", "Net investment income", 40)], 0), null);
  assert.equal(value("netIncome", [line("IS", "NetIncomeLoss", "Net income", 7)], 6022), 7);
});

test("a fund: by its industry code, else by its words, and with the code of something else only with a balance sheet of net assets", () => {
  // Words, industry code, net assets.
  assert.deepEqual([isFund(false, 6726, false), isFund(true, 6221, false), isFund(true, null, false)], [true, true, true], "funds, commodity trusts, lending funds");
  assert.deepEqual([isFund(true, 6199, true), isFund(true, 6500, true)], [true, true], "a fund with the code of something else");
  assert.deepEqual([6311, 6324, 6331, 6282, 6199, 5912, 6798].map((sic) => isFund(true, sic, false)), Array(7).fill(false), "insurers and others tell their net investment income too");
  assert.deepEqual([isFund(false, null, true), isFund(false, 6221, true), isFund(false, 2834, true)], [false, false, false], "net assets alone say nothing");
  assert.deepEqual(["Total net assets", "NET ASSETS", "Net Assets (Note 8)", "Net asset value per share (in dollars per share)"].map(tellsNetAssets), Array(4).fill(true));
  assert.deepEqual(["Net assets in liquidation", "Net assets of consolidated funds", "Total stockholders' equity", "Other invested assets, at net asset value"].map(tellsNetAssets), Array(4).fill(false));
  const lines = [line("IS", "Revenues", "Total revenues", 100), line("IS", "NetInvestmentIncome", "Net investment income", 40), line("IS", "OperatingIncomeLoss", "Operating income", 20)];
  assert.deepEqual([value("revenue", lines, 5912), value("operatingIncome", lines, 5912)], [100, 20], "a company with an insurer in it has its sales");
  assert.equal(value("revenue", lines, 6331), null);
  assert.equal(pick(lines, Q1, 6500, undefined, true).revenue, undefined);
});

test("net income and equity: what belongs to the company's own shareholders", () => {
  assert.equal(value("netIncome", [line("IS", "ProfitLoss", "Net income", 100), line("IS", "NetIncomeLossAttributableToNoncontrollingInterest", "of others", 10), line("IS", "NetIncomeLoss", "of the company", 90)]), 90);
  assert.deepEqual(chosen("netIncome", [line("IS", "ProfitLoss", "Net income", 100), line("IS", "NetIncomeLossAttributableToNoncontrollingInterest", "of others", 10)]), { tag: "ProfitLoss - NetIncomeLossAttributableToNoncontrollingInterest", out: 1, v: [[Q1, 3, 90]] });
  assert.equal(value("netIncome", [line("IS", "ProfitLoss", "Net income", 100)]), 100);
  assert.equal(value("netIncome", [line("IS", "NetIncomeLossAvailableToCommonStockholdersBasic", "for common shares", 80), line("IS", "PreferredStockDividendsIncomeStatementImpact", "Preferred dividends", 20)]), null);
  assert.equal(value("equity", [line("BS", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Total equity", 500), line("BS", "MinorityInterest", "of others", 50)]), 450);
  assert.equal(value("equity", [line("BS", "Equity", "Shareholders' equity", 500), line("BS", "NoncontrollingInterests", "of others", 50, { place: 1 })]), 500, "the part of others stands below it");
  assert.equal(value("equity", [line("BS", "NoncontrollingInterests", "of others", 50), line("BS", "Equity", "Total equity", 500, { place: 1 })]), 450);
});

test("earnings per share: diluted, and of continuing operations only without others", () => {
  assert.equal(value("eps", [line("IS", "EarningsPerShareBasic", "Basic", 2), line("IS", "EarningsPerShareDiluted", "Diluted", 1.9)]), 1.9);
  assert.equal(value("eps", [line("IS", "EarningsPerShareBasic", "Basic", 2)]), null);
  assert.equal(value("eps", [line("IS", "EarningsPerShareBasic", "Basic and diluted", 2)]), 2);
  assert.equal(value("eps", [line("IS", "EarningsPerShareDiluted", "Net investment income per share, diluted", 1.3)]), null, "only a part of a fund's earnings");
  const going = line("IS", "IncomeLossFromContinuingOperationsPerDilutedShare", "Diluted", 1.5);
  assert.equal(value("eps", [going]), 1.5);
  assert.equal(value("eps", [going, line("IS", "IncomeLossFromDiscontinuedOperationsNetOfTax", "Sold business", 40)]), null);
});

test("capital spending: property and equipment, unknown when it stands on two lines", () => {
  const property = line("CF", "PaymentsToAcquirePropertyPlantAndEquipment", "Purchases of property and equipment", 50);
  assert.equal(value("capitalSpending", [property, line("CF", "PaymentsToDevelopSoftware", "Capitalized software", 30)]), 50);
  assert.equal(value("capitalSpending", [property, line("CF", "Ships", "Purchase of vessels", 500, { own: true })]), null);
  assert.equal(value("capitalSpending", [line("CF", "PaymentsToAcquirePropertyPlantAndEquipment", "Purchases", -50)]), 50, "a sign the wrong way round");
  assert.equal(value("capitalSpending", [line("CF", "PaymentsToAcquirePropertyPlantAndEquipment", "Purchases", null)]), null, "a line without an amount is not a zero");
});

/* ------------------------------------------------------------------ the filings of a company */

let n = 0;
const filed = (form: string, day: string, end: number, figures: Partial<Record<Lined, Value[]>>, more: Partial<Filed> = {}): Filed => ({
  cik: 1, accession: `0000000001-25-${String(++n).padStart(6, "0")}`, form, filed: day, at: nyInstant(day, 17 * 60) / 1000, end, sic: 3571, currency: "USD",
  figures: Object.fromEntries(Object.entries(figures).map(([f, v]) => [f, { tag: f, v }])), ...more,
});
const none = [new Map(), {}] as const;
const of = (rows: ReturnType<typeof rowsOf>, figure: Figure, end: number, months: number) => rows.rows.filter((r) => r.figure === figure && r.end === end && r.months === months);
const year = () => [
  filed("10-Q", "2025-05-01", Q1, { revenue: [[Q1, 3, 100]], eps: [[Q1, 3, 1]], operatingCash: [[Q1, 3, 30]], capitalSpending: [[Q1, 3, 5]] }),
  filed("10-Q", "2025-08-01", Q2, { revenue: [[Q2, 3, 110], [Q2, 6, 210]], eps: [[Q2, 3, 1.1], [Q2, 6, 2.1]], operatingCash: [[Q2, 6, 70]], capitalSpending: [[Q2, 6, 15]] }),
  filed("10-Q", "2025-11-01", Q3, { revenue: [[Q3, 3, 120], [Q3, 9, 330]], eps: [[Q3, 3, 1.2], [Q3, 9, 3.3]], operatingCash: [[Q3, 9, 120]], capitalSpending: [[Q3, 9, 30]] }),
];
const report = (more: Partial<Record<Lined, Value[]>> = {}, extra: Partial<Filed> = {}) => filed("10-K", "2026-02-20", Y, { revenue: [[Y, 12, 500], [Y - 12, 12, 400]], eps: [[Y, 12, 5]], operatingCash: [[Y, 12, 200]], capitalSpending: [[Y, 12, 50]], ...more }, extra);

test("the fourth quarter is the year less nine months, marked, known with the later filing, and never for earnings per share", () => {
  const all = [...year(), report()];
  const got = rowsOf(all, ...none);
  const [fourth, ...more] = of(got, "revenue", Y, 3);
  assert.deepEqual([fourth!.value, fourth!.worked, got.filings[fourth!.filing]!.form, got.filings[fourth!.other!]!.accession, more.length], [170, true, "10-K", all[2]!.accession, 0]);
  assert.equal(of(got, "eps", Y, 3).length, 0);
  assert.equal(of(got, "revenue", Q2, 3)[0]!.worked, false, "a quarter that was filed is taken as it is");
  // Cash flows are filed for the year so far.
  assert.deepEqual([Q1, Q2, Q3, Y].map((q) => of(got, "operatingCash", q, 3)[0]!.value), [30, 40, 50, 80]);
  assert.deepEqual([Q1, Q2, Q3, Y].map((q) => of(got, "operatingCash", q, 3)[0]!.worked), [false, true, true, true]);
  assert.deepEqual([Q1, Q2, Q3, Y].map((q) => of(got, "freeCash", q, 3)[0]!.value), [25, 30, 35, 60]);
  assert.equal(of(got, "freeCash", Y, 12)[0]!.value, 150);
});

test("free cash flow only when both parts are known", () => {
  const all = [...year(), report()];
  for (const f of all) delete f.figures.capitalSpending;
  assert.equal(rowsOf(all, ...none).rows.filter((r) => r.figure === "freeCash").length, 0);
});

test("a correction is a new row, and the first one stays", () => {
  const got = rowsOf([...year(), report(), filed("10-K/A", "2026-06-01", Y, { revenue: [[Y, 12, 480]] })], ...none);
  assert.deepEqual(of(got, "revenue", Y, 12).map((r) => [r.value, got.filings[r.filing]!.form]), [[500, "10-K"], [480, "10-K/A"]]);
  assert.equal(of(got, "revenue", Y, 3).length, 1, "nine months from before the correction do not fit to it");
  const again = rowsOf([...year(), report(), filed("10-K", "2027-02-20", Y + 12, { revenue: [[Y + 12, 12, 600], [Y, 12, 500]] })], ...none);
  assert.equal(of(again, "revenue", Y, 12).length, 1, "the same figure told again is no new row");
});

test("no fourth quarter when the year stands on another basis than the nine months", () => {
  // The year before was 400 and is now told as 350: a part of the business was sold and taken out of all years.
  const old = filed("10-K", "2025-02-20", Y - 12, { revenue: [[Y - 12, 12, 400]] });
  assert.equal(of(rowsOf([old, ...year(), report()], ...none), "revenue", Y, 3)[0]!.value, 170);
  const recast = [old, ...year(), report({ revenue: [[Y, 12, 440], [Y - 12, 12, 350]] })];
  assert.equal(of(rowsOf(recast, ...none), "revenue", Y, 3).length, 0);
  // A year later the nine months come on the new basis too.
  const later = filed("10-Q", "2026-11-01", Q3 + 12, { revenue: [[Q3 + 12, 3, 130], [Q3 + 12, 9, 400], [Q3, 9, 290]] });
  const got = rowsOf([...recast, later], ...none);
  assert.deepEqual(of(got, "revenue", Y, 3).map((r) => [r.value, got.filings[r.filing]!.accession]), [], "the nine months were told anew after the year: not the same basis either");
});

test("both sides of a difference have one currency and one kind of tag", () => {
  assert.equal(of(rowsOf([...year(), report({}, { currency: "EUR" })], ...none), "revenue", Y, 3).length, 0);
  const other = report();
  other.figures.revenue!.tag = "something else";
  assert.equal(of(rowsOf([...year(), other], ...none), "revenue", Y, 3).length, 0);
});

test("a filing that is a thousand times too large against two others is left out", () => {
  const before = (f: Filed): Filed => ({ ...f, figures: { ...f.figures, equity: { tag: "equity", v: [[Y - 12, 0, 700], [Y - 24, 0, 600]] } } });
  const [a, b, c] = year().map(before);
  c!.figures = Object.fromEntries(Object.entries(c!.figures).map(([f, p]) => [f, { ...p, v: p!.v.map(([e, l, x]): Value => [e, l, x * 1000]) }]));
  const got = rowsOf([a!, b!, c!], ...none);
  assert.equal(of(got, "revenue", Q3, 3).length, 0);
  assert.equal(of(got, "equity", Y - 12, 0).length, 1);
});

test("the kind of a company: by its last report and the last balance sheet that was read", () => {
  const kind = (sic: number | null, fund: boolean, netAssets?: boolean) => {
    const all = year().map((f) => ({ ...f, sic, ...(fund && { fund: 1 as const }) }));
    // The last report has no sheet yet.
    return rowsOf(all, new Map(netAssets === undefined ? [] : [[all[1]!.accession, { end: "2025-06-30", debt: null, cash: null, currency: "USD", netAssets }]]), {}).kind;
  };
  assert.deepEqual([kind(6331, true, false), kind(6331, true), kind(5912, true, false), kind(6022, false), kind(3571, false)], ["lender", "lender", "company", "lender", "company"]);
  assert.deepEqual([kind(null, true, true), kind(null, true), kind(6221, true, false), kind(6726, false), kind(6199, true, true), kind(6500, true, true)], Array(6).fill("fund"));
});

test("two filings of one moment, and a changed fiscal year", () => {
  const [a] = year();
  const same = { ...a!, accession: "0000000001-25-999999", figures: { revenue: { tag: "revenue", v: [[Q1, 3, 101]] as Value[] } } };
  assert.deepEqual(rowsOf([same, a!], ...none).rows, rowsOf([a!, same], ...none).rows, "the order they are read in does not matter");
  // The year now ends in June: six months on a 10-KT, then a new first quarter.
  const got = rowsOf([...year().slice(0, 1), filed("10-KT", "2025-09-01", Q2, { revenue: [[Q2, 6, 210]] }), filed("10-Q", "2025-11-01", Q3, { revenue: [[Q3, 3, 120]] })], ...none);
  assert.deepEqual([of(got, "revenue", Q2, 3)[0]!.value, of(got, "revenue", Q3, 3)[0]!.value], [110, 120]);
});

test("shares: from the cover, of the day they were counted; several classes are unknown", () => {
  const [a, b, c] = year();
  const covers = { [a!.accession]: ["2025-04-25", 1000], [b!.accession]: ["2025-07-25", 400], [c!.accession]: ["2025-10-25", 1010] } as Record<string, [string, number]>;
  b!.classes = 1000;
  const got = rowsOf([a!, b!, c!], new Map(), covers).rows.filter((r) => r.figure === "shares");
  assert.deepEqual(got.map((r) => [new Date(r.end * 86_400_000).toISOString().slice(0, 10), r.value]), [["2025-04-25", 1000], ["2025-10-25", 1010]]);
});

test("shares: without a cover the balance sheet counts, unless it is far from the covers before it", () => {
  const all = year();
  const of = (third: number) => {
    all[1]!.issued = 1020;
    all[2]!.issued = third;
    return rowsOf(all, new Map(), { [all[0]!.accession]: ["2025-04-25", 1000] }).rows.filter((r) => r.figure === "shares").map((r) => r.value);
  };
  assert.deepEqual(of(1030), [1000, 1020, 1030]);
  assert.deepEqual(of(820), [1000, 1020], "shares that a trust holds are not on the balance sheet");
});

test("a wrong future value changes nothing that was known before", () => {
  const all = [...year(), report()];
  const before = rowsOf(all, ...none);
  const wrong = filed("10-K", "2027-02-20", Y + 12, { revenue: [[Y + 12, 12, 9e9], [Y, 12, 9e9], [Y - 12, 12, 9e9]], operatingCash: [[Y, 12, 9e9]], eps: [[Y, 12, 999]] });
  const after = rowsOf([...all, wrong], ...none);
  assert.deepEqual(after.rows.slice(0, before.rows.length), before.rows);
  assert.ok(after.rows.slice(before.rows.length).every((r) => after.filings[r.filing]!.accession === wrong.accession));
});

/* ------------------------------------------------------------------ SEC's files */

const tsv = (head: string, ...lines: string[]) => [head, ...lines].join("\n").replace(/ *\| */g, "\t");
/** A zip with stored files, as `entries` reads them. */
function zip(files: Record<string, string>): string {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [title, body] = [Buffer.from(name), Buffer.from(text)];
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE(at, 42);
    parts.push(local, title, body);
    list.push(central, title);
    at += 30 + title.length + body.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "figures-")), "set.zip");
  fs.writeFileSync(file, Buffer.concat([...parts, directory, end]));
  return file;
}
const A = "0000000001-25-000009";
const SET = {
  "sub.txt": tsv("adsh|cik|sic|form|period|filed|accepted", `${A}|1|3571|10-Q|20250331|20250502|2025-05-01 18:02:30.0`),
  "pre.txt": tsv("adsh|report|line|stmt|inpth|tag|version|plabel", `${A}|2|1|BS|0|StockholdersEquity|us-gaap/2025|Equity`, `${A}|2|2|BS|0|Assets|us-gaap/2025|Total assets`, `${A}|4|1|IS|0|Revenues|us-gaap/2025|Sales`, `${A}|4|2|IS|0|EarningsPerShareDiluted|us-gaap/2025|Diluted`),
  "num.txt": tsv(
    "adsh|tag|version|ddate|qtrs|uom|segments|coreg|value",
    `${A}|Assets|us-gaap/2025|20250331|0|USD|||900`,
    `${A}|StockholdersEquity|us-gaap/2025|20250331|0|USD|||500`,
    `${A}|Revenues|us-gaap/2025|20250331|1|USD|||100`,
    `${A}|Revenues|us-gaap/2025|20250331|1|USD|||99`,
    `${A}|Revenues|us-gaap/2025|20250331|1|USD|Segments=North;||60`,
    `${A}|Revenues|us-gaap/2025|20250331|1|USD||SubsidiaryCo|30`,
    `${A}|Revenues|us-gaap/2025|20250331|4|USD|||390`,
    `${A}|Revenues|us-gaap/2025|20270331|1|USD|||777`,
    `${A}|EarningsPerShareDiluted|us-gaap/2025|20250331|1|USD|||1.5`,
    `${A}|CommonStockSharesOutstanding|us-gaap/2025|20250331|0|shares|||70`,
  ),
};

test("SEC's file: whole companies only, the moment of acceptance, the exact one of two, no trailing year of a quarterly report, nothing of the future", async () => {
  const along = figuresAlong();
  const sheets = await sheetsIn(zip(SET), along);
  assert.equal(sheets.length, 1);
  const [f] = along.filed();
  assert.equal(f!.at, nyInstant("2025-05-01", 18 * 60 + 2) / 1000 + 30);
  assert.deepEqual(f!.figures.revenue, { tag: "Revenues", v: [[Q1, 3, 100]] });
  assert.deepEqual([f!.figures.eps!.v, f!.figures.equity!.v, f!.issued], [[[Q1, 3, 1.5]], [[Q1, 0, 500]], 70]);
});

test("SEC's file: a fund with the code of something else is told by its balance sheet, an insurer keeps being one", async () => {
  const as = async (sic: number, equity: string) => {
    const along = figuresAlong();
    const words = `\n${A}|4|3|IS|0|NetInvestmentIncome|us-gaap/2025|Net investment income`.replaceAll("|", "\t");
    const sheets = await sheetsIn(zip({ "sub.txt": SET["sub.txt"].replace("3571", String(sic)), "pre.txt": SET["pre.txt"].replace("Equity", equity).replace("Equity\n", `${equity}\n`) + words, "num.txt": `${SET["num.txt"]}\n${`${A}|NetInvestmentIncome|us-gaap/2025|20250331|1|USD|||40`.replaceAll("|", "\t")}` }), along);
    return { f: along.filed()[0]!, labels: sheets[0]!.lines.map((l) => l[1]) };
  };
  const [shop, fund] = [await as(5912, "Total equity"), await as(6500, "Total net assets")];
  assert.deepEqual([shop.f.fund, shop.f.figures.revenue?.v], [1, [[Q1, 3, 100]]]);
  assert.deepEqual([fund.f.fund, fund.f.figures.revenue], [1, undefined]);
});

test("a report of the running month, from SEC's list of one company, by the lines of its last one", () => {
  const fact = (start: string | undefined, end: string, val: number) => ({ start, end, val, accn: "new" });
  const facts = { facts: { "us-gaap": {
    Revenues: { units: { USD: [fact("2025-06-29", "2025-09-27", 5), { ...fact("2025-03-30", "2025-06-28", 4), accn: "old" }] } },
    [SALES]: { units: { USD: [fact("2025-06-29", "2025-09-27", 90), fact("2024-12-29", "2025-09-27", 250)] } },
    OperatingIncomeLoss: { units: { USD: [fact("2025-06-29", "2025-09-27", 33)] } },
    EarningsPerShareDiluted: { units: { "USD/shares": [fact("2025-06-29", "2025-09-27", 0.4)] } },
  }, dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: "2025-10-20", val: 55, accn: "new" }] } } } } };
  const next = { cik: 1, accession: "new", form: "10-Q", filed: "2025-10-28", end: "2025-09-27" };
  const last = filed("10-Q", "2025-08-01", Q2, { revenue: [[Q2, 3, 80]], eps: [[Q2, 3, 0.3]] });
  last.figures.revenue!.tag = SALES;
  last.figures.eps!.tag = "EarningsPerShareDiluted";
  const got = filedIn(facts, next, 3571, last)!;
  assert.equal(got.figures.operatingIncome, undefined, "not on the last statement, so maybe the sum of its segments");
  assert.deepEqual(filedIn(facts, next, 3571)!.figures, {}, "nothing to go by");
  assert.deepEqual([got.end, got.figures.revenue, got.figures.eps?.v], [Q3, { tag: SALES, v: [[Q3, 3, 90], [Q3, 9, 250]] }, [[Q3, 3, 0.4]]]);
  assert.equal(got.at, nyInstant("2025-10-28", 22 * 60) / 1000, "the hour is not known: the end of the day");
  assert.deepEqual(coversIn(facts), { new: ["2025-10-20", 55] });
});

test("a period's end goes to the nearest month's end, as in SEC's files", () => {
  assert.deepEqual(["2025-09-27", "2025-10-03", "2025-02-01", "2025-12-31"].map(nearestMonth), [Q3, Q3, m("2025-01-31"), Y]);
});

/* ------------------------------------------------------------------ the file */

test("the file: each company by itself, in few bytes", () => {
  const got = rowsOf([...year(), report()], ...none);
  const file = packed([got], { built: "2026-12-29T00:00:00.000Z", through: "2026-12-28", hidden: [] });
  const length = file.readUInt32LE();
  const head = JSON.parse(file.subarray(4, 4 + length).toString());
  const [start, size] = head.companies[1];
  const block = JSON.parse(zlib.inflateRawSync(file.subarray(4 + length + start, 4 + length + start + size)).toString());
  assert.deepEqual([head.through, block.rows.value.length, head.figures[block.rows.figure[0]]], ["2026-12-28", got.rows.length, "revenue"]);
});

test("kept between two days: SEC's file once, then the rows out of it; without the folder there is nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kept-"));
  assert.equal(financialsBeside(dir), null);
  for (const d of ["figures", "statements"]) fs.mkdirSync(path.join(dir, d));
  const beside = financialsBeside(dir)!;
  assert.deepEqual([beside.has("2021q1"), beside.needsAll()], [false, true]);
  const along = beside.along();
  const sheets = await sheetsIn(zip(SET), along);
  along.keep("2021q1");
  fs.writeFileSync(path.join(dir, "statements/2021q1.ndjson"), sheets.map((s) => JSON.stringify(s)).join("\n"));
  beside.take({ facts: {} }, []);
  beside.save(true);
  assert.deepEqual([beside.has("2021q1"), beside.needsAll()], [true, false]);
  const [company] = financialsIn(dir, new Set([1]), "2025-12-31");
  assert.deepEqual(company!.rows.map((r) => [r.figure, r.value]).sort(), [["eps", 1.5], ["equity", 500], ["revenue", 100], ["shares", 70]].sort());
  assert.deepEqual(financialsIn(dir, new Set([2]), "2025-12-31"), []);
});
