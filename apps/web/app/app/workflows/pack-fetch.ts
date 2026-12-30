/**
 * Brings the page's data up to date by itself. After every trading day a job builds it anew and names it in
 * falcon.packs, with a link to each file (packages/data-jobs, pack-store.ts). This looks there at most every ten
 * minutes, when somebody asks for the page. A newer one is fetched beside the old one, checked, and put in place with
 * one rename: a reader has one of the two and never a mix. Whatever goes wrong, the old one stays.
 *
 * Who asks waits for that, a few seconds once a day. Answering with the old one meanwhile left a day-old page open that
 * nothing told of the new data, and Netlify stops a function as soon as it has answered, in the middle of a fetch.
 *
 * Only for the server. It uses the read-only database role; the links open the files to whoever has them, so neither
 * they nor the database's address may be in a message.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { kindOf } from "@/lib/alerts";
import { tell } from "@/lib/report";

type Row = { built: string; files: { name: string; url: string; sha256: string; bytes: number }[] };
type Options = {
  /** The folder with the pack that came with the code or was built here. Fetched ones go inside it. */
  root: string;
  /** The newest row of falcon.packs, or none. */
  newest: () => Promise<Row | undefined>;
  /** Reads a folder as the page would, and throws when it cannot. */
  check: (folder: string) => Promise<unknown>;
  http?: typeof fetch;
  now?: () => number;
  /** So long somebody waits for a newer pack before they get the old one. */
  patience?: number;
};

const EVERY_MS = 10 * 60_000;
const FETCH_MS = 5 * 60_000;
const MOST_BYTES = 400_000_000;
/** The one in use and the one before it, which a request may still be reading. */
const KEEP = 2;
const unpack = promisify(gunzip);
/** "2026-12-29T06:12:00.000Z" as a folder's name: the later one is also later in the alphabet. */
const nameOf = (built: string) => `pack-${built.replace(/[:.]/g, "-")}`;
const isPack = (name: string) => /^pack-\d{4}-\d\d-\d\dT[\d-]+Z$/.test(name);
/** Said in the server's log. Only the kind of trouble: other errors can carry an address. */
class Trouble extends Error {}
const say = (e: unknown) => {
  console.error("Workflows keeps its data, a newer set could not be used:", e instanceof Trouble ? e.message : e instanceof Error ? e.name : "unknown");
  return tell({ where: "Workflows, a newer set of its data could not be used", kind: kindOf(e) });
};

export function packKeeper({ root, newest, check, http = fetch, now = Date.now, patience = 20_000 }: Options) {
  let lookedAt = -Infinity;
  let looking: Promise<void> | undefined;
  /** Built with a mistake: fetching it again would not help. */
  const refused = new Set<string>();
  let own: { stamp: number; name: string } | undefined;

  /** The pack that lies in the root itself, by the name it would have. "" when there is none. */
  async function ownName(): Promise<string> {
    const file = path.join(root, "pack.json");
    const stamp = await stat(file).then((s) => s.mtimeMs, () => null);
    if (stamp === null) return "";
    if (own?.stamp !== stamp) own = { stamp, name: await readFile(file, "utf8").then((t) => nameOf(String((JSON.parse(t) as { built: string }).built)), () => "") };
    return own.name;
  }
  /** Oldest first. */
  const fetched = async () => (await readdir(root).catch(() => [] as string[])).filter(isPack).sort();

  /** The newest one there is, by name and folder. */
  async function current(): Promise<{ name: string; folder: string }> {
    const [mine, last] = [await ownName(), (await fetched()).at(-1)];
    return last !== undefined && last > mine ? { name: last, folder: path.join(root, last) } : { name: mine, folder: root };
  }

  async function bring(row: Row): Promise<void> {
    const name = nameOf(row.built);
    if (!isPack(name)) throw new Trouble("its name is not a time");
    if (row.files.some((f) => !/^[A-Za-z]+\.(?:json|bin|md)$/.test(f.name) || !f.url.startsWith("https://"))) throw new Trouble("a file or a link is not as expected");
    if (row.files.reduce((n, f) => n + f.bytes, 0) > MOST_BYTES) throw new Trouble("it is too large");
    await mkdir(root, { recursive: true });
    for (const old of await readdir(root)) {
      const left = /^new-.*\.part$/.test(old) && (await stat(path.join(root, old)).catch(() => null));
      if (left && now() - left.mtimeMs > 3_600_000) await rm(path.join(root, old), { recursive: true, force: true });
    }
    const part = path.join(root, `new-${name}-${process.pid}.part`);
    try {
      await mkdir(part, { recursive: true });
      const fetchOne = async (f: Row["files"][number]) => {
        const res = await http(f.url, { cache: "no-store", signal: AbortSignal.timeout(FETCH_MS) }).catch(() => null);
        if (!res?.ok) throw new Trouble(`${f.name} did not come (${res?.status ?? "no answer"})`);
        const body = await unpack(Buffer.from(await res.arrayBuffer()), { maxOutputLength: Math.max(1, f.bytes) }).catch(() => null);
        if (!body || body.length !== f.bytes || createHash("sha256").update(body).digest("hex") !== f.sha256) throw new Trouble(`${f.name} did not come whole`);
        await writeFile(path.join(part, f.name), body);
      };
      // All of them end before the folder is used or removed, also when one fails.
      const failed = (await Promise.allSettled(row.files.map(fetchOne))).find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
      await check(part).catch((e) => {
        refused.add(name);
        throw new Trouble(`it is not as described: ${e instanceof Error ? e.message : "unknown"}`);
      });
      // Another process may have been faster: then its folder is there, and is the same.
      await rename(part, path.join(root, name)).catch(async (e) => {
        if (!(await fetched()).includes(name)) throw e;
      });
    } finally {
      await rm(part, { recursive: true, force: true }).catch(() => undefined);
    }
    for (const old of (await fetched()).slice(0, -KEEP)) await rm(path.join(root, old), { recursive: true, force: true }).catch(() => undefined);
  }

  async function look(): Promise<void> {
    const row = await newest();
    if (!row) return;
    const name = nameOf(row.built);
    if (name > (await current()).name && !refused.has(name)) await bring(row);
  }

  /** The folder to read now. It never throws. Without anything to read it waits for the fetch however long that takes. */
  return async function packFolder(): Promise<string> {
    if (!looking && now() - lookedAt >= EVERY_MS) {
      lookedAt = now();
      looking = look().catch(say).finally(() => (looking = undefined));
    }
    if (looking) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const enough = (await current()).name && new Promise((resolve) => (timer = setTimeout(resolve, patience)));
      await (enough ? Promise.race([looking, enough]) : looking);
      clearTimeout(timer);
    }
    return (await current()).folder;
  };
}

/** One for the whole process: the page and its route are built apart, and changed code is read anew. */
const shared = globalThis as { falconPacks?: ReturnType<typeof packKeeper> };

/** The folder of the newest data. `check` reads a folder as the page would, and throws when it cannot. */
export async function packFolder(folder: string, check: (folder: string) => Promise<unknown>): Promise<string> {
  // A folder that somebody chose stays as it is. Without the database there is nowhere to look.
  if (process.env.FALCON_WORKFLOW_DATA || !process.env.FALCON_READER_DATABASE_URL) return folder;
  if (!shared.falconPacks) {
    // A deployed site cannot write beside its code.
    const writable = await mkdir(folder, { recursive: true }).then(() => true, () => false);
    shared.falconPacks ??= packKeeper({
      root: writable ? folder : path.join(os.tmpdir(), "falcon-workflows"),
      check,
      newest: async () => {
        const { read } = await import("@/lib/falcon/db");
        return (await read<Row>(`select to_char(built at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as built, files from falcon.packs order by packs.built desc limit 1`))[0];
      },
    });
  }
  return shared.falconPacks();
}
