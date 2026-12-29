import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceFile } from "../src/pack.ts";
import { amounts, balances, borrowed, cashOf, debtOf, ofParties, reportsIn, settled, sheetOnPage, type Line, type Sheet } from "../src/balance.ts";

const sheet = (more: Partial<Sheet> = {}): Sheet => ({ cik: 1, accession: "a", form: "10-Q", filed: "2025-05-08", end: "2025-03-31", sic: 3571, currency: "USD", lines: [["CashAndCashEquivalentsAtCarryingValue", "Cash and cash equivalents", 50], ["Assets", "Total assets", 500], ["LongTermDebtCurrent", "Current portion of long-term debt", 10], ["Liabilities", "Total liabilities", 300], ["LongTermDebtNoncurrent", "Long-term debt", 90], ["StockholdersEquity", "Equity", 200]], ...more });
const owed = (...lines: Line[]): { lines: Line[] } => ({ lines: [["Assets", "Total assets", 1000], ...lines, ["Liabilities", "Total liabilities", null], ["StockholdersEquity", "Equity", 1]] });

test("what is borrowed, by the line's name", () => {
  for (const l of ["Revolving credit facility", "Convertible senior notes, net", "Commercial paper", "Long-term debt, net of debt issuance costs", "Floor plan notes payable", "Current maturities of long-term debt (Note 8)", "Term loan", "Promissory note - related party", "Short-term bank loans", "Long-term debt and finance lease obligations"]) assert.equal(borrowed("*Own", l), true, l);
  for (const l of ["Accounts payable (Note 16)", "Current maturities of operating leases", "Notes receivable", "Convertible preferred stock", "Accrued interest payable", "Operating lease liabilities", "Customer advances", "Cash overdraft", "Due to related parties", "Other liabilities (see Notes 8 and 18)", "Derivative liability, convertible notes"]) assert.equal(borrowed("*Own", l), false, l);
  // Cannot be told from the sheet: unknown, not zero.
  for (const l of ["Accounts and notes payable", "Financing obligations", "Liability related to the sale of future royalties", "Notes payable and other liabilities"]) assert.equal(borrowed("*Own", l), null, l);
});

test("debt: short and long term, totals once, leases not", () => {
  assert.equal(debtOf(owed(["CommercialPaper", "Commercial paper", 5], ["LongTermDebtCurrent", "Term debt", 10], ["OperatingLeaseLiabilityNoncurrent", "Operating lease liabilities", 40], ["LongTermDebtNoncurrent", "Term debt", 80])).debt, 95);
  assert.equal(debtOf(owed(["*A", "Mortgage bonds", 50], ["*B", "Securitization bonds", 20], ["FinanceLeaseLiabilityNoncurrent", "Finance lease liabilities", 3], ["*T", "Total long-term debt", 73])).debt, 70);
  assert.equal(debtOf(owed(["LongTermDebt", "Long-term debt", 100], ["*L", "Less current maturities", 10], ["LongTermDebtNoncurrent", "Long-term debt, net", 90], ["LongTermDebtCurrent", "Current maturities of long-term debt", 10])).debt, 100);
});

test("no debt only when the sheet shows it", () => {
  assert.equal(debtOf(owed(["AccountsPayableCurrent", "Accounts payable", 7])).debt, 0);
  assert.equal(debtOf(owed(["AccountsPayableCurrent", "Accounts payable", 7]), { LongTermDebt: 40 }).debt, null, "the notes know of a debt");
  const holed = (missing: number): { lines: Line[] } => ({ lines: [["Assets", "Total assets", 1000], ["AccountsPayableCurrent", "Accounts payable", 60_000], ["LineOfCredit", "Line of credit", null], ["Liabilities", "Total liabilities", 60_000 + missing], ["StockholdersEquity", "Equity", 1]] });
  assert.equal(debtOf(holed(0)).debt, 0);
  assert.equal(debtOf(holed(40_000)).debt, null, "the empty line has an amount somewhere");
  assert.equal(debtOf({ lines: [["Assets", "Total assets", 5]] }).debt, null);
});

test("borrowings that bear interest are borrowings, interest and deposits are not", () => {
  for (const l of ["Interest-bearing loans and borrowings", "Interest bearing bank borrowings", "Interest-bearing loans and borrowings - Principal portion"]) assert.equal(borrowed("*Own", l), true, l);
  for (const l of ["Interest payable", "Accrued interest", "Interest-bearing loans and borrowings - Interest accrued", "Interest-bearing deposits"]) assert.equal(borrowed("*Own", l), false, l);
  // Tagged as borrowings they are; by the words alone they can hold leases.
  assert.equal(borrowed("LongtermBorrowings", "Interest bearing liabilities"), true);
  assert.equal(borrowed("*InterestBearingLiabilities", "Interest bearing liabilities"), null);
  assert.equal(debtOf(owed(["ShorttermBorrowings", "Interest-bearing loans and borrowings", 30], ["*InterestbearingBorrowings", "Interest-bearing loans and borrowings", 70])).debt, 100);
});

test("PPP is a loan only where the words say so", () => {
  assert.equal(borrowed("OtherLoansPayableCurrent", "PPP loan"), true);
  assert.equal(borrowed("*Ppp", "Paycheck Protection Program"), true);
  assert.equal(borrowed("*PublicPrivatePartnershipPpp", "Public-Private Partnership - PPP"), false);
  assert.equal(borrowed("*Ppp", "PPP, current"), null);
});

test("a debt under another name is counted or unknown, never left out", () => {
  for (const [t, l] of [["*A", "Accounts receivable securitization credit facility"], ["TransfersAccountedForAsSecuredBorrowingsAssociatedLiabilitiesCarryingAmount", "Securitized debt for receivables"], ["*A", "Related party note"], ["*RecourseDebt", "Recourse"], ["*LongTermDebtAndLeasesNet", "Long-term obligations, excluding current portion"], ["*A", "Debt securities and bank borrowings"], ["NotesPayableCurrent", "LIABILITIES: Notes payable"]] as const) assert.equal(borrowed(t, l), true, l);
  for (const [t, l] of [["*A", "Borrowings and derivative financial instruments"], ["*A", "Convertible debt and conversion feature"], ["*A", "Liabilities for sales of future royalties"], ["CurrentFinancialLiabilities", "Financial obligations"], ["*LongTermLoansPayable", "Long-term payable, current"], ["*A", "Litigation financing"]] as const) assert.equal(borrowed(t, l), null, l);
  for (const [t, l] of [["*LiabilitiesOtherThanLongTermDebt", "Total other credits"], ["*A", "Accounts receivable, net"], ["*DebtWithRelatedParties", "Related party payables"], ["*A", "Accounts payable-inventory financing"], ["*A", "Derivative liability, convertible notes"]] as const) assert.equal(borrowed(t, l), false, l);
});

test("no zero where the loans can stand under other financial liabilities, or a line has lost its amount", () => {
  const other = (value: number) => debtOf(owed(["OtherNoncurrentFinancialLiabilities", "Other non-current financial liabilities", value])).debt;
  assert.deepEqual([other(400), other(20)], [null, 0]);
  const blank = (assets: number): { lines: Line[] } => ({ lines: [["Assets", "Total assets", assets], ["AccountsPayableCurrent", "Accounts payable", 60_000], ["LiabilitiesCurrent", "Total current liabilities", 60_000], ["LongTermDebtNoncurrent", "Long-term debt", null], ["CommonStockValue", "Common stock", 40_000], ["StockholdersEquity", "Equity", 40_000], ["LiabilitiesAndStockholdersEquity", "Total", assets]] });
  assert.equal(debtOf(blank(100_000)).debt, 0, "what is owed is all there");
  assert.equal(debtOf(blank(300_000)).debt, null);
});

test("a total counts once, above its parts or after its costs", () => {
  assert.equal(debtOf(owed(["*T", "Bank borrowings and bonds", 100], ["*A", "Bank borrowings of projects", 70], ["*B", "Bonds", 30], ["*C", "Commercial paper", 5])).debt, 105);
  // Near is not enough: two other loans can come close.
  assert.equal(debtOf(owed(["*T", "Warehouse lines of credit", 1_432_000_000], ["*A", "Short-term borrowings", 1_362_000_000], ["*B", "Current maturities of long-term debt", 71_000_000])).debt, 2_865_000_000);
  assert.equal(debtOf(owed(["LongTermDebtGross", "Debt", 1000], ["DebtIssuanceCosts", "Unamortized debt issuance costs", 40], ["LongTermDebt", "Debt less unamortized debt issuance costs", 960])).debt, 1000);
});

test("related parties: a sum and the names in it count once", () => {
  const told = (o: Record<string, number>) => ofParties(new Map(Object.entries(o)));
  assert.deepEqual(told({ RelatedParty: 10, NonrelatedParty: 90 }), { value: 100 });
  assert.deepEqual(told({ Director: 40, ThirdParty: 60 }), { value: 100 });
  assert.deepEqual(told({ RelatedParty: 30, Jones: 10, Smith: 20, NonrelatedParty: 70 }), { value: 100 });
  assert.deepEqual(told({ RelatedParty: 30, Jones: 10 }), { value: 30, all: 40 });
  // Only the sheet can say which: its own total does, or the line is not to be used.
  const lines = (total: number): Line[] => [["Assets", "Total assets", 900_000], ["AccountsPayableCurrent", "Accounts payable", 50_001], ["LoansPayableCurrent", "Loans", 30_000], ["Liabilities", "Total liabilities", total]];
  const open = [{ name: "LoansPayableCurrent", all: 40_000 }];
  assert.equal(debtOf(settled(lines(80_001), open)).debt, 30_000);
  assert.equal(debtOf(settled(lines(90_001), open)).debt, 40_000);
  assert.equal(debtOf(settled(lines(120_001), open)).debt, null);
});

test("in bankruptcy the debt is inside one sum with the rest: unknown", () => {
  const lines = (sum: number): { lines: Line[] } => owed(["LongTermDebtAndCapitalLeaseObligationsCurrent", "Current debt (note 5)", 1], ["LiabilitiesSubjectToCompromise", "Liabilities subject to compromise (note 2)", sum]);
  assert.equal(debtOf(lines(5_093)).debt, null);
  assert.equal(debtOf(lines(0)).debt, 1);
});

test("two reports of one evening: the newer quarter stands last", () => {
  const q1 = sheet({ accession: "0002", end: "2025-03-31", filed: "2025-08-07" });
  const q2 = sheet({ accession: "0001", end: "2025-06-30", filed: "2025-08-07" });
  assert.equal(balances([q1, q2], [], {}).at(-1)!.accession, "0001");
  assert.equal(balances([{ ...q1, accession: "0001" }, { ...q2, accession: "0002" }], [], {}).at(-1)!.accession, "0002");
});

test("the part due within a year that hides in accrued expenses comes from the notes, once", () => {
  const amazon = owed(["AccruedLiabilitiesCurrent", "Accrued expenses and other", 64_709], ["LongTermDebtNoncurrent", "Long-term debt", 58_314]);
  assert.equal(debtOf(amazon, { LongTermDebt: 67_182, LongTermDebtCurrent: 8_494 }).debt, 66_808);
  assert.equal(debtOf(owed(["LongTermDebtCurrent", "Long-term debt, current maturities", 10], ["LongTermDebtNoncurrent", "Long-term debt", 90]), { LongTermDebtCurrent: 10 }).debt, 100);
});

test("cash: without restricted cash and investments", () => {
  assert.equal(cashOf(sheet()).cash, 50);
  assert.equal(cashOf({ lines: [["*C", "Cash, cash equivalents and restricted cash", 70], ["Assets", "Total assets", 100]] }).cash, null);
  assert.equal(cashOf({ lines: [["*C", "Cash, cash equivalents and restricted cash", 70], ["Assets", "Total assets", 100]] }, { CashAndCashEquivalentsAtCarryingValue: 60 }).cash, 60);
  assert.equal(cashOf({ lines: [["Cash", "Cash", 4], ["CashEquivalentsAtCarryingValue", "Cash equivalents", 6], ["Assets", "Total assets", 100]] }).cash, 10);
});

test("banks and insurers are unknown", () => {
  assert.deepEqual(amounts(sheet({ sic: 6022 })), { debt: null, cash: null, why: "a bank, lender, broker or insurer" });
  assert.equal(amounts(sheet({ sic: 6798 })).debt, 100);
});

test("a figure counts from its own filing on; a late restatement of an older quarter never", () => {
  const first = sheet({ accession: "q1" });
  const second = sheet({ accession: "q2", end: "2025-06-30", filed: "2025-08-07" });
  const late = sheet({ accession: "q1a", form: "10-Q/A", filed: "2025-09-01", lines: [["CashAndCashEquivalentsAtCarryingValue", "Cash", 1], ["Assets", "Total assets", 9], ["Liabilities", "Total liabilities", 1]] });
  const rows = balances([late, second, first], [], {});
  assert.deepEqual(rows.map((r) => [r.accession, r.filed, r.end]), [["q1", "2025-05-08", "2025-03-31"], ["q2", "2025-08-07", "2025-06-30"]]);
  // What was known on a day does not depend on what came after.
  assert.deepEqual(balances([first], [], {}), rows.slice(0, 1));
  // A correction of the newest sheet counts from the day it was filed, and does not change the first row.
  const fixed = balances([first, { ...late, filed: "2025-06-02" }], [], {});
  assert.deepEqual(fixed.map((r) => [r.filed, r.cash]), [["2025-05-08", 50], ["2025-06-02", 1]]);
});

test("too old to use, and a report that could not be read", () => {
  assert.equal(balances([sheet()], [], {})[0]!.until, "2025-10-17");
  assert.equal(balances([sheet({ form: "20-F", end: "2024-12-31", filed: "2025-04-30" })], [], {})[0]!.until, "2026-05-05");
  const rows = balances([sheet()], [{ cik: 1, accession: "z", form: "10-Q", filed: "2025-08-07" }, { cik: 1, accession: "y", form: "10-Q/A", filed: "2025-08-09" }], {});
  assert.deepEqual(rows.map((r) => [r.accession, r.debt, r.cash]), [["a", 100, 50], ["z", null, null]]);
});

test("SEC's list, with the dates of a quarter's and of a day's, and its page of one sheet", () => {
  const list = "10-K        Ex Ample Inc 2                    1234        2026-12-09  edgar/data/1234/0000001234-26-000015.txt\n10-Q/A      B Corp      77   2026-12-10  edgar/data/77/0000000077-26-000001.txt\n8-K   C   1234   2026-12-10  edgar/data/1234/x.txt";
  assert.deepEqual(reportsIn(list.replace("2026-12-10  edgar/data/77", "20261210  edgar/data/77")).map((r) => [r.cik, r.form, r.accession]), [[1234, "10-K", "0000001234-26-000015"], [77, "10-Q/A", "0000000077-26-000001"]]);
  const row = (tag: string, label: string, cell: string) => `<tr class="re">\n<td class="pl" style=""><a onclick="Show.showAR( this, 'defref_${tag}', window );">${label}</a></td>\n${cell}<td class="nump">9<span></span></td>\n</tr>`;
  const page = `<table><tr><th class="tl"><div><strong>Consolidated Balance Sheets - USD ($)<br> $ in Thousands</strong></div></th><th class="th"><div>Oct. 31, 2026</div></th><th class="th"><div>Jan. 31, 2026</div></th></tr>${row("us-gaap_AssetsAbstract", "Assets", '<td class="text">&#160;</td>')}${row("us-gaap_Cash", "Cash", '<td class="nump">$ 1,020<span></span></td>')}${row("us-gaap_Assets", "Total assets", '<td class="nump">5,000</td>')}${row("abc_Loan", "Bank loan", '<td class="nump">300</td>')}${row("us-gaap_NotesPayable", "Note", '<td class="text">&#160;</td>')}${row("us-gaap_StockholdersEquity", "Deficit", '<td class="num">(7)</td>')}</table>`;
  assert.deepEqual(sheetOnPage(page), { end: "2026-10-31", currency: "USD", lines: [["Cash", "Cash", 1_020_000], ["Assets", "Total assets", 5_000_000], ["*Loan", "Bank loan", 300_000], ["NotesPayable", "Note", null], ["StockholdersEquity", "Deficit", -7_000]] });
  assert.equal(sheetOnPage(page.replace("Balance Sheets", "Balance Sheets (Parenthetical)")), null);
});

test("the file: from the evening of the filing day, the last report before the first session kept", () => {
  const row = (filed: string, accession: string) => ({ cik: 5, end: "2024-03-31", until: "2025-01-01", debt: 1, cash: null, currency: "EUR", form: "10-Q", accession, filed });
  const f = balanceFile([row("2023-11-01", "old"), row("2024-05-09", "last"), row("2024-08-08", "new"), { ...row("2024-08-08", "other"), cik: 6 }], [{ cik: 5 } as never], "2026-12-26");
  assert.deepEqual([f.accession, f.at, f.currencies, f.cash], [["last", "new"], [Date.parse("2024-05-10T02:00:00Z") / 1000, Date.parse("2024-08-09T02:00:00Z") / 1000], ["EUR"], [null, null]]);
});
