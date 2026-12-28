/**
 * SEC access for this study: one shared limiter (never more than 5 request
 * starts a second, over every sec.gov host), the project's declared identity,
 * and a gzip cache of every raw answer under cache/. Run one script at a time.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { secUserAgent } from "../../../../packages/collectors/src/shared/http.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const CACHE = join(ROOT, "cache");
export const OUT = join(ROOT, "out");

const GAP_MS = 205;
let nextAt = 0;
export let calls = 0;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function slot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextAt);
  nextAt = at + GAP_MS;
  if (at > now) await sleep(at - now);
  calls++;
}

export function writeAtomic(path: string, data: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (e) {
      if (i > 20) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

export const readGz = (path: string): string => gunzipSync(readFileSync(path)).toString("utf8");
export const writeGz = (path: string, text: string): void => writeAtomic(path, gzipSync(Buffer.from(text, "utf8"), { level: 6 }));

export class HttpStatus extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} ${url}`);
    this.status = status;
  }
}

/** GET through the limiter. `stop` is asked after each chunk with the text so far; true ends the download early. */
export async function secFetch(url: string, stop?: (text: string) => boolean, binary = false): Promise<string | Buffer> {
  let last: unknown;
  for (let attempt = 0; attempt < 9; attempt++) {
    if (attempt) await sleep(Math.min(60_000, 2000 * 2 ** (attempt - 1)));
    await slot();
    try {
      const ctl = new AbortController();
      let timer = setTimeout(() => ctl.abort(), 60_000);
      const res = await fetch(url, { headers: { "User-Agent": secUserAgent(), Accept: "*/*" }, signal: ctl.signal });
      if (!res.ok) {
        clearTimeout(timer);
        const body = await res.text().catch(() => "");
        if (res.status === 404 || (res.status === 403 && /<Code>(AccessDenied|NoSuchKey)/.test(body))) throw new HttpStatus(404, url);
        if (res.status === 403 || res.status === 429) {
          console.error(`rate limited (${res.status}); waiting 11 minutes`);
          nextAt = Date.now() + 660_000;
        }
        last = new HttpStatus(res.status, url);
        continue;
      }
      if (binary) {
        const b = Buffer.from(await res.arrayBuffer());
        clearTimeout(timer);
        return b;
      }
      const dec = new TextDecoder("utf-8");
      let text = "";
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(timer);
        timer = setTimeout(() => ctl.abort(), 60_000);
        text += dec.decode(value, { stream: true });
        if (stop?.(text)) {
          reader.cancel().catch(() => undefined);
          clearTimeout(timer);
          return text;
        }
      }
      clearTimeout(timer);
      return text + dec.decode();
    } catch (e) {
      if (e instanceof HttpStatus && e.status === 404) throw e;
      last = e;
    }
  }
  throw last;
}

/** Cached JSON or text; a 404 is cached as the empty string. */
export async function cachedText(rel: string, url: string): Promise<string> {
  const path = join(CACHE, rel);
  if (existsSync(path)) return readGz(path);
  let text = "";
  try {
    text = (await secFetch(url)) as string;
  } catch (e) {
    if (!(e instanceof HttpStatus && e.status === 404)) throw e;
  }
  writeGz(path, text);
  return text;
}

/** Runs `fn` over `items`, `n` at a time. */
export async function pool<T>(items: readonly T[], n: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        await fn(items[k]!, k);
      }
    }),
  );
}

/** mulberry32: a small seeded generator, so every draw can be repeated. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(xs: readonly T[], seed: number): T[] {
  const out = [...xs];
  const r = rng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
export const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: Record<string, unknown>[]): string => {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
};
