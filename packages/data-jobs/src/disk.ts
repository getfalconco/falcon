/**
 * Room on the database's disk. SQL cannot ask how big the disk is, so the size is given by hand (Supabase dashboard,
 * Settings, Database, Disk size). Supabase makes a project read-only at 95%, and the old site lives in the same one.
 *
 * Every change is first written to the write-ahead log (WAL). Postgres removes old parts of it at a checkpoint, about
 * every five minutes, so a large copy takes room twice for a while.
 */

import type { Query } from "./db.ts";

const MB = 1024 * 1024;
/** Files SQL does not count: the system's own, logs, sorts. On 26 December 2026 it was at most about 180 MB. */
const UNSEEN = 256 * MB;
/** A plan may fill this much of the disk; a copy that is running stops here. Read-only comes at 0.95. */
export const PLAN_SHARE = 0.8;
export const STOP_SHARE = 0.85;

export type Disk = { data: number; wal: number; maxWal: number };

export async function readDisk(q: Query): Promise<Disk> {
  const r = (await q(
    `select (select sum(pg_database_size(oid)) from pg_database where has_database_privilege(oid, 'connect'))::float8 as data,
       (select coalesce(sum(size), 0) from pg_ls_waldir())::float8 as wal,
       (select sum(setting::float8) from pg_settings where name in ('max_wal_size', 'wal_keep_size')) as max_wal_mb`,
  ))[0]!;
  return { data: r.data, wal: r.wal, maxWal: r.max_wal_mb * MB };
}

export const used = (d: Disk) => d.data + d.wal + UNSEEN;

/**
 * The most the disk holds while `data` bytes are added and `wal` bytes of log are written. Postgres starts to clear the
 * log at its limit but may pass it, so a fifth is added. Pure.
 */
export function peak(d: Disk, data: number, wal: number): number {
  return d.data + data + Math.max(d.wal, Math.min(d.wal + wal, 1.2 * d.maxWal)) + UNSEEN;
}

export const inMb = (bytes: number) => `${Math.round(bytes / MB).toLocaleString("en-US")} MB`;

/** The disk size as typed, in bytes. A size smaller than what is on it is a typing slip. Pure. */
export function diskSize(gb: string | undefined, d: Disk): number {
  const size = Number(gb) * 1024 * MB;
  if (!gb || !Number.isFinite(size) || size <= 0) throw new Error("--disk-gb is needed: the disk size in the Supabase dashboard (Settings, Database), not the plan's limit");
  if (size < d.data + d.wal) throw new Error(`--disk-gb ${gb} is less than what is on the disk now (${inMb(d.data + d.wal)})`);
  return size;
}

/** Waits until `bytes` more fit under the stopping line, for the log to be cleared. False when they still do not. */
export async function waitForRoom(q: Query, size: number, bytes: number, sleep: (ms: number) => Promise<void>, log: (line: string) => void, tries = 40): Promise<boolean> {
  for (let i = 0; ; i++) {
    const d = await readDisk(q);
    if (used(d) + bytes <= STOP_SHARE * size) return true;
    // Not even an empty log would make room.
    if (d.data + UNSEEN + bytes > STOP_SHARE * size || i >= tries) return false;
    if (i === 0) {
      log(`waiting for Postgres to clear its log (${inMb(d.wal)} now)`);
      // Not every role may ask for a checkpoint; then the one every five minutes does it.
      await q("checkpoint").catch(() => undefined);
    }
    await sleep(15_000);
  }
}
