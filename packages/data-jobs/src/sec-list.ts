/**
 * Which filings a company made and when SEC accepted them, from SEC's list per company. No document is opened, so
 * nothing is known but the form, the item numbers of an 8-K and the time.
 *
 * The answers are kept in one file, a line per company. A stopped read goes on where it was. Once every company was
 * read, SEC's daily index says which ones filed since, and only those are read again.
 */

import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { addDays, isFilingDay, nyInstant } from "./calendar.ts";

export type Filing = { accession: string; /** ISO, UTC: when SEC accepted it. */ at: string; form: string; items: string[] };
type Line = { cik: number; filings: Filing[] };
/** `through`: every filing up to this day is here. `from`: the day before the first full read began, until it is done. */
type State = { through: string | null; from: string | null };

const SINCE = "2024-06-28";
/** Kept in the file, also where nothing uses them yet. Not 424B2: a bank files thousands for its notes. */
const FORMS = new Set(["8-K", "8-K/A", "NT 10-K", "NT 10-Q", "NT 20-F", "424B1", "424B3", "424B4", "424B5", "S-1", "S-3", "S-3ASR", "F-1", "F-3", "25", "25-NSE"]);
/** Five requests a second at most, for all of them together. SEC allows ten to everybody at this address. SEC_SPACING_MS makes it slower when others share the address. */
const SPACING_MS = Math.max(205, Number(process.env.SEC_SPACING_MS) || 0);
const TRIES = 5;
/** SEC asks for a contact. Read at each request: an env file is loaded after this module. */
const agent = () => process.env.SEC_EDGAR_USER_AGENT?.trim() || "Falcon hello@getfalcon.co";

export class Stop extends Error {}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let nextAt = 0;

/** Null when SEC does not have it. `most`: stop after about so many bytes, a filing's pictures come last. 403 and 429 are SEC's answers to too many requests: they end the whole read. */
export async function getBytes(url: string, most = Infinity): Promise<Buffer | null> {
  for (let tries = 1; ; tries++) {
    const at = Math.max(Date.now(), nextAt);
    nextAt = at + SPACING_MS;
    await wait(at - Date.now());
    let why: string;
    try {
      const res = await fetch(url, { headers: { "User-Agent": agent(), "Accept-Encoding": "gzip, deflate" }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) {
        const parts: Uint8Array[] = [];
        let size = 0;
        for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
          parts.push(part);
          if ((size += part.length) >= most) break;
        }
        return Buffer.concat(parts);
      }
      // The archive also answers 403 for a file that is not there.
      if (res.status === 404 || (res.status === 403 && url.includes("/daily-index/"))) return null;
      if (res.status === 403 || res.status === 429) throw new Stop(`SEC refuses requests from here for now (${res.status})`);
      why = `HTTP ${res.status}`;
    } catch (err) {
      if (err instanceof Stop) throw err;
      why = err instanceof Error ? err.message : String(err);
    }
    if (tries === TRIES) throw new Error(`${why} for ${url}`);
    await wait(2 ** tries * 1000);
  }
}

/** A large file straight to disk, as one request. False when SEC does not have it. */
export async function download(url: string, file: string): Promise<boolean> {
  const at = Math.max(Date.now(), nextAt);
  nextAt = at + SPACING_MS;
  await wait(at - Date.now());
  const res = await fetch(url, { headers: { "User-Agent": agent() } });
  if (res.status === 404) return false;
  if (res.status === 403 || res.status === 429) throw new Stop(`SEC refuses requests from here for now (${res.status})`);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), fs.createWriteStream(`${file}.part`));
  const size = Number(res.headers.get("content-length"));
  if (size && !res.headers.get("content-encoding") && fs.statSync(`${file}.part`).size !== size) throw new Error(`${url} came incomplete`);
  fs.renameSync(`${file}.part`, file);
  return true;
}

export const get = async (url: string, most = Infinity): Promise<string | null> => (await getBytes(url, most))?.toString("utf8") ?? null;

type Columns = { accessionNumber: string[]; acceptanceDateTime: string[]; form: string[]; items: string[] };

/** Pure. */
export function filingsIn(c: Columns): Filing[] {
  return c.form.flatMap((form, i) => {
    const at = c.acceptanceDateTime[i]!;
    return FORMS.has(form) && at >= SINCE ? [{ accession: c.accessionNumber[i]!, at, form, items: (c.items[i] ?? "").split(",").filter(Boolean) }] : [];
  });
}

async function readCompany(cik: number, since = SINCE, pick: (c: Columns) => Filing[] = filingsIn): Promise<Filing[]> {
  const text = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
  if (text === null) return [];
  const { filings } = JSON.parse(text) as { filings: { recent: Columns; files?: Array<{ name: string; filingTo: string }> } };
  const out = pick(filings.recent);
  // The newest thousand filings are in the first answer, older ones in more files.
  for (const f of filings.files ?? []) {
    if (f.filingTo < since) continue;
    const more = await get(`https://data.sec.gov/submissions/${f.name}`);
    if (more === null) throw new Error(`${f.name} is not there`);
    out.push(...pick(JSON.parse(more) as Columns));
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

/** Three kinds read the same lists: each is asked for once in a run. */
const indexes = new Map<string, Promise<string | null>>();
export function dayIndex(day: string): Promise<string | null> {
  if (!indexes.has(day)) {
    const text = get(`https://www.sec.gov/Archives/edgar/daily-index/${day.slice(0, 4)}/QTR${Math.ceil(Number(day.slice(5, 7)) / 3)}/form.${day.replaceAll("-", "")}.idx`);
    text.then((t) => t === null && indexes.delete(day), () => indexes.delete(day));
    indexes.set(day, text);
  }
  return indexes.get(day)!;
}
export const forgetIndexes = () => indexes.clear();

/**
 * The moment up to which everything is known once the lists of all days up to `through` were read, in seconds: SEC
 * gives what comes in after 17:30 the next filing day's date, so it is only in that day's list. Pure.
 */
export function knownUntil(through: string): number {
  let day = through;
  while (!isFilingDay(day)) day = addDays(day, -1);
  return nyInstant(day, 17 * 60 + 30) / 1000;
}

export const why = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Reads what is missing. Returns the filings per company, and the day up to which they are complete: when SEC does
 * not deliver, that is an earlier day, and `problem` says why. A company that was never read is not in the answer.
 */
export async function readFilings(ciks: readonly number[], dir: string, today: string, log: (line: string) => void): Promise<{ filings: Map<number, Filing[]>; through: string; problem: string | null }> {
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
  const state: State = fs.existsSync(stateFile) ? (JSON.parse(fs.readFileSync(stateFile, "utf8")) as State) : { through: null, from: null };
  const keep = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  if (!state.through && !state.from) {
    state.from = addDays(today, -1);
    keep();
  }

  const due = new Set(ciks.filter((c) => !known.has(c)));
  let through = state.through;
  let problem: string | null = null;
  if (through) {
    const listed = new Set(ciks);
    for (let day = addDays(through, 1); day < today; day = addDays(day, 1)) {
      if (isFilingDay(day)) {
        const index = await dayIndex(day).catch((err) => ((problem = why(err)), null));
        if (index === null) {
          problem ??= `SEC has no list for ${day} yet`;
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
        failed.push(cik);
        if (err instanceof Stop) {
          queue.length = 0;
          problem = why(err);
        } else log(`${cik}: ${why(err)}`);
      }
      if (++done % 500 === 0) log(`SEC: ${done} read`);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    fs.closeSync(out);
  }
  if (failed.length) problem ??= `${failed.length} companies could not be read`;
  else {
    state.through = through ?? state.from!;
    keep();
  }
  // Without one whole read nothing is complete.
  if (!state.through) throw new Error(`${problem}; run it again`);
  return { filings: known, through: state.through, problem };
}

/* ------------------------------------------------------------------ earlier releases */

const OLD_SINCE = "2022-06-01";
export type Release = { accession: string; /** ISO, UTC. */ at: string };
const isRelease = (form: string, items: readonly string[]) => form === "8-K" && items.includes("2.02");

/** The earnings releases (8-K, item 2.02) of two years before the other filings begin. They do not change, so each company is read once. */
export async function readOldReleases(ciks: readonly number[], dir: string, log: (line: string) => void): Promise<Map<number, Release[]>> {
  const file = `${dir}/old-releases.ndjson`;
  const known = new Map<number, Release[]>();
  for (const l of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : []) {
    try {
      const { cik, releases } = JSON.parse(l) as { cik: number; releases: Release[] };
      known.set(cik, releases);
    } catch {
      continue;
    }
  }
  const queue = ciks.filter((c) => !known.has(c));
  log(`Earlier releases: ${queue.length} of ${ciks.length} companies to read`);
  const pick = (c: Columns): Filing[] =>
    c.form.flatMap((form, i) => {
      const [at, items] = [c.acceptanceDateTime[i]!, (c.items[i] ?? "").split(",")];
      return at >= OLD_SINCE && at < SINCE && isRelease(form, items) ? [{ accession: c.accessionNumber[i]!, at, form, items }] : [];
    });
  const worker = async () => {
    for (let cik = queue.shift(); cik !== undefined; cik = queue.shift()) {
      const releases = (await readCompany(cik, OLD_SINCE, pick)).map(({ accession, at }) => ({ accession, at }));
      known.set(cik, releases);
      fs.appendFileSync(file, `\n${JSON.stringify({ cik, releases })}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return known;
}

/** All releases of a company known here, oldest first. Pure. */
export const releasesOf = (old: readonly Release[] | undefined, filings: readonly Filing[] | undefined): Release[] => [...(old ?? []), ...(filings ?? []).filter((f) => isRelease(f.form, f.items)).map(({ accession, at }) => ({ accession, at }))].sort((a, b) => a.at.localeCompare(b.at));
