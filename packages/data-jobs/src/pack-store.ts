/**
 * Where the Workflows page's data lives between two days: a private Supabase Storage bucket. The disk of a run on
 * Railway is gone when it ends.
 *
 *   cache/list.json, cache/<sha256>.gz   what was read from SEC so far, for the next build
 *   packs/<built>/<file>.gz              a finished pack, and the one before it
 *
 * Nothing is changed in place: new files first, then the one line that names them. A run that is cut off leaves the
 * last pack and the last cache as they were.
 *
 * The page's server gets no key to the bucket. The job makes a link to each file and keeps the links in falcon.packs,
 * which only the read-only role of that server can see. A link opens one file and runs out.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Db } from "./db.ts";
import type { Built } from "./pack.ts";
import { supabaseStore, type RawStore } from "./raw.ts";

export const BUCKET = "workflow-packs";
/** The files of a pack. pack.json names the build. */
const FILES = ["pack.json", "prices.bin", "events.json", "judged.json", "insider.json", "upcoming.json", "buyback.json", "balance.json", "financials.bin", "numbers.json", "splits.json", "PACK.md"];
/** A page that did not ask for so long gets the next pack instead. */
const LINK_DAYS = 30;
const KEEP_PACKS = 2;

export type PackStore = RawStore & { /** A link that opens this file only, for so many seconds. */ link: (name: string, seconds: number) => Promise<string>; remove: (names: readonly string[]) => Promise<void> };

export function packStore(projectUrl: string, serviceKey: string, http: typeof fetch = fetch): PackStore {
  const base = `${projectUrl.replace(/\/+$/, "")}/storage/v1`;
  const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json" };
  const ask = async (method: string, at: string, body: unknown): Promise<unknown> => {
    const res = await http(`${base}${at}`, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Storage ${method}: HTTP ${res.status}`);
    return res.json();
  };
  return {
    ...supabaseStore(projectUrl, serviceKey, BUCKET, http),
    async link(name, seconds) {
      const { signedURL } = (await ask("POST", `/object/sign/${BUCKET}/${name}`, { expiresIn: seconds })) as { signedURL?: string };
      if (!signedURL) throw new Error("Storage gave no link");
      return base + signedURL;
    },
    async remove(names) {
      if (names.length) await ask("DELETE", `/object/${BUCKET}`, { prefixes: names });
    },
  };
}

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
type Listed = Record<string, { sha256: string; bytes: number }>;
const LIST = "cache/list.json";
const nameOf = (sha256: string) => `cache/${sha256}.gz`;
/** Read whole from the table every day, and files of a read that was cut off. */
const skipped = (name: string) => name === "prices.f64" || /\.(?:part|new)$|(?:^|\/)raw\.zip$/.test(name);

function* filesIn(dir: string, under = ""): Generator<string> {
  for (const e of fs.readdirSync(path.join(dir, under), { withFileTypes: true })) {
    const name = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory()) yield* filesIn(dir, name);
    else if (!skipped(name)) yield name;
  }
}

const readList = async (store: PackStore): Promise<Listed | null> => {
  const b = await store.get(LIST);
  return b ? (JSON.parse(b.toString("utf8")) as Listed) : null;
};

/** Puts the kept files into `dir`, or only those that `want` takes. False when none were ever kept: a first build takes hours of SEC's time and is made by hand. */
export async function fetchCache(store: PackStore, dir: string, want: (name: string) => boolean = () => true): Promise<boolean> {
  const list = await readList(store);
  if (!list) return false;
  for (const [name, { sha256 }] of Object.entries(list)) {
    if (!want(name)) continue;
    const packed = await store.get(nameOf(sha256));
    const body = packed && zlib.gunzipSync(packed);
    if (!body || sha(body) !== sha256) throw new Error(`the kept file ${name} is not whole`);
    const file = path.join(dir, name);
    if (!path.resolve(file).startsWith(path.resolve(dir) + path.sep)) throw new Error("a kept file has a name outside its folder");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  return true;
}

/** Keeps what changed in `dir`. The list is written after all files, and what it no longer names goes last. With `only` these files are added and all others stay as they are. */
export async function keepCache(store: PackStore, dir: string, only?: (name: string) => boolean): Promise<{ files: number; bytes: number }> {
  const before = (await readList(store)) ?? {};
  const had = new Set(Object.values(before).map((f) => f.sha256));
  const list: Listed = only ? { ...before } : {};
  const sent = { files: 0, bytes: 0 };
  for (const name of filesIn(dir)) {
    if (only && !only(name)) continue;
    const body = fs.readFileSync(path.join(dir, name));
    const sha256 = sha(body);
    list[name] = { sha256, bytes: body.length };
    if (had.has(sha256)) continue;
    const packed = zlib.gzipSync(body);
    await store.put(nameOf(sha256), packed);
    had.add(sha256);
    sent.files++;
    sent.bytes += packed.length;
  }
  await store.put(LIST, Buffer.from(JSON.stringify(list)));
  const now = new Set(Object.values(list).map((f) => f.sha256));
  await store.remove([...new Set(Object.values(before).map((f) => f.sha256))].filter((x) => !now.has(x)).map(nameOf));
  return sent;
}

/** One file of a pack as the page's server needs it. `sha256` and `bytes` are of the file itself, not of the packed one. */
export type PackFile = { name: string; url: string; sha256: string; bytes: number };

/** The newest pack's own files, checked against their sums, for a job that only reads them. */
export async function fetchPack(store: PackStore, pack: { folder: string; files: readonly PackFile[] }, names: readonly string[], dir: string): Promise<void> {
  for (const name of names) {
    const [listed, packed] = [pack.files.find((f) => f.name === name), await store.get(`${pack.folder}/${name}.gz`)];
    const body = packed && zlib.gunzipSync(packed);
    if (!listed || !body || sha(body) !== listed.sha256) throw new Error(`the pack's file ${name} is not whole`);
    fs.writeFileSync(path.join(dir, name), body);
  }
}

/** Puts the pack in `dir` into the bucket and names it in falcon.packs. Only then do pages see it. */
export async function publishPack(db: Db, store: PackStore, dir: string, b: Built): Promise<{ bytes: number }> {
  const folder = `packs/${b.built.replace(/[:.]/g, "-")}`;
  const files: PackFile[] = [];
  let bytes = 0;
  for (const name of FILES) {
    if (!fs.existsSync(path.join(dir, name))) continue;
    const body = fs.readFileSync(path.join(dir, name));
    const packed = zlib.gzipSync(body);
    const at = `${folder}/${name}.gz`;
    await store.put(at, packed);
    files.push({ name, url: await store.link(at, LINK_DAYS * 86_400), sha256: sha(body), bytes: body.length });
    bytes += packed.length;
  }
  await db.query(`insert into falcon.packs (built, last_day, through, folder, files) values ($1, $2, $3, $4, $5)`, [b.built, b.last, JSON.stringify(b.through), folder, JSON.stringify(files)]);
  // A page may be reading the one before.
  const old = await db.query(`delete from falcon.packs where built not in (select built from falcon.packs order by built desc limit ${KEEP_PACKS}) returning folder, files`);
  for (const o of old) await store.remove((o.files as PackFile[]).map((f) => `${o.folder}/${f.name}.gz`));
  return { bytes };
}
