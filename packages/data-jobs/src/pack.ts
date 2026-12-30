/**
 * The Workflows page's real data, as files the web server reads at once: prices of every company, and the filings that
 * a form or an item number proves by itself. Nothing is bought and nothing is written to the database. PACK.md says
 * what is in the files; a copy of it goes with them.
 *
 * Built anew every time from the cache next to the files, which holds what was read before, so the next day only asks
 * for what is new and the result is the same as from nothing. Each file is put in place whole. A kind that SEC does not
 * deliver ends on an earlier day than the prices, and its file says so.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { addDays, closeMinute, newYork, nyInstant, OPEN_MINUTE, sessionOnOrAfter, sessions } from "./calendar.ts";
import { balances, readBalances, type Balance } from "./balance.ts";
import { FINANCIALS, financialsBeside, writeFinancials } from "./financials.ts";
import { buybackIn, outstandingOn, readBuybackDocs, readShares, settle, type Buyback, type Doc, type Shares } from "./buyback.ts";
import { ROLES, insidersIn, joined, knownAt, quarterTables, readQuarters, readSingles, type Insider } from "./insider.ts";
import { expectations, sessionPlaces, withComing } from "./expected.ts";
import { forgetIndexes, knownUntil, readFilings, readOldReleases, releasesOf, why, type Filing, type Release } from "./sec-list.ts";
import { checkSplits, suspectsIn, verdict, type Bar } from "./splits.ts";

export const FIRST_DAY = "2024-07-01";
const TYPICAL_DAYS = 60;
/** The prospectus of a company's own listing is no "new share offering". */
const LISTING_SESSIONS = 10;

export type PriceRow = { cik: number; date: string; open: number; close: number; volume: number; split: number | null };
export type CompanyRow = { cik: number; ticker: string; name: string; sector: string | null; benchmark: boolean };
/**
 * A company that left the market, only where it is certain. `day`: its last session with a price. `value`: what a
 * share got in the end, in dollars of that day; null when it is not known.
 */
export type Ended = { cik: number; ticker: string; name: string; sector: string | null; day: string; why: "cash" | "stock" | "bankrupt" | "delisted" | "other"; value: number | null; url: string };

export const TYPES = ["contract", "impairment", "late", "officer", "earnings", "debt", "restate", "delist", "offering"] as const;
export type Type = (typeof TYPES)[number];
const ITEMS: Record<string, Type> = { "1.02": "contract", "2.02": "earnings", "2.04": "debt", "2.06": "impairment", "3.01": "delist", "4.02": "restate", "5.02": "officer" };
const FORM_TYPES: Record<string, Type> = { "NT 10-K": "late", "NT 10-Q": "late", "424B4": "offering", "424B5": "offering" };

/** What a filing proves without being read. An 8-K/A only corrects an earlier one. Pure. */
export function typesOf(f: Pick<Filing, "form" | "items">): Type[] {
  if (f.form === "8-K") return [...new Set(f.items.flatMap((i) => ITEMS[i] ?? []))];
  return FORM_TYPES[f.form] ? [FORM_TYPES[f.form]!] : [];
}

type Status = { status: "real" | "coarse" | "missing"; why: string };
/** For the page's boxes, in words for its reader. */
export const BOXES: Record<string, Status> = {
  "event:earnings": { status: "real", why: "Filings with item 2.02, at the time SEC accepted them. The press release can be out a little earlier." },
  "event:late": { status: "real", why: "Notices that a yearly or quarterly report will be late (forms NT 10-K and NT 10-Q)." },
  "event:impairment": { status: "real", why: "Filings with item 2.06. A write-down that is only in a quarterly report is not here." },
  "event:debt": { status: "real", why: "Filings with item 2.04. Some report a debt that was triggered and then settled." },
  "event:restate": { status: "real", why: "Filings with item 4.02: past financial statements should no longer be relied on." },
  "event:contract": { status: "coarse", why: "Filings with item 1.02. An important contract ended, and that is often a loan that was replaced or a merger that was called off." },
  "event:officer": { status: "coarse", why: "Filings with item 5.02: any director or officer who left, came or got a new pay plan, not only a CEO or CFO who left." },
  "event:delist": { status: "coarse", why: "Filings with item 3.01: a listing notice, but also a move to another exchange or a company that is being bought." },
  "event:offering": { status: "coarse", why: "Prospectuses on forms 424B4 and 424B5. Some sell notes, or shares little by little, and one sale can have several." },
  "event:jump": { status: "real", why: "From daily closes, adjusted for splits but not for dividends." },
  "event:volume": { status: "real", why: "From the shares traded each day." },
  "event:month": { status: "real", why: "From the exchange calendar." },
  "event:metric": { status: "missing", why: "Nobody has read the reports for this yet." },
  "event:insider": { status: "real", why: "What directors, officers and holders of over 10% reported on Form 4, by the day of the report. People at foreign companies did not have to report before March 2026, and some still do not." },
  "event:buyback": { status: "coarse", why: "New and larger buyback programs, found by rules in the text of 8-K filings: 44 of 50 random finds were right when read by hand. Programs known to be under 3% of the company's value are left out. Foreign companies that report on form 6-K are missing, and some programs are told in quarterly reports only." },
  "event:upcoming": { status: "coarse", why: "The expected day is worked out from the company's own earlier release dates, the company did not announce it. Three of four releases came within 3 sessions of it, one of eight was more than 5 off. Companies without a release a year earlier, or whose last expected day was far off, have none." },
  "rule:size": { status: "coarse", why: "By the dollars traded a day over the 60 trading days before, not by market value, which is only known for today." },
  "rule:sector": { status: "coarse", why: "From the SEC's industry code as it is today." },
  "rule:move": { status: "real", why: "From daily closes, adjusted for splits but not for dividends." },
  "rule:volume": { status: "real", why: "From daily closes and the shares traded." },
  "rule:trend": { status: "real", why: "From SPY, a fund that follows the S&P 500. It needs 200 closes, so it starts in April 2025." },
  "rule:held": { status: "real", why: "From the workflow's own trades." },
  "rule:news": { status: "missing", why: "The news was not scanned for this period." },
  "rule:debt": { status: "real", why: "From the balance sheet in the last report. In 50 random cases read by hand, debt and cash both matched the original. Unknown for banks, lenders, brokers and insurers, and for about one in seven of the others." },
  "ranking:move": { status: "real", why: "From daily closes." },
  "ranking:fell": { status: "real", why: "From daily closes." },
  "ranking:rose": { status: "real", why: "From daily closes." },
  "ranking:volume": { status: "real", why: "From daily closes and the shares traded." },
};

/* ------------------------------------------------------------------ prices */

/** The middle of the dollars traded a day over the 60 sessions up to each day, that day included; NaN before the 60th. Pure. */
export function typicalDollars(dollars: ArrayLike<number>): Float32Array {
  const out = new Float32Array(dollars.length).fill(NaN);
  /** The values of the window, in order. */
  const sorted: number[] = [];
  const place = (v: number) => {
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle]! < v) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  for (let i = 0; i < dollars.length; i++) {
    sorted.splice(place(dollars[i]!), 0, dollars[i]!);
    if (i >= TYPICAL_DAYS) sorted.splice(place(dollars[i - TYPICAL_DAYS]!), 1);
    if (i >= TYPICAL_DAYS - 1) out[i] = (sorted[TYPICAL_DAYS / 2 - 1]! + sorted[TYPICAL_DAYS / 2]!) / 2;
  }
  return out;
}

export type Company = CompanyRow & { first: number; length: number; start: number; splits: Array<[number, number]>; breaks: number[] };
export type Blocks = { cells: number; open: Float32Array; close: Float32Array; volume: Float32Array; typical: Float32Array };

/**
 * Another company had the ticker before this day, so the older prices are not this one's. Found by the pauses in the
 * prices and looked up at SEC one by one: BNY was a fund, GOLD was Barrick, PARA was Paramount. By SEC number.
 */
const OWN_FROM: Readonly<Record<number, string>> = {
  2092897: "2025-06-24", 2035832: "2026-01-09", 1998560: "2026-10-13", 1390777: "2026-05-21", 2098707: "2026-07-14", 835011: "2026-11-02",
  1889123: "2025-02-19", 1591588: "2025-12-02", 2111838: "2026-11-09", 2100805: "2026-03-20", 2030763: "2026-07-22", 1891027: "2025-05-22",
  874501: "2025-11-20", 1826011: "2026-08-07", 1838987: "2025-04-22", 1956744: "2025-07-17",
};

/** Puts the stored prices, company after company, into the four blocks. `rows` in any order, `breaks` as "cik date". Pure. */
export function layOut(rows: readonly PriceRow[], breaks: ReadonlySet<string>, companies: readonly CompanyRow[], days: readonly string[]): { companies: Company[]; blocks: Blocks } {
  const dayAt = new Map(days.map((d, i) => [d, i]));
  const byCik = new Map<number, PriceRow[]>();
  for (const r of rows) {
    if (!dayAt.has(r.date)) throw new Error(`${r.date} is not a session, and ${r.cik} has a price`);
    const list = byCik.get(r.cik);
    if (list) list.push(r);
    else byCik.set(r.cik, [r]);
  }
  let cells = 0;
  const out: Company[] = [];
  for (const c of companies) {
    const own = byCik.get(c.cik);
    if (!own) continue;
    own.sort((a, b) => a.date.localeCompare(b.date));
    const first = dayAt.get(own[0]!.date)!;
    const length = dayAt.get(own.at(-1)!.date)! - first + 1;
    out.push({ ...c, first, length, start: cells, splits: own.flatMap((r) => (r.split ? [[dayAt.get(r.date)!, r.split] as [number, number]] : [])), breaks: own.flatMap((r) => (breaks.has(`${r.cik} ${r.date}`) ? [dayAt.get(r.date)!] : [])) });
    cells += length;
  }
  const blocks: Blocks = { cells, open: new Float32Array(cells).fill(NaN), close: new Float32Array(cells).fill(NaN), volume: new Float32Array(cells).fill(NaN), typical: new Float32Array(cells) };
  for (const c of out) {
    const dollars = new Float64Array(c.length);
    let ratio = 1;
    for (const r of byCik.get(c.cik)!.reverse()) {
      const i = c.start + dayAt.get(r.date)! - c.first;
      blocks.open[i] = r.open / ratio;
      blocks.close[i] = r.close / ratio;
      blocks.volume[i] = r.volume * ratio;
      dollars[i - c.start] = r.close * r.volume;
      if (r.split) ratio *= r.split;
    }
    blocks.typical.set(typicalDollars(dollars), c.start);
  }
  return { companies: out, blocks };
}

const isOwn = (r: PriceRow): boolean => r.date >= (OWN_FROM[r.cik] ?? "");
export type OutsideRow = PriceRow & { /** The price cannot be compared with the one before. */ break?: boolean };
/**
 * Prices from outside the table that count: of companies that left, and from before a company changed its ticker. The
 * table's own row of a day always wins (`stored` is without the rows of another company that had the ticker), and
 * nothing comes in for a company that is not listed in the pack. Pure.
 */
export function outside(rows: readonly OutsideRow[], stored: readonly PriceRow[], listed: ReadonlySet<number>, newest: string): OutsideRow[] {
  const theirs = new Set(rows.map((r) => r.cik));
  const have = new Set(stored.filter((r) => theirs.has(r.cik)).map((r) => `${r.cik} ${r.date}`));
  return rows.filter((r) => listed.has(r.cik) && r.date >= FIRST_DAY && r.date <= newest && !have.has(`${r.cik} ${r.date}`));
}

/** Rows kept between runs: 40 bytes each. */
const FIELDS = 5;
function readCache(file: string): PriceRow[] {
  if (!fs.existsSync(file)) return [];
  const b = fs.readFileSync(file);
  const v = new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8);
  const out: PriceRow[] = [];
  for (let i = 0; i < v.length; i += FIELDS) out.push({ cik: v[i]!, date: new Date(v[i + 1]! * 86_400_000).toISOString().slice(0, 10), open: v[i + 2]!, close: v[i + 3]!, volume: v[i + 4]!, split: null });
  return out;
}
function writeCache(file: string, rows: readonly PriceRow[]): void {
  const v = new Float64Array(rows.length * FIELDS);
  rows.forEach((r, i) => v.set([r.cik, Date.parse(r.date) / 86_400_000, r.open, r.close, r.volume], i * FIELDS));
  put(file, Buffer.from(v.buffer));
}

/** Never half a file, also for somebody who reads it at this moment. */
function put(file: string, data: string | Buffer): void {
  fs.writeFileSync(`${file}.new`, data);
  fs.renameSync(`${file}.new`, file);
}

/**
 * One connection, one pass. With a `cache` only what it does not have, and the last week again: a missing day may have
 * been filled. A company that lost its ticker keeps its last one: leaving it out would leave out the losers.
 */
async function readDatabase(url: string, cache: string | null, until: string, log: (line: string) => void): Promise<{ rows: PriceRow[]; companies: CompanyRow[]; unclear: Set<string>; ended: Ended[] | null }> {
  const at = new URL(url);
  const local = ["localhost", "127.0.0.1"].includes(at.hostname);
  at.searchParams.delete("sslmode");
  const client = new pg.Client({ connectionString: at.toString(), ssl: local ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000, query_timeout: 60_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    const companies = (await client.query(`select cik::float8 as cik, coalesce(ticker, ticker_history -> -1 ->> 'ticker') as ticker, name, sector, is_benchmark as benchmark from falcon.companies where coalesce(ticker, ticker_history -> -1 ->> 'ticker') is not null`)).rows as CompanyRow[];
    const kept = cache ? readCache(cache) : [];
    const last = kept.reduce((m, r) => (r.date > m ? r.date : m), "");
    const newest = (await client.query(`select max(date)::text as d from falcon.prices where date <= $1`, [until])).rows[0].d as string;
    const from = last ? addDays(last, -7) : FIRST_DAY;
    const rows = kept.filter((r) => r.date < from);
    let read = 0;
    // The role stops a question after 8 seconds, so two weeks at a time.
    for (let day = from; day <= newest; day = addDays(day, 14)) {
      const got = await client.query({ text: `select cik::float8, date::text, open, close, volume::float8 from falcon.prices where date >= $1 and date <= $2`, values: [day, [addDays(day, 13), newest].sort()[0]], rowMode: "array" });
      for (const [cik, date, open, close, volume] of got.rows as Array<[number, string, number, number, number]>) rows.push({ cik, date, open, close, volume, split: null });
      read += got.rows.length;
    }
    log(`Prices: ${read} rows read, ${rows.length} in all, up to ${newest}`);
    if (cache) writeCache(cache, rows);
    const unclear = new Set((await client.query(`select cik::float8 as cik, date::text as date from falcon.prices where split_detail like 'unclear%'`)).rows.map((r) => `${r.cik} ${r.date}`));
    const splits = new Map((await client.query(`select cik::float8 as cik, date::text as date, split_ratio as split from falcon.prices where split_ratio is not null`)).rows.map((r) => [`${r.cik} ${r.date}`, r.split as number]));
    for (const r of rows) r.split = splits.get(`${r.cik} ${r.date}`) ?? null;
    // The companies that left came with their own columns. The same migration took out the rows OWN_FROM is there for.
    const hasEnded = (await client.query(`select 1 from pg_attribute where attrelid = 'falcon.companies'::regclass and attname = 'ended_on' and not attisdropped`)).rows.length > 0;
    const ended = hasEnded ? ((await client.query(`select cik::float8 as cik, coalesce(ticker, ticker_history -> -1 ->> 'ticker') as ticker, name, sector, ended_on::text as day, ended_why as why, ended_value as value, ended_url as url from falcon.companies where ended_on is not null`)).rows as Ended[]) : null;
    return { rows: hasEnded ? rows : rows.filter(isOwn), companies, unclear, ended };
  } finally {
    await client.end();
  }
}

/** A price day that was looked into: `recorded` in the table, `applied` in the pack, and the filing that says so. */
export type SplitRow = { ticker: string; day: string; gap: number; recorded: number | null; applied: number | null; break: boolean; filing: string | null; quote: string | null };

/** What happened to the splits in this build, for the end of PACK.md. Pure. */
export function splitReport(all: readonly SplitRow[]): string {
  const same = (r: SplitRow) => r.recorded !== null && r.applied !== null && Math.abs(r.recorded / r.applied - 1) < 1e-3;
  const n = (f: (r: SplitRow) => boolean) => all.filter(f).length;
  const unclear = all.filter((r) => r.break);
  return `
## Splits in this build

Every recorded split and every jump at the open was compared with the company's own 8-K and 6-K filings (splits.json has them all).

- ${n((r) => same(r) && !!r.filing)} recorded splits confirmed, ${n((r) => same(r) && !r.filing)} kept without a filing, ${n((r) => r.recorded !== null && r.applied !== null && !same(r))} with another ratio than recorded
- ${n((r) => r.recorded === null && r.applied !== null)} splits added that were not recorded, each with its filing
- ${unclear.length} days unclear: they are in \`breaks\`. ${unclear.filter((r) => r.recorded !== null).length} of them were recorded as a split

Unclear (open against the last close): ${unclear.map((r) => `${r.ticker} ${r.day} x${+r.gap.toPrecision(3)}`).join(", ") || "none"}
`;
}

/** Puts the splits a filing confirms into `rows`, and returns the days on which a price cannot be compared. */
async function settleSplits(rows: PriceRow[], companies: readonly CompanyRow[], filings: ReadonlyMap<number, readonly Filing[]>, unclear: ReadonlySet<string>, file: string, today: string, log: (line: string) => void): Promise<{ breaks: Set<string>; report: SplitRow[]; problem: string | null }> {
  const name = new Map(companies.map((c) => [c.cik, c.ticker]));
  rows.sort((a, b) => a.cik - b.cik || (a.date < b.date ? -1 : 1));
  const funds = new Set(companies.filter((c) => c.benchmark).map((c) => c.cik));
  const at = new Map<string, PriceRow>();
  const suspects = [];
  for (let from = 0, to = 0; from < rows.length; from = to) {
    while (to < rows.length && rows[to]!.cik === rows[from]!.cik) to++;
    if (funds.has(rows[from]!.cik)) continue;
    const own = rows.slice(from, to);
    // 6-Ks have no item numbers and are not in this list: companies abroad are asked about by the size of the jump alone.
    const charter = (filings.get(own[0]!.cik) ?? []).filter((f) => f.items?.some((i) => i === "5.03" || i === "3.03")).map((f) => Date.parse(f.at));
    const found = suspectsIn(own[0]!.cik, own satisfies Bar[], (d) => charter.some((t) => t > Date.parse(d) - 12 * 86_400_000 && t < Date.parse(d) + 6 * 86_400_000));
    if (!found.length) continue;
    suspects.push(...found);
    const byDate = new Map(own.map((r) => [r.date, r]));
    for (const s of found) at.set(`${s.cik} ${s.date}`, byDate.get(s.date)!);
  }
  const breaks = new Set<string>();
  const report: SplitRow[] = [];
  const { checks, problem } = await checkSplits(suspects, file, today, log);
  for (const c of checks) {
    const key = `${c.cik} ${c.date}`;
    // The database's own check may have called the day unclear and taken its ratio out.
    const v = verdict(c) ?? (unclear.has(key) ? "break" : null);
    at.get(key)!.split = typeof v === "number" ? v : null;
    if (v === "break") breaks.add(key);
    const filing = c.proof ? `https://www.sec.gov/Archives/edgar/data/${c.cik}/${c.proof.accession.replaceAll("-", "")}/${c.proof.accession}-index.htm` : null;
    if (v !== null) report.push({ ticker: name.get(c.cik)!, day: c.date, gap: c.gap, recorded: c.recorded, applied: typeof v === "number" ? v : null, break: v === "break", filing, quote: c.proof?.quote ?? null });
  }
  // A day the table calls unclear stays one when its gap looks ordinary and nobody was asked about it.
  for (const key of unclear) if (!at.has(key)) breaks.add(key);
  return { breaks, report: report.sort((a, b) => a.ticker.localeCompare(b.ticker) || a.day.localeCompare(b.day)), problem };
}

/* ------------------------------------------------------------------ events */

export type Events = { from: string; through: string; types: readonly Type[]; forms: string[]; company: number[]; type: number[]; at: number[]; form: number[]; accession: string[]; kind: Record<string, string> };

/** By time. Left out: what came before the company's first price, and the prospectus of its own listing. Pure. */
export function eventsOf(filings: ReadonlyMap<number, readonly Filing[]>, companies: readonly Company[], opens: readonly number[], through: string, kinds: Readonly<Record<string, string>>): { events: Events; early: number; listing: number } {
  const forms: string[] = [];
  const end = knownUntil(through);
  const all: Array<{ company: number; type: Type; at: number; form: string; accession: string }> = [];
  let [early, listing] = [0, 0];
  companies.forEach((c, company) => {
    for (const f of filings.get(c.cik) ?? []) {
      const at = Date.parse(f.at) / 1000;
      if (at > end) continue;
      for (const type of typesOf(f)) {
        if (at < opens[c.first]!) early++;
        else if (type === "offering" && c.first > 0 && at < (opens[c.first + LISTING_SESSIONS] ?? Infinity)) listing++;
        else all.push({ company, type, at, form: f.form, accession: f.accession });
      }
    }
  });
  all.sort((a, b) => a.at - b.at || a.company - b.company || TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
  const events: Events = { from: FIRST_DAY, through, types: TYPES, forms, company: [], type: [], at: [], form: [], accession: [], kind: {} };
  all.forEach((e, i) => {
    if (!forms.includes(e.form)) forms.push(e.form);
    events.company.push(e.company);
    events.type.push(TYPES.indexOf(e.type));
    events.at.push(e.at);
    events.form.push(forms.indexOf(e.form));
    events.accession.push(e.accession);
    if (e.type === "earnings" && kinds[e.accession]) events.kind[i] = kinds[e.accession]!;
  });
  return { events, early, listing };
}

/* ------------------------------------------------------------------ insiders */

/** Looks a company's day up in the blocks: the close as it was printed, and the dollars usually traded. Pure. */
export function lookup(companies: readonly Company[], blocks: Blocks, days: readonly string[]) {
  const place = new Map(companies.map((c) => [c.cik, c]));
  const dayAt = new Map(days.map((d, i) => [d, i]));
  const cell = (cik: number, day: string): [Company, number, number] | null => {
    const [c, d] = [place.get(cik), dayAt.get(day)];
    return c && d !== undefined && d >= c.first && d < c.first + c.length ? [c, d, c.start + d - c.first] : null;
  };
  return {
    close(cik: number, day: string): number | null {
      const at = cell(cik, day);
      if (!at || !(blocks.close[at[2]]! > 0)) return null;
      return at[0].splits.reduce((v, [d, ratio]) => (d > at[1] ? v * ratio : v), blocks.close[at[2]]!);
    },
    usual(cik: number, day: string): number | null {
      const at = cell(cik, day);
      return at && blocks.typical[at[2]]! >= 0 ? blocks.typical[at[2]]! : null;
    },
  };
}

/**
 * By time, without what was filed before a company's first price. `person` only tells which rows are about the same one,
 * `since` when the first filing of a company's people was known, null where there never was one. Pure.
 */
export function insiderFile(rows: readonly Insider[], companies: readonly Company[], opens: readonly number[], through: string, since: ReadonlyMap<number, string> = new Map()) {
  const place = new Map(companies.map((c, i) => [c.cik, i]));
  const all = rows.map((r) => ({ ...r, value: Math.round(r.value), company: place.get(r.cik)!, at: knownAt(r.day) })).filter((r) => r.value > 0 && r.at >= opens[companies[r.company]!.first]!);
  all.sort((a, b) => a.at - b.at || a.company - b.company || a.side - b.side || a.accession.localeCompare(b.accession));
  const people = new Map<string, number>();
  for (const { person } of all) if (!people.has(person)) people.set(person, people.size);
  return { from: FIRST_DAY, through, roles: ROLES, company: all.map((r) => r.company), at: all.map((r) => r.at), side: all.map((r) => r.side), value: all.map((r) => r.value), role: all.map((r) => ROLES.indexOf(r.role)), planned: all.map((r) => (r.planned ? 1 : 0)), accession: all.map((r) => r.accession), person: all.map((r) => people.get(r.person)!), since: companies.map((c) => (since.has(c.cik) ? knownAt(since.get(c.cik)!) : null)) };
}

/* ------------------------------------------------------------------ expected earnings */

/** Releases before the first session that tell what was expected in the first months. */
const EXPECTED_FROM = "2024-01-01";

/** One row per release, by time: the day the next one can be expected, as a place in `sessions`, or -1. Pure. */
export function upcomingFile(releases: ReadonlyMap<number, readonly Release[]>, companies: readonly Company[], opens: readonly number[], days: readonly string[], through: string) {
  const all = withComing(days);
  const place = sessionPlaces(all);
  const end = knownUntil(through);
  const rows = companies.flatMap((c, company) =>
    expectations(releases.get(c.cik) ?? [], place).flatMap(({ at: iso, day }) => {
      const at = Date.parse(iso) / 1000;
      if (iso < EXPECTED_FROM || at > end || (c.first > 0 && at < opens[c.first]!)) return [];
      return [{ company, at, day: day === null || day < days[0]! ? -1 : place(day) }];
    }),
  );
  rows.sort((a, b) => a.at - b.at || a.company - b.company);
  return { from: FIRST_DAY, through, sessions: all, company: rows.map((r) => r.company), at: rows.map((r) => r.at), day: rows.map((r) => r.day) };
}

/* ------------------------------------------------------------------ buybacks */

/** New and larger programs, by time. The company's size is the one of the day before the filing. Pure. */
export function buybackFile(docs: readonly Doc[], filings: ReadonlyMap<number, readonly Filing[]>, shares: Shares, companies: readonly Company[], close: (cik: number, day: string) => number | null, opens: readonly number[], days: readonly string[], through: string) {
  const place = new Map(companies.map((c, i) => [c.cik, i]));
  const at = new Map([...filings.values()].flatMap((fs) => fs.map((f) => [f.accession, f.at] as const)));
  const byFiling = new Map<string, Doc[]>();
  for (const d of docs) if (place.has(d.cik)) byFiling.set(d.id.split(":")[0]!, [...(byFiling.get(d.id.split(":")[0]!) ?? []), d]);
  const found: Buyback[] = [];
  for (const [accession, parts] of byFiling) {
    // Filings from before the pack are not in the list of filings: their day is enough, they only tell a retelling.
    const accepted = at.get(accession) ?? (parts[0]!.day < FIRST_DAY ? `${parts[0]!.day}T21:00:00.000Z` : null);
    if (!accepted) continue;
    const { cik } = parts[0]!;
    const day = newYork(Date.parse(accepted)).date;
    const told = buybackIn(parts.flatMap((p) => p.lines), day);
    if (!told) continue;
    const before = days.filter((d) => d < day && d >= addDays(day, -10) && close(cik, d) !== null).at(-1);
    const splits = (from: string, to: string) => companies[place.get(cik)!]!.splits.reduce((n, [d, ratio]) => (days[d]! > from && days[d]! <= to ? n * ratio : n), 1);
    const outstanding = before ? outstandingOn(shares, cik, before, splits) : null;
    found.push({ ...told, cik, day, at: accepted, accession, form: "8-K", outstanding, worth: outstanding && before ? outstanding * close(cik, before)! : null });
  }
  const { rows: settled, out } = settle(found);
  const end = knownUntil(through);
  const rows = settled.map((r) => ({ ...r, company: place.get(r.cik)!, time: Date.parse(r.at) / 1000 })).filter((r) => r.day >= FIRST_DAY && r.time <= end && r.time >= opens[companies[r.company]!.first]!);
  rows.sort((a, b) => a.time - b.time || a.company - b.company);
  return { rows, out, file: { from: FIRST_DAY, through, forms: ["8-K"], company: rows.map((r) => r.company), at: rows.map((r) => r.time), kind: rows.map((r) => r.kind), amount: rows.map((r) => r.amount), form: rows.map(() => 0), accession: rows.map((r) => r.accession) } };
}

/* ------------------------------------------------------------------ debt and cash */

/** One row per report, by time. Of the reports before the first session only the last one of a company. Pure. */
export function balanceFile(rows: readonly Balance[], companies: readonly Company[], through: string) {
  const place = new Map(companies.map((c, i) => [c.cik, i]));
  const all = rows.flatMap((r) => (place.has(r.cik) ? [{ ...r, company: place.get(r.cik)!, at: knownAt(r.filed) }] : []));
  // Several of one evening keep their order: the last one counts.
  all.sort((a, b) => a.at - b.at || a.company - b.company);
  const last = new Map(all.flatMap((r, i) => (r.filed < FIRST_DAY ? [[r.company, i] as const] : [])));
  const kept = all.filter((r, i) => r.filed >= FIRST_DAY || last.get(r.company) === i);
  const currencies = [...new Set(kept.map((r) => r.currency))].sort();
  const forms = [...new Set(kept.map((r) => r.form))].sort();
  return { from: FIRST_DAY, through, currencies, forms, company: kept.map((r) => r.company), at: kept.map((r) => r.at), end: kept.map((r) => r.end), until: kept.map((r) => r.until), debt: kept.map((r) => r.debt), cash: kept.map((r) => r.cash), currency: kept.map((r) => currencies.indexOf(r.currency)), form: kept.map((r) => forms.indexOf(r.form)), accession: kept.map((r) => r.accession) };
}

/* ------------------------------------------------------------------ all of it */

const json = <T>(file: string, none: T): T => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : none);
const byTicker = (a: CompanyRow, b: CompanyRow) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : a.cik - b.cik);

/** The session after `last`, and when its prices are expected: they come from 01:00 New York on the day after it. Pure. */
export function nextDay(last: string): { day: string; by: number } {
  const day = sessionOnOrAfter(addDays(last, 1));
  return { day, by: nyInstant(addDays(day, 1), 3 * 60) / 1000 };
}

export type Built = { built: string; /** The last session with prices. */ last: string; /** Per kind the last day that is whole, null when there is no file. */ through: Record<string, string | null>; /** What SEC did not deliver. */ problems: string[] };

export type PackOptions = {
  databaseUrl: string;
  out: string;
  /** Keep the prices read before in the cache and ask only for the last week. */
  keepPrices?: boolean;
  /** Without events: SEC is not asked, and an events file that is there is removed. */
  pricesOnly?: boolean;
  /** As if it were this moment: no day that was not over then is in the pack. */
  nowMs?: number;
  log: (line: string) => void;
};

export async function buildPack(o: PackOptions): Promise<Built> {
  const { out, log } = o;
  const cache = path.join(out, "cache");
  const today = newYork(o.nowMs ?? Date.now()).date;
  fs.mkdirSync(cache, { recursive: true });
  // The licences do not allow passing any of this on: git must not see it.
  const ignore = path.join(out, "..", ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n");
  const problems: string[] = [];
  const problem = (kind: string, text: string | null) => {
    if (!text) return;
    problems.push(`${kind}: ${text}`);
    log(`${kind}: ${text}`);
  };

  const stored = await readDatabase(o.databaseUrl, o.keepPrices ? path.join(cache, "prices.f64") : null, addDays(today, -1), log);
  // Companies that left: from the table, or from a file while the table has no columns for them. One that is in the
  // table keeps its row there and only gets the mark.
  const ended = new Map((stored.ended ?? json<Ended[]>(path.join(cache, "ended", "ended.json"), [])).map((e) => [e.cik, e]));
  const inTable = new Set(stored.companies.map((c) => c.cik));
  const listed = [...stored.companies, ...[...ended.values()].filter((e) => !inTable.has(e.cik)).map(({ cik, ticker, name, sector }) => ({ cik, ticker, name, sector, benchmark: false }))].sort(byTicker);
  let rows = stored.rows;
  const newest = rows.reduce((m, r) => (r.date > m ? r.date : m), "");
  const old = outside(stored.ended ? [] : json<OutsideRow[]>(path.join(cache, "ended", "prices.json"), []), stored.rows, new Set(listed.map((c) => c.cik)), newest);
  if (old.length) log(`Prices from outside the table: ${old.length} rows of ${new Set(old.map((r) => r.cik)).size} companies`);
  rows = rows.concat(old);
  const days = sessions(FIRST_DAY, newest);
  const opens = days.map((d) => nyInstant(d, OPEN_MINUTE) / 1000);
  const closes = days.map((d) => nyInstant(d, closeMinute(d)) / 1000);

  forgetIndexes();
  const read = o.pricesOnly ? null : await readFilings(listed.filter((c) => !c.benchmark).map((c) => c.cik), cache, today, log);
  if (read) {
    problem("filings", read.problem);
    // Without its filings a company would look like one where nothing happened: it comes when SEC has answered.
    rows = rows.filter((r) => read.filings.has(r.cik) || listed.some((c) => c.benchmark && c.cik === r.cik));
  }
  const { breaks, report, problem: splitProblem } = await settleSplits(rows, listed, read?.filings ?? new Map(), stored.unclear, path.join(cache, "split-checks.ndjson"), today, log);
  problem("splits", splitProblem);
  for (const r of old) if (r.break) breaks.add(`${r.cik} ${r.date}`);
  const { companies, blocks } = layOut(rows, breaks, listed, days);
  log(`${companies.length} companies with prices, ${blocks.cells} cells, ${days.length} sessions, ${companies.reduce((n, c) => n + c.breaks.length, 0)} breaks`);
  const sectors = [...new Set(companies.map((c) => c.sector ?? "Unknown"))].sort();
  /** The same in every file of one build: company numbers of two builds do not match. */
  const built = new Date().toISOString();

  const files: Record<string, string> = {};
  const through: Built["through"] = {};
  const boxes = { ...BOXES };
  /** One kind that cannot be read takes only its own file away. */
  const kind = async (name: string, box: string, make: () => Promise<{ through: string }>) => {
    try {
      if (!read) throw new Error("not in this build");
      const file = await make();
      files[`${name}.json`] = JSON.stringify({ built, ...file });
      through[name] = file.through;
    } catch (err) {
      through[name] = null;
      boxes[box] = { status: "missing", why: "Not in this build." };
      if (read) problem(name, why(err));
    }
  };
  const listedNow = new Set(companies.filter((c) => !c.benchmark).map((c) => c.cik));
  const { close, usual } = lookup(companies, blocks, days);
  if (read) {
    const { events, early, listing } = eventsOf(read.filings, companies, opens, read.through, json(path.join(cache, "release-kinds.json"), {}));
    log(`${events.at.length} events up to ${read.through}; left out: ${early} from before the first price, ${listing} listing prospectuses`);
    files["events.json"] = JSON.stringify({ built, ...events });
    through.events = read.through;
    const at = new Map(companies.map((c, i) => [c.cik, i]));
    files["judged.json"] = JSON.stringify({ built, rows: json<Array<{ cik: number }>>(path.join(cache, "judged.json"), []).flatMap(({ cik, ...e }) => (at.has(cik) ? [{ company: at.get(cik), ...e }] : [])) });
  }
  await kind("upcoming", "event:upcoming", async () => {
    const old = await readOldReleases([...listedNow], cache, log);
    const file = upcomingFile(new Map(companies.map((c) => [c.cik, releasesOf(old.get(c.cik), read!.filings.get(c.cik))])), companies, opens, days, read!.through);
    log(`${file.at.length} releases, a next day expected after ${file.day.filter((d) => d >= 0).length}`);
    return file;
  });
  await kind("insider", "event:insider", async () => {
    const dir = path.join(cache, "insider");
    const { quarters, through: published } = await readQuarters(dir, today, log);
    const singles = await readSingles(dir, published, addDays(today, -1), listedNow, log);
    problem("insider", singles.problem);
    // One quarter at a time: all of them together would fill the memory.
    const parts = function* () {
      yield* quarterTables(dir, quarters);
      yield joined(singles.tables);
    };
    const { rows: trades, out: left, since } = insidersIn(parts(), listedNow, close, usual);
    const file = insiderFile(trades, companies, opens, singles.through, since);
    log(`${file.at.length} insider filings up to ${singles.through}; trades left out: ${Object.entries(left).map(([reason, n]) => `${n} ${reason}`).join(", ")}`);
    return file;
  });
  await kind("buyback", "event:buyback", async () => {
    // Searched up to the day events.json is complete for: the times come from there.
    const got = await readBuybackDocs(new Set(companies.map((c) => c.cik)), cache, read!.through, log);
    problem("buyback", got.problem);
    const programs = buybackFile(got.docs, read!.filings, await readShares(path.join(cache, "shares"), today), companies, close, opens, days, got.through);
    log(`${programs.rows.length} buyback programs; left out: ${Object.entries(programs.out).map(([reason, n]) => `${n} ${reason}`).join(", ")}`);
    return programs.file;
  });
  /** The last day whose reports the financials have, once their folder was made by hand. */
  let figures: string | null = null;
  await kind("balance", "rule:debt", async () => {
    const dir = path.join(cache, "balance");
    const beside = financialsBeside(dir);
    const got = await readBalances(dir, listedNow, addDays(today, -1), log, beside ?? undefined);
    problem("balance", got.problem);
    if (beside) figures = got.through;
    const known = balanceFile(balances(got.sheets, got.reports, got.notes), companies, got.through);
    log(`${known.at.length} reports with a balance sheet; both figures in ${known.debt.filter((d, i) => d !== null && known.cash[i] !== null).length}`);
    return known;
  });
  forgetIndexes();

  const block = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  put(path.join(out, "prices.bin"), Buffer.concat([block(blocks.open), block(blocks.close), block(blocks.volume), block(blocks.typical)]));
  for (const name of ["events", "judged", "insider", "upcoming", "buyback", "balance"]) {
    const text = files[`${name}.json`];
    if (text) put(path.join(out, `${name}.json`), text);
    else fs.rmSync(path.join(out, `${name}.json`), { force: true });
  }
  // After the pack's own files are let go of nothing else needs the memory at the same time.
  if (figures) {
    try {
      put(path.join(out, FINANCIALS), writeFinancials(path.join(cache, "balance"), listedNow, built, figures, log));
      through.financials = figures;
    } catch (err) {
      through.financials = null;
      problem("financials", why(err));
    }
  }
  if (!through.financials) fs.rmSync(path.join(out, FINANCIALS), { force: true });
  // Counted from the finished pack (numbers.ts); those of another one do not fit.
  fs.rmSync(path.join(out, "numbers.json"), { force: true });
  put(path.join(out, "PACK.md"), fs.readFileSync(path.join(import.meta.dirname, "../PACK.md"), "utf8") + splitReport(report));
  put(path.join(out, "splits.json"), JSON.stringify({ built, rows: report }, null, 1));
  const column = <K extends keyof Company>(k: K) => companies.map((c) => c[k]);
  const dayAt = new Map(days.map((d, i) => [d, i]));
  const end = (c: Company) => {
    const e = ended.get(c.cik);
    const last = c.first + c.length - 1;
    if (!e || e.day > newest) return null;
    if (e.day < days[last]!) return log(`${c.ticker}: ended on ${e.day}, but its prices go to ${days[last]}: not marked`), null;
    return { day: dayAt.get(e.day) ?? last, why: e.why, value: e.value, url: e.url };
  };
  // Last: whoever sees a new `built` here finds the other files in place.
  put(
    path.join(out, "pack.json"),
    JSON.stringify({
      format: 1, built, days, opens, closes, next: nextDay(newest), through, cells: blocks.cells, sectors,
      companies: { cik: column("cik"), ticker: column("ticker"), name: column("name"), sector: companies.map((c) => sectors.indexOf(c.sector ?? "Unknown")), first: column("first"), length: column("length"), start: column("start"), splits: column("splits"), breaks: column("breaks"), ended: companies.map(end) },
      benchmark: companies.findIndex((c) => c.benchmark), boxes,
    }),
  );
  log(`Written to ${out}`);
  return { built, last: newest, through, problems };
}
