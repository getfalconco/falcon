/**
 * The local file store: one JSON-lines file per collection under a folder
 * (default <repo>/.falcon-fund, gitignored), appended on every write; a
 * reader keeps the last line per id. Used when the fund's tables are not
 * migrated yet, and by tests. Node only (fs); the website reads it too in
 * local development (apps/web/lib/fund/server.ts).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COLLECTIONS, TIME_FIELD, type Collection } from "./sql.ts";
import { EMPTY_STATE, type FundState } from "./types.ts";
import type { FundStore, ListQuery, RecordOf } from "./store-types.ts";

/** The local store's folder: FALCON_FUND_DIR, else <repo>/.falcon-fund (from this file, packages/engine/src/fund). */
export function defaultFundDir(): string {
  const fromEnv = process.env.FALCON_FUND_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", ".falcon-fund");
}

function fileOf(dir: string, c: Collection | "state"): string {
  return path.join(dir, c === "state" ? "state.json" : `${c}.jsonl`);
}

type Rec = { id: string; day?: string } & Record<string, unknown>;

/** Every record of a collection (last version per id), oldest first. */
export function readCollection<T extends Rec>(dir: string, c: Collection): T[] {
  let body: string;
  try {
    body = fs.readFileSync(fileOf(dir, c), "utf8");
  } catch {
    return [];
  }
  const byId = new Map<string, T>();
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as T;
      if (r && typeof r.id === "string") {
        byId.delete(r.id);
        byId.set(r.id, r);
      }
    } catch {
      // a torn last line from an interrupted write: skipped
    }
  }
  const tf = TIME_FIELD[c];
  return [...byId.values()].sort((a, b) => String(a[tf] ?? "").localeCompare(String(b[tf] ?? "")));
}

export function filterList<T extends Rec>(rows: T[], q: ListQuery = {}): T[] {
  let out = rows;
  if (q.from) out = out.filter((r) => !r.day || r.day >= q.from!);
  if (q.to) out = out.filter((r) => !r.day || r.day <= q.to!);
  if (q.limit !== undefined && out.length > q.limit) out = out.slice(out.length - q.limit);
  return out;
}

export function readState(dir: string): FundState {
  try {
    return { ...EMPTY_STATE, ...(JSON.parse(fs.readFileSync(fileOf(dir, "state"), "utf8")) as Partial<FundState>) };
  } catch {
    return { ...EMPTY_STATE };
  }
}

/** Whether a folder holds any fund data. */
export function hasFileData(dir: string): boolean {
  return COLLECTIONS.some((c) => fs.existsSync(fileOf(dir, c))) || fs.existsSync(fileOf(dir, "state"));
}

export function fileStore(dir: string = defaultFundDir()): FundStore {
  fs.mkdirSync(dir, { recursive: true });
  return {
    kind: "file",
    where: dir,
    async put<C extends Collection>(c: C, rec: RecordOf<C>) {
      fs.appendFileSync(fileOf(dir, c), `${JSON.stringify(rec)}\n`);
    },
    async list<C extends Collection>(c: C, q?: ListQuery) {
      return filterList(readCollection(dir, c) as unknown as Rec[], q) as unknown as RecordOf<C>[];
    },
    async state() {
      return readState(dir);
    },
    async setState(patch) {
      const next = { ...readState(dir), ...patch };
      fs.writeFileSync(fileOf(dir, "state"), JSON.stringify(next, null, 2));
      return next;
    },
    async close() {},
  };
}
