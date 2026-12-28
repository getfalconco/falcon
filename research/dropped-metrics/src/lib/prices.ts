/**
 * Free daily prices. Yahoo's chart API for companies that still trade;
 * SEC fails-to-deliver files (closing price of the day before each settlement
 * date, by CUSIP, delisted companies included) for the rest, and as a check.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { BROWSER_USER_AGENT } from "../../../../packages/collectors/src/shared/http.ts";
import { PoliteFetcher } from "../../../../packages/collectors/src/shared/polite-fetch.ts";
import { parseChart } from "../../../../packages/collectors/src/shared/yahoo-history.ts";
import { CACHE, readGz, secFetch, writeGz } from "./net.ts";
import type { Px, ShareCount, Split } from "./returns.ts";

const yahoo = new PoliteFetcher({ concurrency: 2, minGapMs: 250, timeoutMs: 20_000, retries: 3 });
const START = Math.floor(Date.parse("2018-06-01T00:00:00Z") / 1000);
const file = (t: string) => join(CACHE, "yahoo", `${t.replace(/[^A-Z0-9.\-]/gi, "_")}.json.gz`);

/** Downloads one chart; an unknown ticker is stored as an empty answer. */
export async function fetchYahoo(ticker: string): Promise<void> {
  if (existsSync(file(ticker))) return;
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${START}&period2=${Math.floor(Date.now() / 1000)}&interval=1d&events=div%2Csplits&includeAdjustedClose=true`;
  const res = await yahoo.fetch(url, { headers: { "User-Agent": BROWSER_USER_AGENT, Accept: "application/json" } });
  const body = await res.text();
  if (res.ok) writeGz(file(ticker), body);
  else if (res.status === 404 || /No data found|delisted/i.test(body)) writeGz(file(ticker), "{}");
  else throw new Error(`Yahoo ${ticker}: HTTP ${res.status}`);
}
export type Series = { px: Px[]; splits: Split[]; currency: string; name: string };
export function readYahoo(ticker: string): Series | null {
  if (!existsSync(file(ticker))) return null;
  const j = JSON.parse(readGz(file(ticker)));
  const r = j?.chart?.result?.[0];
  if (!r) return null;
  const bars = parseChart(j, undefined, { raw: true });
  if (!bars.length) return null;
  const off = r.meta?.gmtoffset ?? -18000;
  const splits = Object.values((r.events?.splits ?? {}) as Record<string, { date: number; numerator: number; denominator: number }>).map((s) => ({ date: new Date((s.date + off) * 1000).toISOString().slice(0, 10), ratio: s.numerator / s.denominator })).filter((s) => s.ratio > 0 && Number.isFinite(s.ratio));
  return { px: bars.map((b) => ({ date: b.date, raw: b.rawClose!, adj: b.close })), splits, currency: r.meta?.currency ?? "", name: r.meta?.longName ?? r.meta?.shortName ?? "" };
}

/** The only file of a zip archive, as text. */
export function unzipOne(b: Buffer): string {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  const cd = b.readUInt32LE(e + 16);
  const size = b.readUInt32LE(cd + 20), method = b.readUInt16LE(cd + 10), at = b.readUInt32LE(cd + 42);
  const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
  const raw = b.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(raw) : raw).toString("latin1");
}
/** Downloads the fails-to-deliver files from `from` (YYYYMM) on. Returns their local paths in order. */
export async function fetchFails(from: string): Promise<string[]> {
  const page = (await secFetch("https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data")) as string;
  const links = new Map<string, string>();
  for (const m of page.matchAll(/href="([^"]*cnsfails(\d{6})([ab])[^"]*\.zip)"/g)) if (m[2]! >= from) links.set(`${m[2]}${m[3]}`, new URL(m[1]!, "https://www.sec.gov").href);
  const out: string[] = [];
  for (const [k, url] of [...links].sort()) {
    const path = join(CACHE, "fails", `${k}.txt.gz`);
    if (!existsSync(path)) writeGz(path, unzipOne((await secFetch(url, undefined, true)) as Buffer));
    out.push(path);
  }
  return out;
}
export type Fail = { settle: string; cusip: string; symbol: string; name: string; price: number };
export function* readFails(path: string): Generator<Fail> {
  for (const l of readGz(path).split("\n")) {
    const c = l.split("|");
    if (c.length < 6 || !/^\d{8}$/.test(c[0]!)) continue;
    const price = Number(c[c.length - 1]!.trim());
    if (!(price > 0)) continue;
    yield { settle: `${c[0]!.slice(0, 4)}-${c[0]!.slice(4, 6)}-${c[0]!.slice(6)}`, cusip: c[1]!, symbol: c[2]!, name: c.slice(4, -1).join("|"), price };
  }
}
type Concept = { units?: Record<string, { end: string; start?: string; val: number; filed: string; form: string }[]> };
/** Share counts from one SEC concept answer. */
export function shareCounts(json: string): ShareCount[] {
  if (!json) return [];
  const u = (JSON.parse(json) as Concept).units?.shares ?? [];
  return u.filter((x) => x.val > 0).map((x) => ({ end: x.end, filed: x.filed, val: x.val }));
}
