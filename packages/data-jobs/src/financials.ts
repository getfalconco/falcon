/**
 * What a company earned, spent, has and owes, from its yearly and quarterly reports: twelve figures a period, each as it
 * was first filed. Read along with the balance sheets from SEC's financial statement files (balance.ts), and for the
 * reports of the running month from SEC's list of one company's figures. research/financials/README.md has the rules,
 * their reasons and how often they were right. PACK.md says how the file is laid out.
 *
 * Three steps: `pick` finds a filing's line for each figure, `rowsOf` puts the filings of a company in order and works
 * out what was not filed alone, `packed` writes the file.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { nyInstant } from "./calendar.ts";
import { amounts, FIRST, isLender, months, notesOf, quarters, readBalances, readLines, REPORTS, sheetFile, type Along, type Beside, type Facts, type Notes, type Sheet } from "./balance.ts";
import { knownAt } from "./insider.ts";

export const FIGURES = ["revenue", "grossProfit", "operatingIncome", "netIncome", "eps", "operatingCash", "capitalSpending", "freeCash", "cash", "debt", "equity", "shares", "impairment"] as const;
export type Figure = (typeof FIGURES)[number];
/** Read from the lines of a filing. Cash and debt come from the balance sheet reader, free cash flow from two of these, shares from the cover. */
export type Lined = "revenue" | "grossProfit" | "operatingIncome" | "netIncome" | "eps" | "operatingCash" | "capitalSpending" | "equity";
export const LINED: readonly Lined[] = ["revenue", "grossProfit", "operatingIncome", "netIncome", "eps", "operatingCash", "capitalSpending", "equity"];

/**
 * The tags that are tried for a figure, in this order; the first one on the statement counts. `alone`: only when no
 * other line of the statement is of the same kind, for then it is one part of several.
 */
export const TAGS: Readonly<Record<Lined, { first: readonly string[]; alone?: readonly string[] }>> = {
  // "Revenues" is the total where a company also shows sales to customers apart from rents, interest or hedges. Without excise tax before with it.
  revenue: {
    first: ["Revenues", "Revenue"],
    alone: ["RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenueFromContractsWithCustomers", "SalesRevenueNet", "RegulatedAndUnregulatedOperatingRevenue", "RealEstateRevenueNet", "HealthCareOrganizationRevenue", "RevenueNotFromContractWithCustomer", "OperatingLeaseLeaseIncome", "RevenueMineralSales", "OilAndGasRevenue"],
  },
  grossProfit: { first: ["GrossProfit"] },
  operatingIncome: { first: ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"] },
  // What belongs to the company's own shareholders. `ProfitLoss` holds the part of others in its subsidiaries: only without such a part, or less it.
  netIncome: { first: ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent"], alone: ["ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"] },
  // Of continuing operations only where there are no others.
  eps: { first: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "DilutedEarningsLossPerShare", "BasicAndDilutedEarningsLossPerShare"], alone: ["IncomeLossFromContinuingOperationsPerDilutedShare", "IncomeLossFromContinuingOperationsPerBasicAndDilutedShare", "DilutedEarningsLossPerShareFromContinuingOperations"] },
  operatingCash: { first: ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"], alone: ["NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashFlowsFromUsedInOperatingActivitiesContinuingOperations"] },
  // Property, equipment and similar long-lived things, as the company's own line has it. Lines of their own for software, for equipment to be leased out and for companies bought do not count.
  capitalSpending: {
    first: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"],
    alone: ["PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireMachineryAndEquipment", "PaymentsToAcquireOtherProductiveAssets", "PaymentsToExploreAndDevelopOilAndGasProperties", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"],
  },
  // Of the company's own shareholders, like net income.
  equity: { first: ["StockholdersEquity", "EquityAttributableToOwnersOfParent", "PartnersCapital", "MembersEquity", "AssetsNet"], alone: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Equity", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest"] },
};
/** Tags that mean the same thing: a quarter may be worked out from a year under one and nine months under another. */
const SAME: readonly (readonly string[])[] = [["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"], ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"]];

const OTHERS = {
  netIncome: ["NetIncomeLossAttributableToNoncontrollingInterest", "NetIncomeLossAttributableToRedeemableNoncontrollingInterest", "NetIncomeLossAttributableToNonredeemableNoncontrollingInterest", "ProfitLossAttributableToNoncontrollingInterests"],
  equity: ["MinorityInterest", "NoncontrollingInterests", "PartnersCapitalAttributableToNoncontrollingInterest"],
} as const;
const STATEMENTS: Readonly<Record<Lined, RegExp>> = { revenue: /^(?:IS|CI|UN)$/, grossProfit: /^(?:IS|CI|UN)$/, operatingIncome: /^(?:IS|CI|UN)$/, netIncome: /^(?:IS|CI|CF|UN)$/, eps: /^(?:IS|CI|UN)$/, operatingCash: /^(?:CF|UN)$/, capitalSpending: /^(?:CF|UN)$/, equity: /^(?:BS|UN)$/ };

/* ------------------------------------------------------------------ one filing */

/** A month as a number, for periods end on a month's last day: SEC rounds a 52 week year to it. */
export const monthOf = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
export const endOf = (month: number): string => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).toISOString().slice(0, 10);
/** The month whose end is nearest, as SEC rounds. */
export function nearestMonth(day: string): number {
  const m = monthOf(day);
  const last = Number(endOf(m).slice(8));
  const d = Number(day.slice(8));
  return last - d < d ? m : m - 1;
}

/** `months`: how long the period is, 0 for a moment. */
export type Value = [end: number, months: number, value: number];
export type FaceLine = { tag: string; /** The company's own tag. */ own: boolean; statement: string; place: number; label: string; values: Value[] };
/** `out`: worked out inside the filing, one line less another. */
export type Picked = { tag: string; out?: 1; v: Value[] };
export type Filed = {
  cik: number; accession: string; form: string; filed: string;
  /** When SEC accepted it, in seconds. */
  at: number;
  /** The month its period ends with. */
  end: number;
  sic: number | null; currency: string;
  /** Its statements have words of a fund. Insurers use some of them too: `isFund` decides. */
  fund?: 1;
  /** Shares are of several classes. `shares`: the sum of the classes on the balance sheet, to compare. */
  classes?: number;
  figures: Partial<Record<Lined | "impairment", Picked>>;
  /** Shares outstanding on the balance sheet, where they are of one class. */
  issued?: number;
};

const TOTAL = /^total (?:(?:net|operating|consolidated|company) )*(?:revenues?|sales)\b/;
const NOT_TOTAL = /\bcosts?\b|expenses?\b(?! *\))|other income|\btax|before|gains?\b|percent|deduct|returns/;
const plain = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\([^)]*\bnotes? [^)]*\)?/g, " ").replace(/[:*]/g, " ").replace(/\s+/g, " ").trim();
const OPERATING = /^(?:total )?(?:net )?(?:operating (?:income|profit|earnings|loss)(?: ?[(/]? ?(?:loss|income)\)?)?|(?:income|profit|earnings|loss)(?: ?[(/]? ?(?:loss|income)\)?)? from operations)$/;
const PROPERTY = /capital expenditure|\b(?:purchases?|acquisitions?|additions?|payments?|expenditures?|investments?)\b.*\b(?:property|properties|equipment|plant|fixed assets|vessels?|aircraft|machinery|capital assets)\b/;
const NOT_PROPERTY = /proceeds|sales? of|dispos|software|intangible|leased|lease|business|non-?cash|accrued|accounts payable|unpaid|deposits? |real estate|investment propert|insurance|financ/;
const SALES = /^(?:.*Revenue.*|InterestAndDividendIncomeOperating|OperatingLeaseLeaseIncome)$/;
const NOT_SALES = /Cost|Expense|(?<!Assessed)Tax|Marketing|Deferred|Gain|Proceeds|Percent|Related|OtherIncome|Interest(?!AndDividend)|Reserve|Impair|Allowance/;
const isSale = (l: Pick<FaceLine, "tag" | "own" | "label">) => (l.own ? /revenue|sales/.test(plain(l.label)) : SALES.test(l.tag) && !NOT_SALES.test(l.tag));
/** A payment for property or equipment, by its tag or by its words. */
const isProperty = (l: Pick<FaceLine, "tag" | "own" | "label">) => {
  const label = plain(l.label);
  if (!l.own && l.tag !== "PaymentsToAcquireOtherProductiveAssets") return [...TAGS.capitalSpending.first, ...TAGS.capitalSpending.alone!].includes(l.tag);
  return PROPERTY.test(label) && !NOT_PROPERTY.test(label);
};
const FUND = /^(?:GrossInvestmentIncomeOperating|NetInvestmentIncome|NetInvestmentIncomeLoss|InvestmentIncomeOperatingAfterExpenseAndTax|InvestmentCompany\w+|IncreaseDecreaseInNetAssetsFromOperations|NetAssetValuePerShare)$/;

/** Whether a line has to be kept for `pick`. */
const wanted = new Set<string>([...LINED.flatMap((f) => [...TAGS[f].first, ...(TAGS[f].alone ?? [])]), ...OTHERS.netIncome, ...OTHERS.equity, "EarningsPerShareBasic", "BasicEarningsLossPerShare", "PreferredStockDividendsIncomeStatementImpact", "PreferredStockDividendsAndOtherAdjustments", "DividendsPreferredStock", "IncomeLossFromDiscontinuedOperationsNetOfTax", "IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity", "ProfitLossFromDiscontinuedOperations", "CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations", "CashFlowsFromUsedInOperatingActivitiesDiscontinuedOperations"]);
const matters = (tag: string, own: boolean, label: string, statement: string) =>
  own ? (statement === "CF" ? PROPERTY.test(plain(label)) : TOTAL.test(plain(label)) || OPERATING.test(plain(label)) || /revenue|sales/.test(plain(label))) : wanted.has(tag) || FUND.test(tag) || (SALES.test(tag) && !NOT_SALES.test(tag));

const at = (l: FaceLine, end: number): number | undefined => l.values.filter((v) => v[0] === end).sort((a, b) => a[1] - b[1])[0]?.[2];

/** One line less others, for the periods in which all of them have a value. */
function less(whole: FaceLine, parts: readonly FaceLine[]): Value[] {
  return whole.values.flatMap(([end, months, value]): Value[] => {
    const all = parts.map((p) => p.values.find((v) => v[0] === end && v[1] === months)?.[2]);
    return all.some((n) => n === undefined) ? [] : [[end, months, value - all.reduce<number>((n, x) => n + x!, 0)]];
  });
}

/**
 * The line of a filing for each figure, or none. `before`: the lines the company's last filing had, for a list of figures
 * that does not say which of them stand on a statement. `netAssets`: see `isFund`. Pure.
 */
export function pick(lines: readonly FaceLine[], end: number, sic: number | null, before?: Partial<Record<Lined, Picked>>, netAssets = false): Partial<Record<Lined, Picked>> {
  const out: Partial<Record<Lined, Picked>> = {};
  const lender = isLender(sic);
  const fund = isFund(wordsOfFund(lines), sic, netAssets);
  for (const figure of LINED) {
    if ((lender || fund) && (figure === "revenue" || figure === "grossProfit" || figure === "operatingIncome")) continue;
    const mine = lines.filter((l) => STATEMENTS[figure].test(l.statement) || l.statement === "");
    // Some funds put what their investments paid for each share under the tag for earnings per share.
    const now = mine.filter((l) => at(l, end) !== undefined && !(figure === "eps" && /investment income/.test(plain(l.label))));
    const of = (tag: string) => now.find((l) => l.tag === tag && !l.own);
    const some = (tags: readonly string[]) => tags.flatMap((t) => (at(of(t) ?? NONE, end) ? [of(t)!] : []));
    const set = (l: FaceLine | undefined, v = l?.values) => {
      if (l && v?.length && !out[figure]) out[figure] = { tag: l.own ? `*${l.tag}` : l.tag, v };
    };
    const { first, alone = [] } = TAGS[figure];
    const known = before?.[figure];
    // That list also has totals out of the notes: only the very lines of the last statement count, the rest waits for SEC's next file.
    if (before) {
      const [whole, part] = known?.tag.split(" - ").map(of) ?? [];
      if (whole && !known!.out) set(whole);
      else if (whole && part) out[figure] = { ...known!, v: less(whole, [part]) };
      continue;
    }
    if (figure === "revenue") {
      const totals = now.filter((l) => TOTAL.test(plain(l.label)) && !NOT_TOTAL.test(plain(l.label)));
      set(totals.find((l) => first.includes(l.tag)) ?? totals.at(-1));
      if (out.revenue) continue;
      // "Total revenues and other income" holds gains from sales of property and the like.
      const more = (l: FaceLine) => /other income/.test(plain(l.label));
      const whole = first.map(of).find((l) => l && (!more(l) || !now.some((x) => x !== l && isSale(x) && !more(x))));
      const parts = now.filter((l) => at(l, end) && l !== whole && isSale(l) && !NOT_TOTAL.test(plain(l.label)));
      if (whole) {
        // A total is not less than one of its parts.
        if (!parts.some((l) => alone.includes(l.tag) && at(l, end)! > at(whole, end)! * 1.001)) set(whole);
        continue;
      }
      const sole = alone.map(of).find((l) => l && at(l, end) !== undefined);
      if (sole && !parts.some((l) => l.tag !== sole.tag && !(l.tag === "RevenueFromContractWithCustomerIncludingAssessedTax" && sole.tag === "RevenueFromContractWithCustomerExcludingAssessedTax"))) set(sole);
      else if (!sole && parts.length === 1 && /^(?:net |total )?(?:revenues?|sales)(?:,? net)?$/.test(plain(parts[0]!.label))) set(parts[0]);
      continue;
    }
    if (figure === "netIncome" || figure === "equity") {
      set(first.map(of).find(Boolean));
      if (out[figure]) continue;
      const whole = of(alone[0]!) ?? (figure === "equity" ? (of(alone[1]!) ?? of(alone[2]!)) : undefined);
      // Under the general tag of the international rules a line above the part of others does not hold it.
      const theirs = some(OTHERS[figure]).filter((l) => !(whole?.tag === "Equity" && l.place > whole.place));
      if (whole && !theirs.length) set(whole);
      else if (whole && theirs.length === 1) {
        const v = less(whole, theirs);
        if (v.some((x) => x[0] === end)) out[figure] = { tag: `${whole.tag} - ${theirs[0]!.tag}`, out: 1, v };
      } else if (!whole && figure === "netIncome" && !some(["PreferredStockDividendsIncomeStatementImpact", "PreferredStockDividendsAndOtherAdjustments", "DividendsPreferredStock"]).length) set(of(alone[1]!));
      continue;
    }
    set(first.map(of).find(Boolean));
    if (out[figure]) continue;
    if (figure === "eps") {
      set(["EarningsPerShareBasic", "BasicEarningsLossPerShare"].map(of).find((l) => l && /dilut/i.test(l.label)));
      if (!some(["IncomeLossFromDiscontinuedOperationsNetOfTax", "IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity", "ProfitLossFromDiscontinuedOperations"]).length) set(alone.map(of).find(Boolean));
    } else if (figure === "operatingCash") {
      if (!some(["CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations", "CashFlowsFromUsedInOperatingActivitiesDiscontinuedOperations"]).length) set(alone.map(of).find(Boolean));
    } else if (figure === "operatingIncome") set(now.find((l) => l.own && OPERATING.test(plain(l.label))));
    else if (figure === "capitalSpending") {
      const spent = now.filter((l) => at(l, end) && isProperty(l));
      if (new Set(spent.map((l) => l.tag)).size === 1) set(spent[0]);
    }
  }
  if (out.capitalSpending) out.capitalSpending.v = out.capitalSpending.v.map(([e, m, v]) => [e, m, Math.abs(v)]);
  // Two lines of one kind, each with an amount: neither is the whole.
  const capital = out.capitalSpending;
  if (capital && !before?.capitalSpending) {
    const most = Math.abs(capital.v.find((v) => v[0] === end)?.[2] ?? 0) * 0.02;
    if (lines.some((l) => l.statement === "CF" && Math.abs(at(l, end) ?? 0) > most && (l.own ? `*${l.tag}` : l.tag) !== capital.tag && isProperty(l))) delete out.capitalSpending;
  }
  return out;
}
const NONE: FaceLine = { tag: "", own: false, statement: "", place: 0, label: "", values: [] };
const wordsOfFund = (lines: readonly FaceLine[]) => lines.some((l) => !l.own && FUND.test(l.tag) && l.values.length > 0);
/** Where a company has equity, the balance sheet of a fund ends with net assets. Not those in liquidation, nor those of somebody else. */
const NET_ASSETS = /^(?:total )?net assets?\b(?! (?:in|of|held|related|attributable))|^net asset value\b/;
export const tellsNetAssets = (label: string): boolean => NET_ASSETS.test(plain(label));
/**
 * The one place that says what a fund is. It has no sales; what it earns on its investments is something else. Of SEC's
 * industry codes 6726 is for funds. Commodity trusts have 6221 and lending funds none at all: there the words of the
 * statements count. Insurers and some others use these words too, and a few funds have the code of something else: with
 * any other code it is a fund only when its balance sheet is one of net assets. Pure.
 */
export const isFund = (words: boolean, sic: number | null, netAssets: boolean): boolean => sic === 6726 || (words && (!sic || sic === 6221 || netAssets));

/* ------------------------------------------------------------------ from SEC's files */

const YEARLY = /^(?:10-K|10-KT|20-F|40-F)(?:\/A)?$/;
export const isForeign = (form: string) => /^(?:20-F|40-F)/.test(form);
/** So many months back a filing's own older figures count: three years of income, and the quarter a year before. */
const BACK = 36;
const COUNT = "CommonStockSharesOutstanding";

/** What of a filing's values can be used: nothing that ends after it was filed, and a year only from a yearly report. */
function usable(v: readonly Value[], f: { form: string; filed: string; end: number }, moment: boolean): Value[] {
  const last = Math.max(f.end, monthOf(f.filed));
  const out = v.filter(([end, months]) => end <= last && end >= f.end - BACK && (moment ? months === 0 : months === 12 ? YEARLY.test(f.form) : !isForeign(f.form) && [3, 6, 9].includes(months)));
  return [...new Map(out.map((x) => [`${x[0]} ${x[1]}`, x])).values()].sort((a, b) => b[0] - a[0] || a[1] - b[1]);
}

/** The currency most of the values are in: some reports add a second one for the reader's convenience. */
function currencyOf(units: Iterable<string>): string {
  const n = new Map<string, number>();
  for (const u of units) n.set(u, (n.get(u) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
}

export type Raw = { end: number; months: number; value: number; unit: string };
type Head = Omit<Filed, "figures" | "currency">;
type RawLine = Omit<FaceLine, "values"> & { raw: Raw[] };
export function filedFrom(head: Head, lines: readonly RawLine[], before?: Filed["figures"], netAssets = false): Filed {
  const currency = currencyOf([...new Set(lines.map((l) => l.raw))].flatMap((raw) => raw.map((r) => r.unit)));
  const own = lines.map(({ raw, ...l }): FaceLine => ({ ...l, values: raw.filter((r) => r.unit === currency).map((r) => [r.end, r.months, r.value]) }));
  // Some name a wrong day for their own period: then it is the newest one with a value that can be true.
  const ends = own.flatMap((l) => l.values.map((v) => v[0])).filter((e) => e <= monthOf(head.filed));
  const end = ends.includes(head.end) || !ends.length ? head.end : Math.max(...ends);
  const figures: Filed["figures"] = {};
  for (const [figure, p] of Object.entries(pick(own, end, head.sic, before, netAssets)) as Array<[Lined, Picked]>) {
    const v = usable(p.v, { ...head, end }, figure === "equity");
    if (v.length) figures[figure] = { ...p, v };
  }
  return { ...head, end, currency, ...(wordsOfFund(own) && { fund: 1 as const }), figures };
}

const dayOf = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

/** Reads along with `sheetsIn` and has the figures of every yearly and quarterly report in the file afterwards. */
export function figuresAlong(): Along & { drafts: () => Array<[Head, RawLine[], netAssets: boolean]>; filed: () => Filed[] } {
  type Draft = { head: Head; lines: Map<string, RawLine>; raw: Map<string, Raw[]>; classes: Map<string, number>; netAssets: boolean };
  const drafts = new Map<string, Draft>();
  const read = () =>
    [...drafts.values()].map(({ head, lines, classes, netAssets }): [Head, RawLine[], boolean] => [
      { ...head, ...(classes.size > 1 && { classes: [...classes.values()].reduce((n, x) => n + x, 0) }) },
      [...lines.values()].sort((a, b) => a.place - b.place),
      netAssets,
    ]);
  return {
    filing(r) {
      const form = r("form");
      if (!REPORTS.test(form) || form.startsWith("6-K") || !r("period")) return;
      const [, date, h, m, s] = /^(\d{4}-\d\d-\d\d) (\d\d):(\d\d):(\d\d)/.exec(r("accepted")) ?? [];
      const filed = dayOf(r("filed"));
      const at = date ? nyInstant(date, Number(h) * 60 + Number(m)) / 1000 + Number(s) : knownAt(filed);
      drafts.set(r("adsh"), { head: { cik: Number(r("cik")), accession: r("adsh"), form, filed, at, end: monthOf(dayOf(r("period"))), sic: Number(r("sic")) || null }, lines: new Map(), raw: new Map(), classes: new Map(), netAssets: false });
    },
    line(r) {
      const d = drafts.get(r("adsh"));
      const statement = r("stmt");
      if (!d || r("inpth") === "1" || !/^(?:IS|CI|CF|BS|UN)$/.test(statement)) return;
      const [tag, own] = [r("tag"), r("version") === d.head.accession];
      if (statement === "BS" && tellsNetAssets(r("plabel"))) d.netAssets = true;
      if (!matters(tag, own, r("plabel"), statement)) return;
      const [id, key] = [`${tag}|${r("version")}`, `${tag}|${r("version")}|${statement}`];
      if (!d.raw.has(id)) d.raw.set(id, []);
      if (!d.lines.has(key)) d.lines.set(key, { tag, own, statement, place: Number(r("report")) * 1000 + Number(r("line")), label: r("plabel"), raw: d.raw.get(id)! });
    },
    figure(r, part) {
      const d = drafts.get(r("adsh"));
      if (!d || r("coreg") || r("value") === "") return;
      const value = Number(r("value"));
      if (r("tag") === COUNT && r("uom") === "shares" && monthOf(dayOf(r("ddate"))) === d.head.end) {
        if (!part) d.head.issued ??= value;
        else if (/Class/.test(part) && value > 0 && !d.classes.has(part)) d.classes.set(part, value);
        return;
      }
      const raw = part || !/^[A-Z]{3}$/.test(r("uom")) ? undefined : d.raw.get(`${r("tag")}|${r("version")}`);
      const [end, months, unit] = [monthOf(dayOf(r("ddate"))), Number(r("qtrs")) * 3, r("uom")];
      // The monthly files have a figure again as the text rounds it, after the exact one.
      if (raw && !raw.some((x) => x.end === end && x.months === months && x.unit === unit)) raw.push({ end, months, value, unit });
    },
    drafts: read,
    filed: () => read().map(([head, lines, netAssets]) => filedFrom(head, lines, undefined, netAssets)),
  };
}

/** A report of the running month, from SEC's list of all figures of its company. `before`: the company's last one out of SEC's files; without one every figure waits for the next file. Pure. */
export function filedIn({ facts }: Facts, report: { cik: number; accession: string; form: string; filed: string; end: string }, sic: number | null, before?: Filed): Filed | null {
  const lines: RawLine[] = [];
  for (const family of ["us-gaap", "ifrs-full"]) {
    for (const [tag, { units }] of Object.entries(facts?.[family] ?? {})) {
      if (!matters(tag, false, "", "")) continue;
      const raw = Object.entries(units).flatMap(([unit, all]) =>
        all.flatMap((f): Raw[] => (f.accn === report.accession && /^[A-Z]{3}(?:\/shares)?$/.test(unit) ? [{ end: nearestMonth(f.end), months: f.start ? Math.round((Date.parse(f.end) - Date.parse(f.start)) / 86_400_000 / 91.3) * 3 : 0, value: f.val, unit: unit.slice(0, 3) }] : [])),
      );
      if (raw.length) lines.push({ tag, own: false, statement: "", place: 0, label: "", raw });
    }
  }
  const { cik, accession, form, filed } = report;
  return lines.length ? filedFrom({ cik, accession, form, filed, at: knownAt(filed), end: nearestMonth(report.end), sic }, lines, before?.figures ?? {}) : null;
}

/** Shares outstanding from the covers of a company's reports, by filing: the day they were counted and how many. Pure. */
export function coversIn({ facts }: Facts): Record<string, [day: string, count: number]> {
  const out: Record<string, [string, number]> = {};
  for (const f of facts?.dei?.EntityCommonStockSharesOutstanding?.units.shares ?? []) if (f.val > 0 && !(out[f.accn] && out[f.accn]![0] > f.end)) out[f.accn] = [f.end, f.val];
  return out;
}

/** One loss is told under several of these, and one of them can hold another: so the largest counts, never a sum. */
const IMPAIRMENTS = ["AssetImpairmentCharges", "GoodwillAndIntangibleAssetImpairment", "GoodwillImpairmentLoss", "TangibleAssetImpairmentCharges", "OtherAssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse", "ImpairmentOfIntangibleAssetsExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived", "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill", "ImpairmentOfRealEstate", "ImpairmentOfOilAndGasProperties"];
/** What was written off in one go, before tax, by filing: only in dollars and for the whole company. Pure. */
export function impairmentsIn({ facts }: Facts): Record<string, Value[]> {
  const most = new Map<string, Map<string, Value>>();
  for (const tag of IMPAIRMENTS) {
    for (const f of facts?.["us-gaap"]?.[tag]?.units.USD ?? []) {
      const months = f.start ? Math.round((Date.parse(f.end) - Date.parse(f.start)) / 86_400_000 / 91.3) * 3 : 0;
      if (!(f.val > 0) || ![3, 6, 9, 12].includes(months)) continue;
      const end = nearestMonth(f.end);
      const own = most.get(f.accn) ?? most.set(f.accn, new Map()).get(f.accn)!;
      if (f.val > (own.get(`${end} ${months}`)?.[2] ?? 0)) own.set(`${end} ${months}`, [end, months, f.val]);
    }
  }
  return Object.fromEntries([...most].map(([accession, own]) => [accession, [...own.values()]]));
}

/* ------------------------------------------------------------------ one company */

/**
 * One figure as one filing told it. `end`: a month (`monthOf`), for shares the day they were counted as days since 1970.
 * `filing`: its place among the company's filings. `worked`: not filed like this; `other` is the second filing it is
 * worked out from, when there are two.
 */
export type Row = { figure: Figure; end: number; months: number; value: number; filing: number; tag: string; worked: boolean; other?: number };
export type CompanyRows = { cik: number; kind: "company" | "lender" | "fund"; foreign: boolean; filings: Array<Pick<Filed, "accession" | "form" | "at" | "end" | "currency">>; rows: Row[] };
/** What `amounts` says about a filing's balance sheet. `netAssets`: see `isFund`. */
export type Weighed = { end: string; debt: number | null; cash: number | null; currency: string; netAssets?: boolean };
export type Sheets = ReadonlyMap<string, Weighed>;

/** In what a figure was written: whole thousands, whole millions. */
const unitOf = (n: number) => (n % 1e6 === 0 ? 1e6 : n % 1e3 === 0 ? 1e3 : 1);
/** The same figure, maybe rounded to larger units. */
const same = (figure: Figure, a: number, b: number) => a === b || Math.abs(a - b) <= (figure === "eps" ? 0.0051 : Math.min(1.01 * Math.max(unitOf(a), unitOf(b)), Math.max(Math.abs(a), Math.abs(b)) * 0.05));
const together = (a: string, b: string) => a === b || SAME.some((s) => s.includes(a) && s.includes(b));
const thousandfold = (a: number, b: number) => a !== 0 && b !== 0 && [1e3, 1e6].some((k) => Math.abs(a / b / k - 1) < 0.01 || Math.abs((b / a / k) - 1) < 0.01);

type Version = { value: number; filing: number; tag: string; /** Grows when a filing tells older periods anew. */ basis: number; seen: number; row: Row };

/**
 * A company's figures in the order in which they became known: the first time a period is told, and again only when a
 * later filing tells it differently. Of two filings at one moment the one with the lower number comes first. Pure.
 */
export function rowsOf(all: readonly Filed[], sheets: Sheets, covers: Readonly<Record<string, readonly [string, number]>>): CompanyRows {
  const filed = [...all].sort((a, b) => a.at - b.at || a.accession.localeCompare(b.accession));
  const rows: Row[] = [];
  const now = new Map<string, Version>();
  const basis = new Map<Figure, number>();
  const key = (f: Figure, end: number, months: number) => `${f} ${end} ${months}`;
  const get = (f: Figure, end: number, months: number) => now.get(key(f, end, months));
  const say = (row: Row, seen = 1) => {
    rows.push(row);
    now.set(key(row.figure, row.end, row.months), { value: row.value, filing: row.filing, tag: row.tag, basis: basis.get(row.figure) ?? 0, seen, row });
  };
  const money = (a: Version, b: Version) => filed[a.filing]!.currency === filed[b.filing]!.currency;

  let lastCover = 0;
  filed.forEach((f, filing) => {
    const sheet = sheets.get(f.accession);
    const told: Array<[Figure, Picked]> = (Object.entries(f.figures) as Array<[Figure, Picked]>).slice();
    for (const figure of ["cash", "debt"] as const) if (sheet && sheet[figure] !== null && sheet.currency === f.currency) told.push([figure, { tag: "", v: [[nearestMonth(sheet.end), 0, sheet[figure]!]] }]);

    // A filing with everything a thousand times too large or small, against what two others said.
    const against = told.flatMap(([figure, { v }]) => (figure === "eps" ? [] : v.flatMap(([end, months, value]) => {
      const old = get(figure, end, months);
      return old && old.seen > 1 && value && filed[old.filing]!.currency === f.currency ? [thousandfold(value, old.value)] : [];
    })));
    if (against.length > 1 && against.filter(Boolean).length > against.length / 2) return;

    const touched = new Set<number>();
    for (const [figure, { tag, out, v }] of told) {
      const older = v.map(([end, months, value]) => [get(figure, end, months), value] as const);
      if (older.some(([old, value]) => old && old.row.other === undefined && !same(figure, old.value, value))) basis.set(figure, (basis.get(figure) ?? 0) + 1);
      for (const [end, months, value] of v) {
        const old = get(figure, end, months);
        touched.add(end);
        if (old && old.row.other === undefined && same(figure, old.value, value) && filed[old.filing]!.currency === f.currency) Object.assign(old, { basis: basis.get(figure) ?? 0, seen: old.seen + 1 });
        else say({ figure, end, months, value, filing, tag, worked: !!out });
      }
    }

    // A quarter that was not filed alone: the longer period less the shorter one that began on the same day. Not for
    // earnings per share, and only when no older period was told anew in between.
    for (const figure of ["revenue", "grossProfit", "operatingIncome", "netIncome", "operatingCash", "capitalSpending"] as const) {
      for (const end of new Set([...touched].flatMap((e) => [e, e + 3]))) {
        const direct = get(figure, end, 3);
        if (direct && direct.row.other === undefined) continue;
        for (const months of [6, 9, 12]) {
          const [long, short] = [get(figure, end, months), get(figure, end - 3, months - 3)];
          if (!long || !short || long.basis !== short.basis || !money(long, short) || !together(long.tag, short.tag)) continue;
          const value = long.value - short.value;
          if ((figure === "revenue" || figure === "capitalSpending") && value < 0) continue;
          const [last, first] = long.filing >= short.filing ? [long, short] : [short, long];
          if (!direct || !same(figure, direct.value, value)) say({ figure, end, months: 3, value, filing: Math.max(last.filing, filing), tag: long.tag, worked: true, other: first.filing });
          break;
        }
      }
    }
    for (const end of new Set([...touched].flatMap((e) => [e, e + 3]))) {
      for (const months of [3, 6, 9, 12]) {
        const [made, spent, old] = [get("operatingCash", end, months), get("capitalSpending", end, months), get("freeCash", end, months)];
        if (!made || !spent || !money(made, spent)) continue;
        const value = made.value - spent.value;
        if (!old || !same("freeCash", old.value, value)) say({ figure: "freeCash", end, months, value, filing: Math.max(made.filing, spent.filing), tag: "", worked: true, ...(made.filing !== spent.filing && { other: Math.min(made.filing, spent.filing) }) });
      }
    }

    const cover = covers[f.accession];
    // With several classes the cover can name one of them only.
    // The balance sheet can count otherwise than the cover, without shares a trust holds: far from the last cover it is unknown.
    const near = !lastCover || (f.issued && Math.abs(f.issued / lastCover - 1) < 0.1);
    const count = cover && (!f.classes || Math.abs(cover[1] / f.classes - 1) < 0.1) ? cover : !cover && !f.classes && f.issued && near ? ([endOf(f.end), f.issued] as const) : null;
    if (cover) lastCover = cover[1];
    if (count && count[0] <= f.filed) {
      const end = Date.parse(count[0]) / 86_400_000;
      const old = get("shares", end, 0);
      if (!old || old.value !== count[1]) say({ figure: "shares", end, months: 0, value: count[1], filing, tag: cover ? "EntityCommonStockSharesOutstanding" : COUNT, worked: false });
    }
  });
  const last = filed.at(-1);
  // By its last report, and the last balance sheet that was read of it.
  const netAssets = filed.findLast((f) => sheets.has(f.accession));
  const fund = !!last && isFund(!!last.fund, last.sic, !!netAssets && !!sheets.get(netAssets.accession)!.netAssets);
  return {
    cik: last?.cik ?? 0,
    kind: fund ? "fund" : isLender(last?.sic ?? null) ? "lender" : "company",
    foreign: isForeign(filed.filter((f) => YEARLY.test(f.form)).at(-1)?.form ?? ""),
    filings: filed.map(({ accession, form, at, end, currency }) => ({ accession, form, at, end, currency })),
    rows,
  };
}

/* ------------------------------------------------------------------ the file */

/**
 * One file for all companies, so that a reader takes only the bytes of the one it is asked about: the length of the
 * head (four bytes), the head as JSON, then each company as deflated JSON. Pure.
 */
export function packed(companies: readonly CompanyRows[], about: { built: string; through: string; hidden: readonly Figure[] }): Buffer {
  const list = () => {
    const all: string[] = [];
    const places = new Map<string, number>();
    return { all, of: (s: string) => places.get(s) ?? (places.set(s, all.length), all.push(s) - 1) };
  };
  const [tags, forms, currencies] = [list(), list(), list()];
  const blocks: Buffer[] = [];
  const places: Record<string, [number, number]> = {};
  let start = 0;
  for (const c of companies) {
    if (!c.rows.length) continue;
    const column = (f: (r: Row) => number) => c.rows.map(f);
    const body = {
      kind: c.kind, foreign: c.foreign,
      filings: { accession: c.filings.map((f) => f.accession), form: c.filings.map((f) => forms.of(f.form)), at: c.filings.map((f) => f.at), end: c.filings.map((f) => f.end), currency: c.filings.map((f) => currencies.of(f.currency)) },
      rows: { figure: column((r) => FIGURES.indexOf(r.figure)), end: column((r) => r.end), months: column((r) => r.months), value: column((r) => r.value), filing: column((r) => r.filing), tag: column((r) => tags.of(r.tag)), worked: column((r) => (r.worked ? 1 : 0)), other: column((r) => r.other ?? -1) },
    };
    const block = zlib.deflateRawSync(JSON.stringify(body), { level: 9 });
    blocks.push(block);
    places[c.cik] = [start, block.length];
    start += block.length;
  }
  const head = Buffer.from(JSON.stringify({ format: 1, ...about, figures: FIGURES, tags: tags.all, forms: forms.all, currencies: currencies.all, companies: places }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  return Buffer.concat([length, head, ...blocks]);
}

export const FINANCIALS = "financials.bin";
/** Right in under 97 of 100 when compared with the filings: in the file, but no page gets them. research/financials/README.md has the counts. */
export const HIDDEN: readonly Figure[] = [];

/** The whole file, out of what is kept in `dir`. */
export function writeFinancials(dir: string, ciks: ReadonlySet<number>, built: string, through: string, log: (line: string) => void): Buffer {
  const companies = financialsIn(dir, ciks, through);
  const file = packed(companies, { built, through, hidden: HIDDEN });
  log(`financials: ${companies.reduce((n, c) => n + c.rows.length, 0)} figures of ${companies.length} companies up to ${through}, ${Math.round(file.length / 1e6)} MB`);
  return file;
}

/* ------------------------------------------------------------------ what is kept between two days */

/** The first year of SEC's files that is read. Its reports tell the years 2018 to 2020 and the quarters of 2020 too, as they were told then. */
export const FIRST_FIGURES = 2021;
const folderOf = (dir: string) => path.join(dir, "figures");
const put = (file: string, body: string | Buffer) => {
  fs.writeFileSync(`${file}.part`, body);
  fs.renameSync(`${file}.part`, file);
};
const json = <T>(file: string, none: T): T => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : none);

/** SEC's files that are here up to `through`, oldest first: a whole quarter instead of its months, and the last day in them. */
function filesHere(dir: string, through: string): { names: string[]; covered: string } {
  const has = (name: string) => fs.existsSync(path.join(folderOf(dir), `${name}.ndjson`));
  const names: string[] = [];
  let covered = "";
  for (const [year, q] of quarters(through, FIRST_FIGURES)) {
    const whole = has(`${year}q${q}`);
    for (const name of whole ? [`${year}q${q}`] : months(year, q)) {
      if (!has(name)) break;
      names.push(name);
      covered = endOf(whole ? year * 12 + q * 3 - 1 : monthOf(name.replace("_", "-")));
    }
  }
  return { names, covered };
}

/** Null when nobody has made the folder yet: the first read takes about 2 GB from SEC and is made by hand (`financials`). */
export function financialsBeside(dir: string): Beside | null {
  const folder = folderOf(dir);
  if (!fs.existsSync(folder)) return null;
  const at = (name: string) => path.join(folder, name);
  const covers = json<Record<string, [string, number]>>(at("covers.json"), {});
  const impairments = json<Record<string, Value[]>>(at("impairments.json"), {});
  const singles = new Map(readLines<{ accession: string; filed: Filed | null }>(at("singles.ndjson")).map((l) => [l.accession, l.filed]));
  /** The sheets of the years before balance.ts has notes, and each company's last report. Read when first asked for. */
  let old: Map<string, Sheet> | undefined;
  let last: Map<number, Filed> | undefined;
  const oldNotes: Record<string, Notes> = {};
  return {
    first: FIRST_FIGURES,
    has: (name) => fs.existsSync(at(`${name}.ndjson`)),
    along() {
      const along = figuresAlong();
      return { ...along, keep: (name) => put(at(`${name}.ndjson`), along.filed().map((f) => JSON.stringify(f)).join("\n")) };
    },
    needsAll: () => !fs.existsSync(at("old-notes.json")),
    hasReport: (accession) => singles.has(accession),
    take(facts, reports) {
      Object.assign(covers, coversIn(facts));
      Object.assign(impairments, impairmentsIn(facts));
      if (!fs.existsSync(at("old-notes.json"))) {
        old ??= new Map([...Array(FIRST - FIRST_FIGURES).keys()].flatMap((y) => [1, 2, 3, 4].flatMap((q) => readLines<Sheet>(sheetFile(dir, `${FIRST_FIGURES + y}q${q}`)).map((s) => [s.accession, { ...s, lines: [] }] as const))));
        Object.assign(oldNotes, notesOf(facts, old));
      }
      for (const r of reports) {
        last ??= new Map(filesHere(dir, r.filed).names.slice(-6).flatMap((name) => readLines<Filed>(at(`${name}.ndjson`))).filter((f) => !f.form.endsWith("/A")).sort((a, b) => a.at - b.at).map((f) => [f.cik, f]));
        const filed = r.form.startsWith("6-K") ? null : filedIn(facts, r, r.sic, last.get(r.cik));
        singles.set(r.accession, filed);
        fs.appendFileSync(at("singles.ndjson"), `${JSON.stringify({ accession: r.accession, filed })}\n`);
      }
    },
    save(all) {
      put(at("covers.json"), JSON.stringify(covers));
      put(at("impairments.json"), JSON.stringify(impairments));
      if (all) put(at("old-notes.json"), JSON.stringify(oldNotes));
    },
  };
}

/** Every company's rows out of what is kept in `dir`. */
export function financialsIn(dir: string, ciks: ReadonlySet<number>, through: string): CompanyRows[] {
  const at = (name: string) => path.join(folderOf(dir), name);
  const { names, covered } = filesHere(dir, through);
  const notes: Record<string, Notes> = { ...json<Record<string, Notes>>(at("old-notes.json"), {}), ...json<{ notes: Record<string, Notes> }>(path.join(dir, "notes.json"), { notes: {} }).notes };
  const byCompany = new Map<number, Filed[]>();
  const add = (f: Filed | null) => {
    if (f && ciks.has(f.cik) && f.filed <= through) byCompany.set(f.cik, [...(byCompany.get(f.cik) ?? []), f]);
  };
  const sheets = new Map<string, Weighed>();
  const weigh = (s: Sheet | null) => {
    if (s && ciks.has(s.cik)) sheets.set(s.accession, { end: s.end, currency: s.currency, ...pickAmounts(amounts(s, notes[s.accession])), netAssets: s.lines.some(([, label]) => tellsNetAssets(label)) });
  };
  const seen = new Set<string>();
  for (const name of names) {
    for (const f of readLines<Filed>(at(`${name}.ndjson`))) if (!seen.has(f.accession)) seen.add(f.accession), add(f);
    for (const s of readLines<Sheet>(sheetFile(dir, name))) weigh(s);
  }
  for (const { accession, filed } of readLines<{ accession: string; filed: Filed | null }>(at("singles.ndjson"))) if (!seen.has(accession) && filed && filed.filed > covered) seen.add(accession), add(filed);
  for (const { sheet } of readLines<{ sheet: Sheet | null }>(path.join(dir, "pages.ndjson"))) if (sheet && !sheets.has(sheet.accession)) weigh(sheet);
  const covers = json<Record<string, [string, number]>>(at("covers.json"), {});
  const impairments = json<Record<string, Value[]>>(at("impairments.json"), {});
  return [...byCompany].sort((a, b) => a[0] - b[0]).map(([, filed]) => rowsOf(filed.map((f) => withImpairment(f, impairments[f.accession])), sheets, covers));
}
/** A loss that a filing tells for a period is a figure of that filing like the others. */
export const withImpairment = (f: Filed, v?: Value[]): Filed => {
  const own = v && f.currency === "USD" ? usable(v, f, false) : [];
  return own.length ? { ...f, figures: { ...f.figures, impairment: { tag: "", v: own } } } : f;
};
const pickAmounts = ({ debt, cash }: { debt: number | null; cash: number | null }) => ({ debt, cash });

/** The files of the cache that are here for the financials alone, as pack-store.ts names them. */
export const isKept = (name: string) => name.startsWith("balance/figures/") || (name.startsWith("balance/statements/") && Number(name.slice(19, 23)) < FIRST);

/** By hand: makes the folder, reads what is missing in it and writes the file. A stopped read goes on where it was. */
export async function makeFinancials(dir: string, ciks: ReadonlySet<number>, file: string, to: string, log: (line: string) => void): Promise<void> {
  fs.mkdirSync(folderOf(dir), { recursive: true });
  const { through, problem } = await readBalances(dir, ciks, to, log, financialsBeside(dir)!);
  if (problem) throw new Error(`${problem}; run it again`);
  put(file, writeFinancials(dir, ciks, new Date().toISOString(), through, log));
}
