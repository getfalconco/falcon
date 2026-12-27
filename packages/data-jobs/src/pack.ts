/**
 * The Workflows page's real data, as files the web server reads at once: prices of every company, and the filings that
 * a form or an item number proves by itself. Nothing is bought and nothing is written to the database. PACK.md says
 * what is in the files; a copy of it goes with them.
 *
 * Built anew every time from the cache next to the files, which holds what was read before, so the next day only asks
 * for what is new. Each file is put in place whole.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { addDays, closeMinute, nyInstant, OPEN_MINUTE, sessions } from "./calendar.ts";
import { readFilings, type Filing } from "./sec-list.ts";
import { checkSplits, suspectsIn, verdict, type Bar } from "./splits.ts";

export const FIRST_DAY = "2024-07-01";
const TYPICAL_DAYS = 60;
/** The prospectus of a company's own listing is no "new share offering". */
const LISTING_SESSIONS = 10;

export type PriceRow = { cik: number; date: string; open: number; close: number; volume: number; split: number | null };
export type CompanyRow = { cik: number; ticker: string; name: string; sector: string | null; benchmark: boolean };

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
  "event:insider": { status: "missing", why: "Insider reports are not collected yet." },
  "event:buyback": { status: "missing", why: "A buyback has no item number of its own, so finding it takes reading the filings." },
  "event:upcoming": { status: "missing", why: "The day each earnings date was announced is not known for the past." },
  "rule:size": { status: "coarse", why: "By the dollars traded a day over the 60 trading days before, not by market value, which is only known for today." },
  "rule:sector": { status: "coarse", why: "From the SEC's industry code as it is today." },
  "rule:move": { status: "real", why: "From daily closes, adjusted for splits but not for dividends." },
  "rule:volume": { status: "real", why: "From daily closes and the shares traded." },
  "rule:trend": { status: "real", why: "From SPY, a fund that follows the S&P 500. It needs 200 closes, so it starts in April 2025." },
  "rule:held": { status: "real", why: "From the workflow's own trades." },
  "rule:news": { status: "missing", why: "The news was not scanned for this period." },
  "rule:debt": { status: "missing", why: "Debt and cash from the reports are not collected yet." },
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

/** One connection, one pass, only what the cache does not have. The last week is asked for again: a missing day may have been filled. */
async function readDatabase(url: string, cache: string, full: boolean, log: (line: string) => void): Promise<{ rows: PriceRow[]; companies: CompanyRow[] }> {
  const at = new URL(url);
  const local = ["localhost", "127.0.0.1"].includes(at.hostname);
  at.searchParams.delete("sslmode");
  const client = new pg.Client({ connectionString: at.toString(), ssl: local ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000, query_timeout: 60_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    const companies = (await client.query(`select cik::float8 as cik, ticker, name, sector, is_benchmark as benchmark from falcon.companies where ticker is not null order by ticker`)).rows as CompanyRow[];
    const kept = full ? [] : readCache(cache);
    const last = kept.reduce((m, r) => (r.date > m ? r.date : m), "");
    const newest = (await client.query(`select max(date)::text as d from falcon.prices`)).rows[0].d as string;
    const from = last ? addDays(last, -7) : FIRST_DAY;
    const rows = kept.filter((r) => r.date < from);
    let read = 0;
    // The role stops a question after 8 seconds, so two weeks at a time.
    for (let day = from; day <= newest; day = addDays(day, 14)) {
      const got = await client.query({ text: `select cik::float8, date::text, open, close, volume::float8 from falcon.prices where date >= $1 and date < $2`, values: [day, addDays(day, 14)], rowMode: "array" });
      for (const [cik, date, open, close, volume] of got.rows as Array<[number, string, number, number, number]>) rows.push({ cik, date, open, close, volume, split: null });
      read += got.rows.length;
    }
    log(`Prices: ${read} rows read, ${rows.length} in all, up to ${newest}`);
    writeCache(cache, rows);
    const splits = new Map((await client.query(`select cik::float8 as cik, date::text as date, split_ratio as split from falcon.prices where split_ratio is not null`)).rows.map((r) => [`${r.cik} ${r.date}`, r.split as number]));
    for (const r of rows) r.split = splits.get(`${r.cik} ${r.date}`) ?? null;
    return { rows, companies };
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
async function settleSplits(rows: PriceRow[], companies: readonly CompanyRow[], filings: ReadonlyMap<number, readonly Filing[]>, file: string, log: (line: string) => void): Promise<{ breaks: Set<string>; report: SplitRow[] }> {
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
  for (const c of await checkSplits(suspects, file, log)) {
    const key = `${c.cik} ${c.date}`;
    const v = verdict(c);
    at.get(key)!.split = typeof v === "number" ? v : null;
    if (v === "break") breaks.add(key);
    const filing = c.proof ? `https://www.sec.gov/Archives/edgar/data/${c.cik}/${c.proof.accession.replaceAll("-", "")}/${c.proof.accession}-index.htm` : null;
    if (v !== null) report.push({ ticker: name.get(c.cik)!, day: c.date, gap: c.gap, recorded: c.recorded, applied: typeof v === "number" ? v : null, break: v === "break", filing, quote: c.proof?.quote ?? null });
  }
  return { breaks, report: report.sort((a, b) => a.ticker.localeCompare(b.ticker) || a.day.localeCompare(b.day)) };
}

/* ------------------------------------------------------------------ events */

export type Events = { from: string; through: string; types: readonly Type[]; forms: string[]; company: number[]; type: number[]; at: number[]; form: number[]; accession: string[]; kind: Record<string, string> };

/** By time. Left out: what came before the company's first price, and the prospectus of its own listing. Pure. */
export function eventsOf(filings: ReadonlyMap<number, readonly Filing[]>, companies: readonly Company[], opens: readonly number[], through: string, kinds: Readonly<Record<string, string>>): { events: Events; early: number; listing: number } {
  const forms: string[] = [];
  const end = nyInstant(addDays(through, 1), 0) / 1000;
  const all: Array<{ company: number; type: Type; at: number; form: string; accession: string }> = [];
  let [early, listing] = [0, 0];
  companies.forEach((c, company) => {
    for (const f of filings.get(c.cik) ?? []) {
      const at = Date.parse(f.at) / 1000;
      if (at >= end) continue;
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

/* ------------------------------------------------------------------ all of it */

const json = <T>(file: string, none: T): T => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : none);

export async function buildPack(o: { databaseUrl: string; out: string; full?: boolean; /** Without events: SEC is not asked, and an events file that is there is removed. */ pricesOnly?: boolean; log: (line: string) => void }): Promise<void> {
  const { out, log } = o;
  const cache = path.join(out, "cache");
  fs.mkdirSync(cache, { recursive: true });
  // The licences do not allow passing any of this on: git must not see it.
  const ignore = path.join(out, "..", ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n");

  const { rows: stored, companies: listed } = await readDatabase(o.databaseUrl, path.join(cache, "prices.f64"), o.full === true, log);
  const rows = stored.filter((r) => r.date >= (OWN_FROM[r.cik] ?? ""));
  const newest = rows.reduce((m, r) => (r.date > m ? r.date : m), "");
  const days = sessions(FIRST_DAY, newest);
  const opens = days.map((d) => nyInstant(d, OPEN_MINUTE) / 1000);
  const closes = days.map((d) => nyInstant(d, closeMinute(d)) / 1000);
  const read = o.pricesOnly ? null : await readFilings(listed.filter((c) => !c.benchmark).map((c) => c.cik), cache, log);
  const { breaks, report } = await settleSplits(rows, listed, read?.filings ?? new Map(), path.join(cache, "split-checks.ndjson"), log);
  const { companies, blocks } = layOut(rows, breaks, listed, days);
  log(`${companies.length} companies with prices, ${blocks.cells} cells, ${days.length} sessions, ${companies.reduce((n, c) => n + c.breaks.length, 0)} breaks`);
  const sectors = [...new Set(companies.map((c) => c.sector ?? "Unknown"))].sort();
  /** The same in every file of one build: company numbers of two builds do not match. */
  const built = new Date().toISOString();

  let events = "";
  let judged = "";
  if (read) {
    const { filings, through } = read;
    const got = eventsOf(filings, companies, opens, through, json(path.join(cache, "release-kinds.json"), {}));
    log(`${got.events.at.length} events up to ${through}; left out: ${got.early} from before the first price, ${got.listing} listing prospectuses`);
    events = JSON.stringify({ built, ...got.events });
    const at = new Map(companies.map((c, i) => [c.cik, i]));
    judged = JSON.stringify({ built, rows: json<Array<{ cik: number }>>(path.join(cache, "judged.json"), []).flatMap(({ cik, ...e }) => (at.has(cik) ? [{ company: at.get(cik), ...e }] : [])) });
  }

  const block = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  put(path.join(out, "prices.bin"), Buffer.concat([block(blocks.open), block(blocks.close), block(blocks.volume), block(blocks.typical)]));
  for (const [name, text] of [["events.json", events], ["judged.json", judged]] as const) {
    if (text) put(path.join(out, name), text);
    else fs.rmSync(path.join(out, name), { force: true });
  }
  put(path.join(out, "PACK.md"), fs.readFileSync(path.join(import.meta.dirname, "../PACK.md"), "utf8") + splitReport(report));
  put(path.join(out, "splits.json"), JSON.stringify({ built, rows: report }, null, 1));
  const column = <K extends keyof Company>(k: K) => companies.map((c) => c[k]);
  // Last: whoever sees a new `built` here finds the other files in place.
  put(
    path.join(out, "pack.json"),
    JSON.stringify({
      format: 1, built, days, opens, closes, cells: blocks.cells, sectors,
      companies: { cik: column("cik"), ticker: column("ticker"), name: column("name"), sector: companies.map((c) => sectors.indexOf(c.sector ?? "Unknown")), first: column("first"), length: column("length"), start: column("start"), splits: column("splits"), breaks: column("breaks") },
      benchmark: companies.findIndex((c) => c.benchmark), boxes: BOXES,
    }),
  );
  log(`Written to ${out}`);
}
