/**
 * What companies earned, spent, had and owed, as they told SEC: twelve figures for each quarter and year since 2020,
 * every one with the filing it is from. Free data of SEC's, so it is for every account and no price is in it. The job
 * that makes the file is packages/data-jobs (financials.ts), research/financials/README.md has the rules and the check.
 *
 * A figure stands as it was first filed. When a later filing tells it differently, that is a row of its own, so what
 * was known on a day is asked with `known`, and never by looking at the newest row.
 */
import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { inflateRaw, inflateRawSync } from "node:zlib";

export type Figure = "revenue" | "grossProfit" | "operatingIncome" | "netIncome" | "eps" | "operatingCash" | "capitalSpending" | "freeCash" | "cash" | "debt" | "equity" | "shares" | "impairment";
/** How long the period is. 0: a moment, for cash, debt, equity and shares. */
export type Months = 0 | 3 | 6 | 9 | 12;

export type Row = {
  figure: Figure;
  /** The last day of the period, to the nearest month's end. For shares: the day they were counted. */
  end: string;
  months: Months;
  /** Whole units of `currency`; for "eps" in one share, for "shares" a number of shares. */
  value: number;
  currency: string;
  /** When SEC accepted the filing that told it, in milliseconds. */
  at: number;
  form: string;
  url: string;
  /** The company did not file it like this: a quarter out of two longer periods, or one line less another. */
  worked: boolean;
  /** The earlier filing it was worked out from, when there are two. */
  also: string | null;
  /** SEC's name of the line, "" for one that is worked out or read from the whole balance sheet. */
  tag: string;
};
export type Report = { form: string; at: number; end: string; url: string };
export type Financials = {
  /** Lenders and insurers have no sales, debt or free cash flow in this sense, funds no sales. */
  kind: "company" | "lender" | "fund";
  /** Reports once a year on form 20-F or 40-F: yearly rows only, and a price may be of a paper that stands for several shares. */
  foreign: boolean;
  /** The last day whose reports are in it. */
  through: string;
  /** By the time they became known. */
  rows: Row[];
  /** All reports read, also those with a figure missing: a newer one without the figure means that it is not known. */
  reports: Report[];
};

type Head = { format: number; built: string; through: string; hidden: Figure[]; figures: Figure[]; tags: string[]; forms: string[]; currencies: string[]; companies: Record<string, [start: number, length: number]> };
type Block = {
  kind: Financials["kind"];
  foreign: boolean;
  filings: { accession: string[]; form: number[]; at: number[]; end: number[]; currency: number[] };
  rows: { figure: number[]; end: number[]; months: Months[]; value: number[]; filing: number[]; tag: number[]; worked: number[]; other: number[] };
};
const unpack = promisify(inflateRaw);
const DAY = 86_400_000;
const lastDay = (month: number) => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).toISOString().slice(0, 10);

function financialsIn(cik: number, head: Head, block: Block): Financials {
  const { kind, foreign, filings, rows: r } = block;
  const page = (i: number) => `https://www.sec.gov/Archives/edgar/data/${cik}/${filings.accession[i].replaceAll("-", "")}/${filings.accession[i]}-index.htm`;
  return {
    kind,
    foreign,
    through: head.through,
    rows: r.value.flatMap((value, i): Row[] => {
      const [figure, filing] = [head.figures[r.figure[i]], r.filing[i]];
      if (head.hidden.includes(figure)) return [];
      return [{ figure, end: figure === "shares" ? new Date(r.end[i] * DAY).toISOString().slice(0, 10) : lastDay(r.end[i]), months: r.months[i], value, currency: head.currencies[filings.currency[filing]], at: filings.at[filing] * 1000, form: head.forms[filings.form[filing]], url: page(filing), worked: r.worked[i] === 1, also: r.other[i] < 0 ? null : page(r.other[i]), tag: head.tags[r.tag[i]] }];
    }),
    reports: filings.accession.map((_, i) => ({ form: head.forms[filings.form[i]], at: filings.at[i] * 1000, end: lastDay(filings.end[i]), url: page(i) })),
  };
}

/** The heads of the last two files that were read: a request may still be at the one before. */
const heads = new Map<string, { stamp: string; head: Promise<{ head: Head; from: number }> }>();

/** One company out of the file: only its own few kilobytes are read. Null when it is not in there. Throws when there is no file or it is not as described. */
export async function readFinancials(file: string, cik: number): Promise<Financials | null> {
  const { mtimeMs, size } = await stat(file);
  const stamp = `${mtimeMs} ${size}`;
  const f = await open(file, "r");
  try {
    const read = async (from: number, length: number) => {
      const b = Buffer.alloc(length);
      const { bytesRead } = await f.read(b, 0, length, from);
      if (bytesRead !== length) throw new Error("the financials file is not whole");
      return b;
    };
    let kept = heads.get(file);
    if (kept?.stamp !== stamp) {
      kept = {
        stamp,
        head: (async () => {
          const length = (await read(0, 4)).readUInt32LE();
          if (length > size) throw new Error("the financials file is not whole");
          const head = JSON.parse((await read(4, length)).toString()) as Head;
          if (head.format !== 1) throw new Error("the financials file has another format");
          return { head, from: 4 + length };
        })(),
      };
      kept.head.catch(() => heads.delete(file));
      heads.set(file, kept);
      if (heads.size > 2) heads.delete(heads.keys().next().value!);
    }
    const { head, from } = await kept.head;
    const place = head.companies[cik];
    if (!place) return null;
    return financialsIn(cik, head, JSON.parse((await unpack(await read(from + place[0], place[1]))).toString()) as Block);
  } finally {
    await f.close();
  }
}

/** A file that ends so many days ago can miss a whole season of reports: better none than old figures as the newest. */
const OLD_DAYS = 45;

/** What `of` makes of the newest file. Null when there is none or it cannot be used: never an error. */
async function fromNewest<T>(of: (file: string) => Promise<T | null>): Promise<T | null> {
  const { PACK_FOLDER, folderNow } = await import("@/app/app/workflows/pack-files");
  // Beside the newest pack, or in the folder of the one that was built here: an older job makes none.
  for (const folder of new Set([await folderNow(), PACK_FOLDER])) {
    try {
      return await of(path.join(folder, FILE));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      const { report } = await import("@/lib/report");
      await report("Financials, the file cannot be used", e);
      return null;
    }
  }
  return null;
}
export const FILE = "financials.bin";
const isNew = (through: string, now: number) => now - Date.parse(through) <= OLD_DAYS * DAY;

/** The figures of one company out of the newest file. Null when there is none, when it is old or cannot be used: never an error. */
export const financialsOf = (cik: number | string, now = Date.now()): Promise<Financials | null> =>
  fromNewest(async (file) => {
    const found = await readFinancials(file, Number(cik));
    return found && isNew(found.through, now) ? found : null;
  });

/** So many are read before others have their turn: together they take seconds. */
const AT_ONCE = 25;
/** All companies out of the newest file, one after the other, or null as above. */
export const allFinancials = (now = Date.now()): Promise<AsyncGenerator<readonly [cik: string, Financials]> | null> =>
  fromNewest(async (file) => {
    const bytes = await readFile(file);
    const from = 4 + bytes.readUInt32LE();
    const head = JSON.parse(bytes.subarray(4, from).toString()) as Head;
    if (head.format !== 1) throw new Error("the financials file has another format");
    if (!isNew(head.through, now)) return null;
    return (async function* () {
      let n = 0;
      for (const [cik, [start, length]] of Object.entries(head.companies)) {
        if (++n % AT_ONCE === 0) await new Promise(setImmediate);
        yield [cik, financialsIn(Number(cik), head, JSON.parse(inflateRawSync(bytes.subarray(from + start, from + start + length)).toString()) as Block)] as const;
      }
    })();
  });

/**
 * What was known before `moment` (milliseconds): the newest version of each period, oldest period first. This is the one
 * way to ask for a day in the past; nothing that was accepted at `moment` or later is in the answer. Pure.
 */
export function known(rows: readonly Row[], figure: Figure, months: Months, moment = Infinity): Row[] {
  const newest = new Map<string, Row>();
  for (const r of rows) if (r.figure === figure && r.months === months && r.at < moment && r.at >= (newest.get(r.end)?.at ?? 0)) newest.set(r.end, r);
  return [...newest.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/* ------------------------------------------------------------------ shares of another day */

/** A company's splits in the pack: `days`, and of the company `splits` ([day, new shares per old one]) and `breaks`. */
export type Splits = { days: readonly string[]; splits: readonly (readonly [day: number, ratio: number])[]; breaks: readonly number[] };

/**
 * New shares for each old one between the evening of `from` and the evening of `to` (YYYY-MM-DD, `from` first). Null when it
 * is not known: a break in between, or days before the pack begins, unless `counts` (the company's "shares" rows) show
 * that their number stayed about the same over them. Pure.
 */
export function newShares({ days, splits, breaks }: Splits, from: string, to: string, counts: readonly Row[] = []): number | null {
  const within = (d: number) => days[d] > from && days[d] <= to;
  if (to > days[days.length - 1] || breaks.some(within)) return null;
  if (from < days[0]) {
    const all = known(counts, "shares", 0);
    const before = all.filter((r) => r.end <= from).at(-1);
    const after = all.find((r) => r.end >= days[0]);
    if (!before || !after || Date.parse(from) - Date.parse(before.end) > 130 * DAY || !after.value) return null;
    // Splits between the pack's first day and that count are known.
    const change = after.value / splits.reduce((n, [d, ratio]) => (days[d] <= after.end ? n * ratio : n), 1) / before.value;
    if (change < 0.85 || change > 1.18) return null;
  }
  return splits.reduce((n, [d, ratio]) => (within(d) ? n * ratio : n), 1);
}

const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const off = (ratio: number) => Math.abs(Math.log(ratio));

/** A count within so much of the one before did not change. */
const SAME_COUNT = 0.05;
/** A smaller ratio is hard to tell from shares that were issued. */
const PLAIN_SPLIT = Math.log(1.25);
/**
 * The splits of the price that the company's own reports did not go along with: as many shares after it as before, and no
 * earnings of an earlier period told anew in other shares. Then what is traded changed and not the share: each paper
 * stands for more of the counted shares, or a part of the company was handed out. Pure.
 */
export function splitsOfPriceAlone({ days, splits }: Pick<Splits, "days" | "splits">, rows: readonly Row[]): (readonly [day: number, ratio: number])[] {
  if (!splits.length) return [];
  const counts = known(rows, "shares", 0);
  return splits.filter(([d, ratio]) => {
    const day = days[d];
    const before = counts.findLast((r) => r.end < day && NY.format(r.at) < day);
    const after = counts.find((r) => r.end >= day);
    if (!before || !after || off(ratio) < PLAIN_SPLIT) return false;
    const others = splits.reduce((n, [x, r]) => (x !== d && days[x] > before.end && days[x] <= after.end ? n * r : n), 1);
    if (Math.abs(after.value / before.value / others - 1) >= SAME_COUNT) return false;
    const eps = rows.filter((r) => r.figure === "eps" && r.value).map((r) => ({ ...r, late: NY.format(r.at) >= day }));
    return !eps.some((r) => r.late && eps.some((o) => !o.late && o.end === r.end && o.months === r.months && o.value * r.value > 0 && off((r.value / o.value) * ratio) < off(r.value / o.value)));
  });
}
/** Whether two counts of a company, the older one first, can be compared once both are in the same shares. Pure. */
export const comparableCounts = (older: Row, newer: Row, company: Splits, rows: readonly Row[]): boolean =>
  !splitsOfPriceAlone(company, rows).some(([d]) => company.days[d] > older.end && company.days[d] <= newer.end);

/** From one report to the next the number of shares seldom changes by more. */
const USUAL_CHANGE = Math.log(1.5);
/**
 * The day in whose shares a row stands. Earnings per share: the day of the filing. A count: the day it was made. But a
 * count from before a split in a filing from after it can be in the old shares or already in the new ones, and companies
 * do both: the count before it tells which. Null when that does not settle it. Pure.
 */
function sharesDay(row: Row, company: Splits, rows: readonly Row[]): string | null {
  const filed = NY.format(row.at);
  if (row.figure === "eps") return filed;
  const between = company.splits.filter(([d]) => company.days[d] > row.end && company.days[d] <= filed);
  if (!between.length) return row.end;
  const before = known(rows, "shares", 0, row.at).findLast((r) => r.end < row.end);
  const was = before ? inSharesOf(before, row.end, company, rows) : null;
  if (!was) return null;
  const change = row.value / was;
  const [asOld, asNew] = [off(change), off(change / between.reduce((n, [, ratio]) => n * ratio, 1))];
  if (Math.min(asOld, asNew) > USUAL_CHANGE || 2 * Math.min(asOld, asNew) > Math.max(asOld, asNew)) return null;
  return asOld < asNew ? row.end : company.days[between[between.length - 1][0]];
}

/**
 * A row in the shares of `day`. Earnings per share and share counts stand as filed (`sharesDay`); a close in the pack is
 * in the shares of its last day, so ask with that one to compare them. `rows`: all that is known of the company. Null when
 * a split in between is not known, when it is open whether the row has it already, and when a reverse split was one of
 * the traded paper alone: then nobody knows how many of the counted shares one paper is. Money is the same in any
 * shares. Pure.
 */
export function inSharesOf(row: Row, day: string, company: Splits, rows: readonly Row[] = []): number | null {
  if (row.figure !== "eps" && row.figure !== "shares") return row.value;
  if (splitsOfPriceAlone(company, rows).some(([d, ratio]) => ratio < 1 && company.days[d] <= day)) return null;
  const from = sharesDay(row, company, rows);
  if (from === null) return null;
  if (from >= day) return from > day ? null : row.value;
  const n = newShares(company, from, day, rows);
  return n === null ? null : row.figure === "eps" ? row.value / n : row.value * n;
}

/**
 * Whether a number of shares can still be true. After a reverse split many companies issue several times what they had, and
 * no report says so yet: a number that was brought over a split since it was told (`told`) counts only when it is more
 * than what changes hands on a usual day (`traded`, NaN when not known). Without a split in between it stands. Pure.
 */
export const canBeAll = (shares: number, told: number, traded: number): boolean => shares === told || shares > traded;

/** Below so many dollars a share, earnings in whole cents are too rough to divide by. */
const LEAST_EPS = 0.1;
/** The average number of shares in each period of these lengths, out of net income and earnings per share, in the shares of `day`. Oldest first. */
function averagesOf(rows: readonly Row[], lengths: readonly Months[], day: string, company: Splits): { end: string; shares: number; told: number }[] {
  return lengths
    .flatMap((months) => {
      const profits = new Map(known(rows, "netIncome", months).map((r) => [r.end, r.value]));
      return known(rows, "eps", months).flatMap((each) => {
        const told = (profits.get(each.end) ?? 0) / each.value;
        if (Math.abs(each.value) < LEAST_EPS || !(told > 0)) return [];
        const now = inSharesOf(each, day, company, rows);
        return now ? [{ end: each.end, shares: (told * each.value) / now, told }] : [];
      });
    })
    .sort((a, b) => a.end.localeCompare(b.end));
}

/**
 * Whether the newest number of shares may be out of date on `day`: a company that issues shares tells it with its next
 * report, months later. Each rule holds for counts of which about one in four or more turned out more than a quarter off,
 * measured on all companies since 2024 (research/financials/README.md, "Counts out of date"); of all others it was 3 in 100.
 * `traded`: shares that change hands on a usual day, NaN when not known. `worked`: the number is not a count but the average
 * of the newest quarter, for the reports give no single one. True also without a number. Pure.
 */
export function mayBeOld(all: readonly Row[], day: string, moment: number, company: Splits, traded: number, worked = false): boolean {
  const rows = all.filter((r) => r.at < moment);
  const counts = known(rows, "shares", 0);
  const averages = averagesOf(rows, worked ? [12, 3] : [12, 9, 6, 3], day, company);
  const count = counts.at(-1);
  const [shares, told] = worked ? [averages.at(-1)?.shares, averages.at(-1)?.told] : [count && inSharesOf(count, day, company, rows), count?.value];
  if (!shares || !told || !(traded >= 0)) return true;
  // Brought over a reverse split: they are done to raise money after it.
  if (shares < 0.95 * told || traded > 0.2 * shares) return true;
  if (!worked && Date.parse(day) - Date.parse(count!.end) > 150 * DAY && !averages.some((a) => a.end > count!.end && Math.abs(shares / a.shares - 1) < 0.1)) return true;
  const older = worked ? averages.findLast((a) => a.end < averages.at(-1)!.end)?.shares : counts.length > 1 ? inSharesOf(counts.at(-2)!, day, company, rows) : null;
  const change = older ? shares / older : 1;
  // Many more than the time before, and much traded: it goes on. Many fewer: one of the two is of something else.
  return change < 0.8 || (change > 1.25 && (worked || traded > 0.02 * shares));
}
