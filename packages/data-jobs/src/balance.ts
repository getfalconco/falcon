/**
 * Debt and cash from the balance sheets in SEC's financial statement files (quarterly, and monthly for the last months).
 *
 * The files show which lines stand on each filing's balance sheet, with the company's labels and its own tags. So
 * a sheet without a borrowing line can be told from one that was not read. Figures are as first filed: each filing
 * has its own, and a later correction is a later filing.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import { addDays, isFilingDay } from "./calendar.ts";
import { dayIndex, download, get, why } from "./sec-list.ts";

/** One line of a balance sheet at its own date: tag ("*" before it: the company's own), label, value. Null: a line without an amount, or with one that could not be read. */
export type Line = readonly [tag: string, label: string, value: number | null];
export type Sheet = { cik: number; accession: string; form: string; /** The day it was filed. */ filed: string; /** The sheet's date, to the nearest month end. */ end: string; sic: number | null; currency: string; lines: Line[]; /** Tags of lines told by related parties that do not add up: the amount is not to be used. */ unclear?: string[] };

/* ------------------------------------------------------------------ the files */

type Entry = { start: number; size: number; method: number };
/** Where each file stands inside a zip that is too large to hold. */
export function entries(file: string): Map<string, Entry> {
  const fd = fs.openSync(file, "r");
  try {
    const at = (from: number, length: number) => {
      const b = Buffer.alloc(length);
      fs.readSync(fd, b, 0, length, from);
      return b;
    };
    const size = fs.fstatSync(fd).size;
    const tail = at(Math.max(0, size - 66_000), Math.min(size, 66_000));
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error(`${file} is not a whole zip file`);
    const list = at(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
    const out = new Map<string, Entry>();
    for (let p = 0; p < list.length; ) {
      const [name, extra, comment, start] = [list.readUInt16LE(p + 28), list.readUInt16LE(p + 30), list.readUInt16LE(p + 32), list.readUInt32LE(p + 42)];
      const local = at(start, 30);
      out.set(list.toString("utf8", p + 46, p + 46 + name), { method: list.readUInt16LE(p + 10), size: list.readUInt32LE(p + 20), start: start + 30 + local.readUInt16LE(26) + local.readUInt16LE(28) });
      p += 46 + name + extra + comment;
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

type Row = (name: string) => string;
/** Somebody else who reads along, so that a file of SEC's is gone through once. `part`: what a figure is about, "" for the whole company. */
export type Along = { filing: (r: Row) => void; line: (r: Row) => void; figure: (r: Row, part: string) => void };

/** The rows of a tab-separated file inside a zip, one at a time. */
async function* rows(zip: string, entry: Entry): AsyncGenerator<Row> {
  const raw = fs.createReadStream(zip, { start: entry.start, end: entry.start + entry.size - 1 });
  const input = entry.method === 0 ? raw : raw.pipe(zlib.createInflateRaw());
  let names: Map<string, number> | null = null;
  for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
    const cells = line.split("\t");
    if (!names) {
      names = new Map(cells.map((n, i) => [n, i]));
      continue;
    }
    const place = names;
    yield (name) => cells[place.get(name) ?? -1] ?? "";
  }
}

export const REPORTS = /^(?:10-Q|10-K|10-QT|10-KT|20-F|40-F|6-K)(?:\/A)?$/;
const day = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

/**
 * One figure told by who the other side is. The related parties in one sum with some of them by name beside it: the
 * names are parts of the sum. `all` is what everything makes, when the names do not make that sum: then only the rest
 * of the sheet can tell which of the two the line is.
 */
export function ofParties(parties: ReadonlyMap<string, number>): { value: number; all?: number } {
  const all = [...parties];
  const sum = (of: typeof all) => of.reduce((n, [, v]) => n + v, 0);
  const general = parties.get("RelatedParty");
  const strangers = all.filter(([p]) => /^(?:Nonrelated|Unrelated|Third)/.test(p));
  const named = all.filter((p) => p[0] !== "RelatedParty" && !strangers.includes(p));
  if (general === undefined || !sum(named)) return { value: sum(all) };
  return { value: general + sum(strangers), ...(near(sum(named), general) ? {} : { all: sum(all) }) };
}

/** The lines with the amount that makes the sheet's own total, where parties left two to choose from. Pure. */
export function settled(lines: Line[], open: ReadonlyArray<{ name: string; all: number }>): Pick<Sheet, "lines" | "unclear"> {
  if (!open.length) return { lines };
  const from = lines.findIndex(([t]) => ASSETS.test(t)) + 1;
  const whole = lines.map((l): Line => [l[0], l[1], open.find((o) => o.name === l[0])?.all ?? l[2]]);
  const right = from ? [lines, whole].find((l) => addsUp(l.slice(from))) : undefined;
  return right ? { lines: right } : { lines, unclear: open.map((o) => o.name) };
}

/** The balance sheets in one of SEC's files. */
export async function sheetsIn(zip: string, along?: Along): Promise<Sheet[]> {
  const files = entries(zip);
  const open = (name: string) => {
    const e = files.get(`${name}.tsv`) ?? files.get(`${name}.txt`);
    if (!e) throw new Error(`${zip} has no ${name}`);
    return rows(zip, e);
  };
  const subs = new Map<string, Sheet>();
  for await (const r of open("sub")) {
    along?.filing(r);
    const cik = Number(r("cik"));
    if (REPORTS.test(r("form")) && r("period")) subs.set(r("adsh"), { cik, accession: r("adsh"), form: r("form"), filed: day(r("filed")), end: day(r("period")), sic: Number(r("sic")) || null, currency: "", lines: [] });
  }
  /** Per filing the lines of its first balance sheet: later ones are of a parent alone, or of a subsidiary. */
  const lines = new Map<string, { report: number; at: Map<string, { line: number; label: string }> }>();
  for await (const r of open("pre")) {
    along?.line(r);
    if (r("stmt") !== "BS" || r("inpth") === "1" || !subs.has(r("adsh"))) continue;
    const report = Number(r("report"));
    const known = lines.get(r("adsh"));
    if (known && known.report < report) continue;
    const mine = known && known.report === report ? known : { report, at: new Map<string, { line: number; label: string }>() };
    if (mine !== known) lines.set(r("adsh"), mine);
    const key = `${r("tag")}|${r("version")}`;
    if (!mine.at.has(key)) mine.at.set(key, { line: Number(r("line")), label: r("plabel") });
  }
  // The monthly files keep what a figure is about in a file of its own.
  const about = new Map<string, string>();
  if (files.has("dim.tsv")) for await (const r of open("dim")) about.set(r("dimhash"), r("segments"));
  const values = new Map<string, Map<string, { value: number; unit: string; parties?: Map<string, number> }>>();
  for await (const r of open("num")) {
    along?.figure(r, r("segments") || about.get(r("dimh")) || "");
    const sheet = subs.get(r("adsh"));
    if (!sheet || r("qtrs") !== "0" || day(r("ddate")) !== sheet.end || r("coreg") || r("value") === "" || !/^[A-Z]{3}$/.test(r("uom"))) continue;
    const key = `${r("tag")}|${r("version")}`;
    if (!lines.get(r("adsh"))?.at.has(key)) continue;
    // Only whole figures; and those of related and unrelated parties, which stand on lines of their own with one tag.
    const part = r("segments") || about.get(r("dimh")) || "";
    if (part && !/^RelatedPartyTransactionsByRelatedParty=[^;]+;?$/.test(part)) continue;
    const mine = values.get(r("adsh")) ?? new Map<string, { value: number; unit: string; parties?: Map<string, number> }>();
    values.set(r("adsh"), mine);
    const known = mine.get(key);
    const [value, unit] = [Number(r("value")), r("uom")];
    if (!part) {
      // A sheet with a second currency for the reader's convenience: the first one is the company's.
      if (!known || known.parties) mine.set(key, { value, unit });
    } else {
      const party = /=(\w+)/.exec(part)?.[1] ?? part;
      if (!known) mine.set(key, { value, unit, parties: new Map([[party, value]]) });
      else if (known.parties && known.unit === unit && !known.parties.has(party)) known.parties.set(party, value);
    }
  }
  const out: Sheet[] = [];
  for (const [accession, sheet] of subs) {
    const [where, found] = [lines.get(accession), values.get(accession)];
    if (!where || !found) continue;
    const units = [...found.values()].reduce((m, v) => m.set(v.unit, (m.get(v.unit) ?? 0) + 1), new Map<string, number>());
    const currency = [...units].sort((a, b) => b[1] - a[1])[0]![0];
    const open: Array<{ name: string; all: number }> = [];
    const all = [...where.at].sort((a, b) => a[1].line - b[1].line).flatMap(([key, { label }]): Line[] => {
      const v = found.get(key);
      const [tag, version] = key.split("|");
      const name = version === accession ? `*${tag}` : tag!;
      const told = v?.parties ? ofParties(v.parties) : null;
      if (told?.all !== undefined) open.push({ name, all: told.all });
      // Headings have no amount and no one needs them.
      return / \[(?:Abstract|Line Items|Table|Roll Forward|Axis|Domain|Member)\]$/.test(label) || /Abstract$/.test(tag!) ? [] : [[name, label, v && v.unit === currency ? (told?.value ?? v.value) : null]];
    });
    out.push({ ...sheet, currency, ...settled(all, open) });
  }
  return out;
}

/* ------------------------------------------------------------------ what counts */

/** Banks, lenders, brokers and insurers: deposits and claims make debt against cash meaningless. */
export const isLender = (sic: number | null) => sic !== null && sic >= 6000 && sic <= 6411;

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[‐-―−]/g, "-")
    .replace(/interest[- ]bearing/g, "interest-bearing")
    // "(Note 16)", "(see Notes 8 and 18)", ", note 5": where to read more, not a note payable.
    .replace(/\([^)]*\bnotes? [\dA-Z(][^)]*\)?/gi, " ")
    .replace(/[-,;]?\s*\b(?:see )?notes? \d+[\w().]*(?:(?:,| and| &) \d+[\w().]*)*/g, " ")
    // "(including amounts of consolidated VIEs of $336)": whose it is, not what it is.
    .replace(/\([^)]*\b(?:consolidated|vies?|variable)\b[^)]*\)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const OWED = /\b(?:debts?|indebtedness|borrowings?|loans?|notes|note payable|promissory note|convertible note|bonds?|debentures?|mortgages?|commercial paper|credit (?:facility|facilities|agreements?|lines?)|lines? of credit|revolv\w*|overdrafts?|term (?:facility|facilities)|floor ?plan|current maturities|bank advances|eidl|paycheck protection|participation facility|financing facilit(?:y|ies)|equipment financing(?! (?:obligation|payable|liabilit))|insurance financing|(?:convertibles|related party|term|working capital|subordinated|secured|senior|bridge) note(?! warrants)|^financing agreements?)\b/;
const OWED_TAG = /(?:Debt|Borrowing|NotesPayable|LoansPayable|LoansFromBank|LineOfCredit|LinesOfCredit|CommercialPaper|Debentures|Mortgage|SeniorNotes|SeniorLongTermNotes|ConvertibleNotes|LongTermNotes|BankLoans|BankOverdrafts|NotesAndLoans|LoansReceived|BondsIssued|ConstructionLoan)/;
const NOT_OWED_TAG = /Receivable|Securities|Investment|HeldToMaturity|AvailableForSale|OtherThanLongtermDebt|Cost|Discount|Premium|Assets|Derivative|Interest(?![Bb]earing)|DebtAndEquity|Equity|FairValueOfWarrants|Advances|Deposits/;
/** Lines with one of the words that are not what a company owes to lenders. */
const NOT_OWED = /receivable|accounts payable *-? *inventory financing|holders'? equity|\bequity$|\bderivative|warrant liab|embedded|^(?:less:? )?(?:unamortized |deferred |debt |loan )*(?:issuance|financing) costs?|\bpreferred\b|\bpreference\b|deferred (?:tax|charge)|commitments|held[- ]for[- ]sale|discontinued|^(?:accrued |current )*interest\b(?!-bearing)|accrued interest (?:on|payable)|interest accrued$|debt securities(?! and (?:bank )?borrowings)|reclamation bond|surety|credit card|^(?:total )?(?:current )?liabilities\b(?! (?:for|from|related to)(?: the)? (?:sales?|revenue))|before|commercial paper held|treasury (?:notes|bonds)|loans? to |loans? held|benefit|conversion|(?:un)?billed|customers? (?:loan|note)|advances? from customers?|customer advances?|(?:cash|book|checks?|cheques?)[^,]* overdrafts?/;
/** Lines that could be, or that put borrowings together with something else. */
const MIXED = /accounts payable|accounts and notes|(?:trade|accounts),? (?:and|&) (?:notes|loans)|long[- ]term (?:liabilities|payables?)\b|trade payable|trade and other|accrued (?:liabilit|expens)|\bother (?:current |non-?current |long-term |accrued )*(?:liabilit|payable)|customer|deferred (?:revenue|income)|taxes|provision|dividend|pension/;
const UNSURE = /\bfinanc(?:ing|e) (?:obligation|liabilit|arrangement|payable)|failed sale|sale[- ]leaseback|future (?:royalt|revenue)|sales? of (?:the )?future|revenue participation|royalty (?:interest )?(?:obligation|financ|liabilit)|revenue interest|litigation financ|premium financ|lease-back financ|funding from (?:related|director|shareholder|parent)|repurchase agreement|agreements? to repurchase|advances? from (?:related|director|shareholder|stockholder|parent|affiliate|officer|member|bank|third)|^(?:current |non-?current |long-term )*financial liabilit|liabilities at fair value|securitiz|\bdue to (?:banks?|lenders?)|forward purchase|sba\b|^borrowed/;
const ASSETS = /^(?:Assets|AssetsNet)$/;
const EQUITY = /^\*?(?:StockholdersEquity|StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest|Equity|EquityAttributableToOwnersOfParent|PartnersCapital|MembersEquity|LiabilitiesAndStockholdersEquity|EquityAndLiabilities)$/;

/** Borrowings in one sum with something that is valued, not owed. */
const TOGETHER = /\b(?:borrowings?|loans?|debts?|notes(?: payable)?|financing) and (?:\w+ )*(?:derivatives?|conversion)\b/;
/** Money lent against what customers owe: the receivables are the pledge, not the line. */
const AGAINST = /(?:\b(?:trade|accounts?|customer) )?\breceivables? (?=securitization|financing|credit facilit|facilit)|\b(?:for|on) (?:collateralized )?receivables\b|(?<=\bline of credit )(?:- )?accounts receivable\b/g;
/** A company's own name of a line that has a word of debt for something else. */
const OWN_NOT = /OtherThan|LessLongTermDebt|ExcludedFrom|HeldFor/i;

/** Whether a liability line is something borrowed: yes, no, or null when the line does not say. */
export function borrowed(tag: string, label: string): boolean | null {
  const l = plain(label).replace(/^liabilities: /, "").replace(AGAINST, "borrowing ");
  if (TOGETHER.test(l)) return null;
  // Under a heading of debt, by what the lender can take.
  if (/^(?:full recourse|recourse|(?:limited and )?non-?recourse)\b/.test(l)) return true;
  const named = OWED.test(l) && !NOT_OWED.test(l);
  const tagged = !tag.startsWith("*") && OWED_TAG.test(tag) && !NOT_OWED_TAG.test(tag);
  // "Current maturities of finance leases": the words fit loans too.
  if (named && /\bleases?\b/.test(l) && !OWED.test(l.replace(/current maturities/g, ""))) return false;
  if (named) return MIXED.test(l) ? null : true;
  if (NOT_OWED.test(l)) return tagged && /^loans? to\b/.test(l) ? null : false;
  if (UNSURE.test(l)) return null;
  if (!tagged) {
    // With leases at some, without at others; "PPP" is a loan of 2020 or a partnership with a state.
    if (/interest-bearing (?:\w+ )*liabilit|^(?:current |non-?current |short-term |long-term )*financial obligations?\b/.test(l) || (/\bppp\b/.test(l) && !/\bpublic\b/.test(l))) return null;
    // The company's own name of the line speaks of a debt that its words leave out.
    if (!tag.startsWith("*") || !OWED_TAG.test(tag) || NOT_OWED_TAG.test(tag) || OWN_NOT.test(tag) || /\bleases?\b|payables?$/.test(l)) return false;
    return /^(?:- ?)?related part(?:y|ies)$|^outstanding$|^principal amount$|long-term obligations|\bnotes?$/.test(l) ? true : null;
  }
  // Tagged as debt, with a label that does not say so.
  if (/^(?:(?:current|non-?current|long-term|short-term|operating|finance|portion|of|and) )*lease (?:liabilit\w+|obligations?)(?:$|[ ,-])/.test(l) && !/financing|and other/.test(l)) return false;
  if (/^other (?:current )?payables?$/.test(l)) return false;
  return /lease/.test(l) || MIXED.test(l) || /related part|affiliate|contract|consideration/.test(l) ? null : true;
}

export type Amounts = { debt: number | null; cash: number | null; why: string };
/** What the notes of the same filing say at the same date, by tag. */
export type Notes = Readonly<Record<string, number>>;

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, Math.abs(b) * 1e-6) || Math.abs(a - b) <= 1.01 * unitOf(a, b);
/** Figures in thousands or millions may differ by one in the last place. */
const unitOf = (a: number, b: number) => (a % 1e6 === 0 && b % 1e6 === 0 ? 1e6 : a % 1e3 === 0 && b % 1e3 === 0 ? 1e3 : 1);

const SUMS = /^(?:Liabilities|LiabilitiesCurrent|CurrentLiabilities|LiabilitiesNoncurrent|NoncurrentLiabilities)$/;
/** Whether the lines with an amount make the total by themselves, so that a line without one is really empty. Lines from the total assets on. Null without a total to compare. */
function addsUp(lines: readonly Line[]): boolean | null {
  let end = lines.findIndex(([t, , v]) => t === "Liabilities" && v !== null);
  let total = lines[end]?.[2] ?? null;
  if (total === null) {
    // No sum of what is owed: it is what the assets are more than the equity.
    end = lines.findIndex(([t]) => EQUITY.test(t) || /^(?:CommonStock|CommonUnit|PreferredStock|AdditionalPaidIn|IssuedCapital|ShareCapital|SharePremium|RetainedEarnings|TreasuryStock)/.test(t));
    const sum = lines.find(([t]) => /^(?:LiabilitiesAndStockholdersEquity|EquityAndLiabilities)$/.test(t))?.[2];
    const own = (lines.find(([t]) => t === "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest") ?? lines.find(([t]) => /^(?:StockholdersEquity|Equity)$/.test(t)))?.[2];
    if (!sum || own === undefined || own === null) return null;
    total = sum - own;
  }
  let sum = 0;
  for (const [t, l, v] of lines.slice(0, end)) if (v !== null && !SUMS.test(t) && !/^total\b/.test(plain(l))) sum += v;
  return Math.abs(sum - total) <= Math.abs(total) * 0.002 + 3 * unitOf(sum, total);
}

/** The company's borrowings on one sheet, short and long term. Null when a line leaves it open. */
export function debtOf(sheet: Pick<Sheet, "lines" | "unclear">, notes: Notes = {}): { debt: number | null; why: string } {
  const { lines } = sheet;
  const total = lines.findIndex(([t]) => ASSETS.test(t));
  const first = lines.findIndex(([t]) => /^(?:Liabilities|LiabilitiesCurrent|CurrentLiabilities|LiabilitiesNoncurrent|NoncurrentLiabilities)$/.test(t));
  const equity = lines.findIndex(([t], i) => i > Math.max(total, 0) && EQUITY.test(t));
  // The usual order is assets, what is owed, equity. In any other the lines are taken by their names alone.
  const usual = total >= 0 && first > total;
  if (first < 0 && equity < 0) return { debt: null, why: "no liabilities on the sheet" };
  const from = usual ? total + 1 : 0;
  // Leases are kept, uncounted, for the totals that hold them.
  const owed: Array<{ value: number; label: string; lease: boolean }> = [];
  let blank = false;
  for (let i = from; i < lines.length; i++) {
    const [tag, label, value] = lines[i]!;
    if (EQUITY.test(tag) && usual && i > first) {
      // SEC's order can differ from the printed one: a borrowing below the equity does not say where it belongs.
      const below = lines.slice(i).find(([t, l, v]) => v && borrowed(t, l));
      if (below) return { debt: null, why: `below the equity: ${below[1]}` };
      break;
    }
    if (/^Deposits$|InterestBearingDeposit|SecuritiesSoldUnderAgreementsToRepurchase/.test(tag) && value) return { debt: null, why: "takes deposits or lends securities" };
    // In bankruptcy the loans stand in one sum with everything else that is owed.
    if (value && /subject to compromise/i.test(`${label} ${tag.replace(/(?=[A-Z])/g, " ")}`)) return { debt: null, why: "in bankruptcy" };
    if (!usual && NOT_OWED_TAG.test(tag)) continue;
    const is = borrowed(tag, label);
    if (is === false && value && /\blease/.test(plain(label)) && !/^total\b/.test(plain(label))) owed.push({ value, label, lease: true });
    if (is === false || value === 0) continue;
    if (sheet.unclear?.includes(tag)) return { debt: null, why: `related parties that do not make their sum: ${label}` };
    if (is === null) {
      if (value === null) continue;
      return { debt: null, why: `open: ${label}` };
    }
    if (value === null) {
      blank = true;
      continue;
    }
    const l = plain(label);
    const before = owed.filter((o) => !o.lease).at(-1);
    if (/^(?:less|net of|unamortized|debt (?:discount|issuance))\b/.test(l) || value < 0) {
      // "Long-term debt, less current maturities, long-term debt net": the net line counts.
      const next = lines[i + 1];
      if (before && next && next[2] !== null && near(before.value - Math.abs(value), next[2])) owed.splice(owed.indexOf(before), 1);
      else return { debt: null, why: `deducted: ${label}` };
      continue;
    }
    // "Debt", what its costs were, "debt less unamortized costs": one debt.
    if (before && /\bless (?:unamortized|deferred|debt issuance)\b/.test(l) && near(before.value - Math.abs(lines[i - 1]![2] ?? 0), value)) continue;
    // A total under its parts.
    const isTotal = (list: typeof owed) => {
      let sum = 0;
      return [...list].reverse().some((o, k) => near((sum += o.value), value) && (k > 0 || /^total\b/.test(l)));
    };
    if (isTotal(owed) || isTotal(owed.filter((o) => !o.lease))) continue;
    if (/^total\b/.test(l) && before) return { debt: null, why: `total that is not the sum: ${label}` };
    owed.push({ value, label, lease: false });
  }
  const empty = !blank || !usual || addsUp(lines.slice(from));
  if (empty === false && lines.some(([t, , v]) => t === "Liabilities" && v !== null)) return { debt: null, why: "a borrowing without its amount" };
  const loans = owed.filter((o) => !o.lease);
  // A total above its parts, to the last digit: in millions two loans can come near a third by chance.
  for (let i = 0; i < loans.length; i++) {
    let sum = 0;
    const parts = loans.slice(i + 1).findIndex((o) => (sum += o.value) === loans[i]!.value) + 1;
    if (parts > 1) loans.splice(i + 1, parts);
  }
  let debt = loans.reduce((n, o) => n + o.value, 0);
  // Some put the part due within a year into "accrued expenses and other": the notes give it.
  const due = notes.LongTermDebtCurrent ?? 0;
  const whole = notes.LongTermDebt || Infinity;
  const soon = (label: string) => /current|within|short|maturit|install|commercial paper/.test(plain(label).replace(/(?:net of|less|excluding|exclusive of|non-?)[ -]*(?:the )?(?:current|amounts? due within|short-term)(?: (?:portion|maturities|installments))?/g, ""));
  if (debt && due && !loans.some((o) => soon(o.label) || near(o.value, due)) && !near(debt, whole) && debt + due <= whole * 1.05) debt += due;
  // What the notes call the debt of the company must not be clearly more than what the sheet shows.
  const said = Math.max(0, ...["DebtLongtermAndShorttermCombinedAmount", "LongTermDebt", "DebtInstrumentCarryingAmount", "LineOfCredit", "LongTermLineOfCredit", "NotesPayable", "ConvertibleNotesPayable", "LoansPayable", "LongTermNotesPayable", "SecuredDebt", "ConvertibleDebt", "ShortTermBorrowings", "DebtCurrent", "LongTermDebtCurrent", "NotesPayableCurrent", "Borrowings"].map((t) => notes[t] ?? 0));
  if (said > debt * 1.15 + 1) return { debt: null, why: debt ? "the notes show more debt" : "debt in the notes only" };
  if (!debt) {
    // Some put their loans under this name alone. A small line is something else.
    const other = lines.slice(from).filter(([, l]) => /^others? (?:current |non-?current |short-term |long-term )*financial liabilit/.test(plain(l))).reduce((n, l) => n + (l[2] ?? 0), 0);
    if (other > 0.05 * (lines[total]?.[2] ?? 0)) return { debt: null, why: "other financial liabilities only" };
    if (!empty) return { debt: null, why: "a borrowing without its amount" };
  }
  return { debt, why: debt ? "" : "none on the sheet" };
}

const WITH_MORE = /restricted|investments?\b|securities|deposits?\b|trust|equivalents? and |segregated/;
const cleaned = (l: string) => l.replace(/\b(?:un|non-?)restricted\b/g, "").replace(/\((?:excluding|net of|exclusive)[^)]*\)?/g, "").replace(/,? (?:excluding|exclusive of|not including)\b.*/g, "").replace(/(?:highly liquid|short-term|temporary) (?:cash )?investments?/g, "");

/** Cash and cash equivalents on one sheet. Null when they stand only together with something else. */
export function cashOf(sheet: Pick<Sheet, "lines">, notes: Notes = {}): { cash: number | null; why: string } {
  const said = notes.CashAndCashEquivalentsAtCarryingValue ?? notes.CashAndCashEquivalents;
  const end = sheet.lines.findIndex(([t]) => ASSETS.test(t));
  const lines = (end >= 0 ? sheet.lines.slice(0, end) : sheet.lines).filter(([t, l]) => !/restricted/i.test(t.replace("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "")) || /^cash and cash equivalents$/.test(plain(l)));
  const tagged = lines.find(([t, , v]) => /^(?:CashAndCashEquivalentsAtCarryingValue|CashAndCashEquivalents)$/.test(t) && v !== null);
  const named = lines.filter(([, l, v]) => v !== null && /^(?:total )?(?:cash\b|unrestricted cash)/.test(plain(l)) && !/flow|surrender|collateral|held (?:in|for|by)|advance|segregated|due from|overdraft/.test(plain(l)));
  const only = named.filter(([, l]) => !WITH_MORE.test(cleaned(plain(l))));
  if (tagged && !/restricted (?:cash|of)|short-term investments|marketable securities/.test(cleaned(plain(tagged[1])))) return { cash: tagged[2], why: "" };
  if (only.length === 1 && !tagged) return { cash: only[0]![2], why: "" };
  if (only.length > 1 && !tagged) {
    // "Cash" and "Cash equivalents" on lines of their own.
    const own = only.filter(([t, l]) => /^(?:Cash|CashEquivalentsAtCarryingValue)$/.test(t) || /^cash( equivalents)?$/.test(plain(l)));
    if (own.length === 2 && only.length === 2) return { cash: own[0]![2]! + own[1]![2]!, why: "" };
    return { cash: null, why: "several cash lines" };
  }
  if (said !== undefined) return { cash: said, why: "" };
  return { cash: null, why: tagged || named.length ? "cash together with something else" : "no cash line" };
}

/** Debt and cash of one sheet, both null for lenders. */
export function amounts(sheet: Sheet, notes: Notes = {}): Amounts {
  if (isLender(sheet.sic)) return { debt: null, cash: null, why: "a bank, lender, broker or insurer" };
  const [d, c] = [debtOf(sheet, notes), cashOf(sheet, notes)];
  return { debt: d.debt, cash: c.cash !== null && c.cash < 0 ? null : c.cash, why: [d.why, c.why].filter(Boolean).join("; ") };
}

/* ------------------------------------------------------------------ as known on a day */

export type Report = { cik: number; accession: string; form: string; filed: string };
export type Balance = { cik: number; end: string; until: string; debt: number | null; cash: number | null; currency: string; form: string; accession: string; filed: string };

/** Quarterly filers have a newer report by then; those that report once a year have one within about sixteen months. */
const USABLE = { quarterly: 200, yearly: 490 };
const yearly = (form: string) => /^(?:20-F|40-F|6-K)/.test(form);

/**
 * One row per report, in the order they were filed. Pure.
 * A report about an older date than one already known is left out: it is a late correction. A report SEC's files do
 * not have gets a row without figures, for the older ones no longer hold.
 */
export function balances(sheets: readonly Sheet[], reports: readonly Report[], notes: Readonly<Record<string, Notes>>): Balance[] {
  const known = new Set(sheets.map((s) => s.accession));
  const missing = reports.filter((r) => !known.has(r.accession) && !r.form.endsWith("/A"));
  const all = [...sheets.map((s) => ({ ...s, sheet: s as Sheet | null })), ...missing.map((r) => ({ ...r, end: r.filed, sheet: null as Sheet | null }))].sort((a, b) => a.cik - b.cik || a.filed.localeCompare(b.filed) || a.accession.localeCompare(b.accession));
  const out: Balance[] = [];
  let [cik, newest] = [0, ""];
  for (const { sheet, ...r } of all) {
    if (r.cik !== cik) [cik, newest] = [r.cik, ""];
    if (!sheet) {
      out.push({ cik, end: r.end, until: r.end, debt: null, cash: null, currency: "USD", form: r.form, accession: r.accession, filed: r.filed });
      continue;
    }
    if (sheet.end < newest || sheet.end > addDays(sheet.filed, 16)) continue;
    const a = amounts(sheet, notes[sheet.accession]);
    // An amendment without the sheet says nothing new; nor does a 6-K with a few figures.
    if (a.debt === null && a.cash === null && (/\/A$|^6-K/.test(sheet.form) || sheet.lines.length < 3) && !isLender(sheet.sic)) continue;
    newest = sheet.end;
    out.push({ cik, end: sheet.end, until: addDays(sheet.end, yearly(sheet.form) ? USABLE.yearly : USABLE.quarterly), debt: a.debt, cash: a.cash, currency: sheet.currency, form: sheet.form, accession: sheet.accession, filed: sheet.filed });
  }
  return out;
}

/* ------------------------------------------------------------------ one sheet from its page */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/\s+/g, " ").trim();

/** The balance sheet on one of SEC's report pages (R2.htm), or null when the page is something else. Pure. */
export function sheetOnPage(html: string): Pick<Sheet, "end" | "currency" | "lines"> | null {
  const title = text(/<th class="tl"[^>]*>([\s\S]*?)<\/th>/.exec(html)?.[1] ?? "");
  if (!/balance sheet|financial (?:position|condition)|assets,? (?:and )?liabilities|assets & liabilities/i.test(title) || /parenthetical/i.test(title)) return null;
  const end = /<div[^>]*>\s*([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})\s*<\/div>/.exec(html);
  if (!end) return null;
  const scale = /in billions/i.test(title) ? 1e9 : /\$ in millions|in millions/i.test(title) ? 1e6 : /in thousands/i.test(title) ? 1e3 : 1;
  const currency = /- ([A-Z]{3})\b/.exec(title)?.[1] ?? "USD";
  const lines: Line[] = [];
  let part: "all" | "party" | "other" = "all";
  for (const [, row] of html.matchAll(/<tr class="[^"]*">([\s\S]*?)<\/tr>/g)) {
    const tag = /defref_([A-Za-z0-9-]+)_([A-Za-z0-9]+)/.exec(row!);
    const label = text(/<td class="pl[^>]*>([\s\S]*?)<\/td>/.exec(row!)?.[1] ?? "");
    if (!tag || !label) continue;
    if (/^(?:us-gaap|srt|ifrs-full)$/.test(tag[1]!) === false && /(?:Member|Axis)$/.test(tag[2]!)) part = "other";
    if (/Member$|Axis=/.test(tag[2]!) || /\[Member\]/.test(label)) part = /related part/i.test(label) && !/\|.*\|/.test(label) ? "party" : "other";
    if (part === "other" || /Abstract$|LineItems$|Table$|FixedList$/.test(tag[2]!)) continue;
    const cell = /<td class="(nump|num|text)"[^>]*>([\s\S]*?)<\/td>/.exec(row!);
    const digits = cell && cell[1] !== "text" ? text(cell[2]!).replace(/\[\d+\]/g, "").replace(/[^\d.]/g, "") : "";
    const value = digits === "" ? null : Number(digits) * scale * (cell![1] === "num" ? -1 : 1);
    const name = /^(?:us-gaap|ifrs-full)$/.test(tag[1]!) ? tag[2]! : `*${tag[2]}`;
    const at = lines.findIndex(([t]) => t === name);
    if (part === "party") {
      if (value === null) continue;
      if (at < 0) lines.push([name, label, value]);
      else if (lines[at]![2] === null) lines[at] = [name, lines[at]![1], value];
      continue;
    }
    if (at < 0) lines.push([name, label, value]);
  }
  const last = `${end[3]}-${String(MONTHS.indexOf(end[1]!.toLowerCase()) + 1).padStart(2, "0")}-${end[2]!.padStart(2, "0")}`;
  return lines.some(([t]) => /^(?:Assets|Liabilities|LiabilitiesAndStockholdersEquity|EquityAndLiabilities)$/.test(t)) ? { end: last, currency, lines } : null;
}

/* ------------------------------------------------------------------ reading them all */

/** Yearly reports filed from here on can still hold in July 2024. */
export const FIRST = 2023;
const SETS = "https://www.sec.gov/files/dera/data";
/** What `amounts` looks up in the notes. */
const NOTE_TAGS = new Set(["CashAndCashEquivalentsAtCarryingValue", "CashAndCashEquivalents", "DebtLongtermAndShorttermCombinedAmount", "LongTermDebt", "DebtInstrumentCarryingAmount", "LineOfCredit", "LongTermLineOfCredit", "NotesPayable", "ConvertibleNotesPayable", "LoansPayable", "LongTermNotesPayable", "SecuredDebt", "ConvertibleDebt", "ShortTermBorrowings", "DebtCurrent", "LongTermDebtCurrent", "NotesPayableCurrent", "Borrowings"]);
export const readLines = <T>(file: string): T[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);

/** Yearly and quarterly reports in SEC's list of a quarter's or a day's filings. Pure. */
export function reportsIn(index: string): Report[] {
  return index.split("\n").flatMap((line) => {
    const m = /^(10-Q|10-K|10-QT|10-KT|20-F|40-F)(\/A)?\s+\S.*?\s+(\d+)\s+(\d{4})-?(\d\d)-?(\d\d)\s+edgar\/\S+\/(\S+)\.txt/.exec(line);
    return m ? [{ cik: Number(m[3]), accession: m[7]!, form: m[1]! + (m[2] ?? ""), filed: `${m[4]}-${m[5]}-${m[6]}` }] : [];
  });
}

export type Facts = { facts?: Record<string, Record<string, { units: Record<string, Array<{ start?: string; end: string; val: number; accn: string }>> }>> };
/** One company's figures out of SEC's file of all of them. */
function factsOf(fd: number, e: Entry): Facts {
  const b = Buffer.alloc(e.size);
  fs.readSync(fd, b, 0, e.size, e.start);
  return JSON.parse((e.method ? zlib.inflateRawSync(b) : b).toString()) as Facts;
}

/** SEC's own figures of a new report can come some days after it: until then they are asked for again. */
const LATE_DAYS = 7;
/** What is kept beside the sheets from the same files of SEC's (financials.ts), so that each is asked for and gone through once. */
export type Beside = {
  /** The first year it goes back to. */
  first: number;
  /** Whether one of SEC's files was read for it, by name. */
  has: (name: string) => boolean;
  along: () => Along & { keep: (name: string) => void };
  /** Whether SEC's file of all companies has to be read for it: only the first time. */
  needsAll: () => boolean;
  /** Whether it has this report, which is in none of SEC's files yet. */
  hasReport: (accession: string) => boolean;
  /** SEC's figures of one company, and its reports of the running month that are in them. */
  take: (facts: Facts, reports: readonly Sheet[]) => void;
  /** After the last company. `all`: they were all there. */
  save: (all: boolean) => void;
};
const lastOf = (year: number, q: number) => addDays(q === 4 ? `${year + 1}-01-01` : `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`, -1);

/**
 * Every sheet, report and note up to `to`. What was read stays in `dir`, SEC's lists and files with every company in
 * them, so one that joins later has its past too. A day only asks for its own reports: their pages, and the figures of
 * the companies that filed them. A large file of SEC's is read once and deleted.
 * `through`: the last day that is whole; before `to` when `problem` stopped the reading.
 */
export async function readBalances(dir: string, ciks: ReadonlySet<number>, to: string, log: (line: string) => void, beside?: Beside): Promise<{ sheets: Sheet[]; reports: Report[]; notes: Record<string, Notes>; through: string; problem: string | null }> {
  for (const sub of ["statements", "reports"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const notesFile = path.join(dir, "notes.json");
  let through = fs.existsSync(notesFile) ? (JSON.parse(fs.readFileSync(notesFile, "utf8")) as { through: string }).through : "";
  let problem: string | null = null;
  try {
    await update(dir, ciks, to, log, beside);
    through = to;
  } catch (err) {
    if (!through) throw err;
    problem = why(err);
  }
  const { reports, sheets } = await here(dir, ciks, through);
  return { reports, sheets: [...sheets.values()], notes: (JSON.parse(fs.readFileSync(notesFile, "utf8")) as Kept).notes, through, problem };
}

/** `asked`: the reports whose figures were looked up in the notes. */
type Kept = { through: string; notes: Record<string, Notes>; asked: string[] };
export const sheetFile = (dir: string, name: string) => path.join(dir, "statements", `${name}.ndjson`);
export const months = (year: number, q: number) => [q * 3 - 2, q * 3 - 1, q * 3].map((m) => `${year}_${String(m).padStart(2, "0")}`);
/** SEC's list of a whole quarter once it is over for a week, the days' lists until then. */
const listFile = (dir: string, year: number, q: number, through: string) => path.join(dir, "reports", addDays(lastOf(year, q), 7) < through ? `${year}q${q}.ndjson` : `${year}q${q}-days.ndjson`);

export function* quarters(through: string, first = FIRST): Generator<[year: number, q: number]> {
  for (let year = first; year <= Number(through.slice(0, 4)); year++) for (let q = 1; q <= 4 && `${year}-${String(q * 3 - 2).padStart(2, "0")}-01` <= through; q++) yield [year, q];
}

/** What `dir` holds up to `through`: the sheets of SEC's files, and those read from pages after `covered`, the last day in these files. */
async function here(dir: string, ciks: ReadonlySet<number>, through: string): Promise<{ reports: Report[]; sheets: Map<string, Sheet>; covered: string; pages: Map<string, Sheet | null> }> {
  const reports: Report[] = [];
  const sheets = new Map<string, Sheet>();
  let covered = "";
  const wanted = (r: Report) => ciks.has(r.cik) && r.filed <= through;
  for (const [year, q] of quarters(through)) {
    const whole = fs.existsSync(sheetFile(dir, `${year}q${q}`));
    for (const name of whole ? [`${year}q${q}`] : months(year, q)) {
      if (!fs.existsSync(sheetFile(dir, name))) break;
      covered = whole ? lastOf(year, q) : addDays(name.endsWith("12") ? `${year + 1}-01-01` : `${year}-${String(Number(name.slice(5)) + 1).padStart(2, "0")}-01`, -1);
      for (const s of readLines<Sheet>(sheetFile(dir, name))) if (wanted(s)) sheets.set(s.accession, s);
    }
    reports.push(...readLines<Report>(listFile(dir, year, q, through)).filter(wanted));
  }
  const pages = new Map(readLines<{ accession: string; sheet: Sheet | null }>(path.join(dir, "pages.ndjson")).map((p) => [p.accession, p.sheet]));
  for (const [a, s] of pages) if (s && !sheets.has(a) && s.filed > covered && wanted(s)) sheets.set(a, s);
  return { reports, sheets, covered, pages };
}

async function update(dir: string, ciks: ReadonlySet<number>, to: string, log: (line: string) => void, beside?: Beside): Promise<void> {
  const zip = path.join(dir, "raw.zip");
  const take = async (name: string, url: string): Promise<boolean> => {
    const file = sheetFile(dir, name);
    if (fs.existsSync(file) && (!beside || beside.has(name))) return true;
    if (!(await download(url, zip))) return false;
    const along = beside?.along();
    const found = await sheetsIn(zip, along);
    fs.rmSync(zip);
    along?.keep(name);
    fs.writeFileSync(`${file}.part`, found.map((s) => JSON.stringify(s)).join("\n"));
    fs.renameSync(`${file}.part`, file);
    log(`balance sheets: ${found.length} in ${name}`);
    return true;
  };
  for (const [year, q] of quarters(to, beside?.first)) {
    if (!(await take(`${year}q${q}`, `${SETS}/financial-statement-data-sets/${year}q${q}.zip`)))
      for (const month of months(year, q)) if (`${year}-${month.slice(5)}-01` > to || !(await take(month, `${SETS}/financial-statement-notes-data-sets/${month}_notes.zip`))) break;
    if (year < FIRST) continue;
    const file = listFile(dir, year, q, to);
    if (!file.endsWith("-days.ndjson")) {
      if (fs.existsSync(file)) continue;
      const index = await get(`https://www.sec.gov/Archives/edgar/full-index/${year}/QTR${q}/form.idx`);
      if (index === null) throw new Error(`SEC has no list for ${year} quarter ${q}`);
      fs.writeFileSync(file, reportsIn(index).map((r) => JSON.stringify(r)).join("\n"));
      continue;
    }
    const daysFile = file.replace(/ndjson$/, "json");
    const read = new Set<string>(fs.existsSync(daysFile) ? (JSON.parse(fs.readFileSync(daysFile, "utf8")) as string[]) : []);
    for (let day = `${year}-${String(q * 3 - 2).padStart(2, "0")}-01`; day <= to && day <= lastOf(year, q); day = addDays(day, 1)) {
      if (!isFilingDay(day) || read.has(day)) continue;
      const index = await dayIndex(day);
      if (index === null) throw new Error(`SEC has no list for ${day} yet`);
      const found = reportsIn(index);
      if (found.length) fs.appendFileSync(file, `${found.map((r) => JSON.stringify(r)).join("\n")}\n`);
      fs.writeFileSync(daysFile, JSON.stringify([...read.add(day)]));
    }
  }

  // The pages of what came after SEC's files: the sheet is one of the first after the cover.
  const { reports, sheets, covered, pages } = await here(dir, ciks, to);
  const sics = new Map([...sheets.values()].map((s) => [s.cik, s.sic]));
  const due = reports.filter((r) => r.filed > covered && !sheets.has(r.accession) && !pages.has(r.accession));
  if (due.length) log(`balance sheets: ${due.length} reports to read one by one`);
  for (const r of due) {
    let sheet: Sheet | null = null;
    let last = 0;
    for (let n = 2; n <= 8; n++) {
      const html = await get(`https://www.sec.gov/Archives/edgar/data/${r.cik}/${r.accession.replaceAll("-", "")}/R${n}.htm`);
      if (html === null) break;
      last = n;
      const found = sheetOnPage(html);
      if (found) {
        sheet = { ...r, sic: sics.get(r.cik) ?? null, ...found };
        break;
      }
    }
    // SEC makes the pages after the filing came in: without any the report is asked for again, its figures unknown so far.
    if (!last && r.filed > addDays(to, -LATE_DAYS)) continue;
    if (sheet) sheets.set(r.accession, sheet);
    fs.appendFileSync(path.join(dir, "pages.ndjson"), `${JSON.stringify({ accession: r.accession, sheet })}\n`);
  }

  const notesFile = path.join(dir, "notes.json");
  /** Reports of the running month that are still to be read for what is kept beside. */
  const late = (s: Sheet) => beside !== undefined && s.filed > covered && !beside.hasReport(s.accession);
  if (!fs.existsSync(notesFile) || beside?.needsAll()) {
    if (!(await download("https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip", zip))) throw new Error("SEC's file of all figures is not there");
    const own = new Map<number, Sheet[]>();
    for (const s of sheets.values()) if (late(s)) own.set(s.cik, [...(own.get(s.cik) ?? []), s]);
    const notes = notesIn(zip, ciks, sheets, (cik, facts) => beside?.take(facts, (own.get(cik) ?? []).filter((s) => filingsIn(facts).has(s.accession))));
    fs.rmSync(zip);
    beside?.save(true);
    if (!fs.existsSync(notesFile)) fs.writeFileSync(notesFile, JSON.stringify({ through: to, notes, asked: [...sheets.keys()] } satisfies Kept));
  }
  const kept = JSON.parse(fs.readFileSync(notesFile, "utf8")) as Kept;
  // Files from before `asked` was kept hold the notes of every report up to their day.
  const asked = new Set(kept.asked ?? [...sheets.values()].filter((s) => s.filed <= kept.through).map((s) => s.accession));
  const byCompany = new Map<number, Sheet[]>();
  for (const s of sheets.values()) if (!asked.has(s.accession) || late(s)) byCompany.set(s.cik, [...(byCompany.get(s.cik) ?? []), s]);
  if (byCompany.size) log(`balance sheets: the notes of ${byCompany.size} companies to read`);
  for (const [cik, own] of byCompany) {
    const text = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`);
    const facts = JSON.parse(text ?? "{}") as Facts;
    const got = notesOf(facts, sheets);
    const there = filingsIn(facts);
    beside?.take(facts, own.filter((s) => late(s) && (there.has(s.accession) || s.filed <= addDays(to, -LATE_DAYS))));
    for (const s of own) {
      if (!there.has(s.accession) && s.filed > addDays(to, -LATE_DAYS)) continue;
      if (got[s.accession]) kept.notes[s.accession] = got[s.accession]!;
      asked.add(s.accession);
    }
  }
  beside?.save(false);
  fs.writeFileSync(`${notesFile}.part`, JSON.stringify({ through: to, notes: kept.notes, asked: [...asked] } satisfies Kept));
  fs.renameSync(`${notesFile}.part`, notesFile);
}

/** The filings a list of figures knows. */
const filingsIn = ({ facts }: Facts) => new Set(Object.values(facts ?? {}).flatMap((tags) => Object.values(tags).flatMap((t) => Object.values(t.units).flatMap((f) => f.map((x) => x.accn)))));

/** What the notes say at each sheet's own date, from SEC's figures of one company: whole companies only, by filing. Pure. */
export function notesOf({ facts }: Facts, sheets: ReadonlyMap<string, Sheet>): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [family, tags] of Object.entries(facts ?? {})) {
    if (family !== "us-gaap" && family !== "ifrs-full") continue;
    for (const [tag, { units }] of Object.entries(tags)) {
      if (!NOTE_TAGS.has(tag)) continue;
      for (const [unit, all] of Object.entries(units)) {
        for (const f of all) {
          const s = f.start ? undefined : sheets.get(f.accn);
          // The sheet's date can be rounded to a month's end.
          if (s && s.currency === unit && Math.abs(Date.parse(f.end) - Date.parse(s.end)) < 17 * 86_400_000) (out[f.accn] ??= {})[tag] = f.val;
        }
      }
    }
  }
  return out;
}

/** The same out of SEC's file of all companies. */
export function notesIn(zip: string, ciks: ReadonlySet<number>, sheets: ReadonlyMap<string, Sheet>, each?: (cik: number, facts: Facts) => void): Record<string, Notes> {
  const files = entries(zip);
  const fd = fs.openSync(zip, "r");
  try {
    return Object.assign({}, ...[...ciks].flatMap((cik) => {
      const e = files.get(`CIK${String(cik).padStart(10, "0")}.json`);
      if (!e) return [];
      const facts = factsOf(fd, e);
      each?.(cik, facts);
      return [notesOf(facts, sheets)];
    })) as Record<string, Notes>;
  } finally {
    fs.closeSync(fd);
  }
}
