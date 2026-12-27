/**
 * Which filings a company made and when SEC accepted them, from SEC's list per company. No document is opened, so
 * nothing is known but the form, the item numbers of an 8-K and the time.
 *
 * The answers are kept in one file, a line per company. A stopped read goes on where it was. Once every company was
 * read, SEC's daily index says which ones filed since, and only those are read again.
 */

import fs from "node:fs";
import { addDays, isFilingDay, newYork } from "./calendar.ts";

export type Filing = { accession: string; /** ISO, UTC: when SEC accepted it. */ at: string; form: string; items: string[] };
type Line = { cik: number; filings: Filing[] };
/** `through`: every filing up to this day is here. `from`: the day before the first full read began, until it is done. */
type State = { through: string | null; from: string | null };

const SINCE = "2024-06-28";
/** Kept in the file, also where nothing uses them yet. Not 424B2: a bank files thousands for its notes. */
const FORMS = new Set(["8-K", "8-K/A", "NT 10-K", "NT 10-Q", "NT 20-F", "424B1", "424B3", "424B4", "424B5", "S-1", "S-3", "S-3ASR", "F-1", "F-3", "25", "25-NSE"]);
/** Five requests a second at most, for all of them together. SEC allows ten to everybody at this address. */
const SPACING_MS = 205;
const TRIES = 5;
const UA = process.env.SEC_EDGAR_USER_AGENT?.trim() || "Falcon research@getfalcon.co";

export class Stop extends Error {}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let nextAt = 0;

/** Null when SEC does not have it. `most`: stop after about so many bytes, a filing's pictures come last. A 403 is SEC's answer to too many requests: that ends the whole read. */
export async function get(url: string, most = Infinity): Promise<string | null> {
  for (let tries = 1; ; tries++) {
    const at = Math.max(Date.now(), nextAt);
    nextAt = at + SPACING_MS;
    await wait(at - Date.now());
    let why: string;
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" }, signal: AbortSignal.timeout(30_000) });
      if (res.ok && most === Infinity) return await res.text();
      if (res.ok) {
        const parts: Uint8Array[] = [];
        let size = 0;
        for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
          parts.push(part);
          if ((size += part.length) >= most) break;
        }
        return Buffer.concat(parts).toString("utf8");
      }
      // The archive also answers 403 for a file that is not there.
      if (res.status === 404 || (res.status === 403 && url.includes("/daily-index/"))) return null;
      if (res.status === 403) throw new Stop("SEC refuses requests from here for now (403)");
      why = `HTTP ${res.status}`;
    } catch (err) {
      if (err instanceof Stop) throw err;
      why = err instanceof Error ? err.message : String(err);
    }
    if (tries === TRIES) throw new Error(`${why} for ${url}`);
    await wait(2 ** tries * 1000);
  }
}

type Columns = { accessionNumber: string[]; acceptanceDateTime: string[]; form: string[]; items: string[] };

/** Pure. */
export function filingsIn(c: Columns): Filing[] {
  return c.form.flatMap((form, i) => {
    const at = c.acceptanceDateTime[i]!;
    return FORMS.has(form) && at >= SINCE ? [{ accession: c.accessionNumber[i]!, at, form, items: (c.items[i] ?? "").split(",").filter(Boolean) }] : [];
  });
}

async function readCompany(cik: number): Promise<Filing[]> {
  const text = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
  if (text === null) return [];
  const { filings } = JSON.parse(text) as { filings: { recent: Columns; files?: Array<{ name: string; filingTo: string }> } };
  const out = filingsIn(filings.recent);
  // The newest thousand filings are in the first answer, older ones in more files.
  for (const f of filings.files ?? []) {
    if (f.filingTo < SINCE) continue;
    const more = await get(`https://data.sec.gov/submissions/${f.name}`);
    if (more === null) throw new Error(`${f.name} is not there`);
    out.push(...filingsIn(JSON.parse(more) as Columns));
  }
  return [...new Map(out.map((f) => [f.accession, f])).values()].sort((a, b) => a.at.localeCompare(b.at));
}

/** The companies that filed one of the forms on a day, from SEC's index of it. Pure. */
export function filersIn(index: string): number[] {
  return index.split("\n").flatMap((line) => {
    const cik = /\s(\d+)\s+\d{8}\s+edgar\//.exec(line)?.[1];
    return cik && FORMS.has(line.slice(0, 17).trim()) ? [Number(cik)] : [];
  });
}

const dayIndex = (day: string) => get(`https://www.sec.gov/Archives/edgar/daily-index/${day.slice(0, 4)}/QTR${Math.ceil(Number(day.slice(5, 7)) / 3)}/form.${day.replaceAll("-", "")}.idx`);

/** Reads what is missing. Returns the filings per company, and the day up to which they are complete. */
export async function readFilings(ciks: readonly number[], dir: string, log: (line: string) => void): Promise<{ filings: Map<number, Filing[]>; through: string }> {
  const file = `${dir}/filings.ndjson`;
  const stateFile = `${dir}/filings-state.json`;
  fs.mkdirSync(dir, { recursive: true });
  const known = new Map<number, Filing[]>();
  for (const l of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : []) {
    // A stopped read can leave a line cut off: that company is read again.
    try {
      const { cik, filings } = JSON.parse(l) as Line;
      known.set(cik, filings);
    } catch {
      continue;
    }
  }
  const today = newYork(Date.now()).date;
  const state: State = fs.existsSync(stateFile) ? (JSON.parse(fs.readFileSync(stateFile, "utf8")) as State) : { through: null, from: null };
  const keep = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  if (!state.through && !state.from) {
    state.from = addDays(today, -1);
    keep();
  }

  const due = new Set(ciks.filter((c) => !known.has(c)));
  let through = state.through;
  if (through) {
    const listed = new Set(ciks);
    for (let day = addDays(through, 1); day < today; day = addDays(day, 1)) {
      if (isFilingDay(day)) {
        const index = await dayIndex(day);
        if (index === null) {
          log(`SEC has no index for ${day} yet`);
          break;
        }
        for (const cik of filersIn(index)) if (listed.has(cik)) due.add(cik);
      }
      through = day;
    }
  }
  log(`SEC: ${due.size} of ${ciks.length} companies to read`);
  const out = fs.openSync(file, "a");
  fs.writeSync(out, "\n");
  const queue = [...due];
  let done = 0;
  const failed: number[] = [];
  const worker = async () => {
    for (let cik = queue.shift(); cik !== undefined; cik = queue.shift()) {
      try {
        const filings = await readCompany(cik);
        known.set(cik, filings);
        fs.writeSync(out, `${JSON.stringify({ cik, filings })}\n`);
      } catch (err) {
        if (err instanceof Stop) {
          queue.length = 0;
          throw err;
        }
        failed.push(cik);
        log(`${cik}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (++done % 500 === 0) log(`SEC: ${done} read`);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    fs.closeSync(out);
  }
  if (failed.length) throw new Error(`${failed.length} companies could not be read; run it again`);
  state.through = through ?? state.from!;
  keep();
  return { filings: known, through: state.through };
}
