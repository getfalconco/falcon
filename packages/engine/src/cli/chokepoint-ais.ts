/**
 * Falcon's chokepoint AIS count and nowcast (packages/engine/src/chokepoint-ais/run.ts).
 *
 *   pnpm --filter @falcon/engine run chokepoint-ais                 live run, file store (local)
 *   pnpm --filter @falcon/engine run chokepoint-ais -- --store db    live run into Supabase (the workflow)
 *     --gates chokepoint3,chokepoint9    only these gates
 *     --backfill-days 7                  backfill instead of a live run (undercounts older days)
 *     --state <file>                     the ships seen last run (default .cache/chokepoint-ais/state.json)
 *     --no-daily                         skip rebuilding the daily rows
 *
 * The file store (.cache/chokepoint-ais/store.json) is what GET /api/chokepoints
 * reads in development when the Supabase tables are missing.
 */

import { env } from "../env.ts";
import { GATES } from "../chokepoint-ais/gates.ts";
import { backfill, liveRun, loadState, rebuildDaily, saveState } from "../chokepoint-ais/run.ts";
import { FileStore, PgStore, STATE_FILE, type Store } from "../chokepoint-ais/store.ts";

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const storeKind = arg("store") ?? "file";
  let store: Store;
  if (storeKind === "db") {
    const url = env("DATABASE_URL");
    if (!url) throw new Error("--store db needs DATABASE_URL");
    store = new PgStore(url);
  } else store = new FileStore();

  const only = arg("gates")?.split(",").map((s) => s.trim()).filter(Boolean);
  const gates = only?.length ? GATES.filter((g) => only.includes(g.id)) : GATES;
  if (!gates.length) throw new Error(`no gate matches ${only?.join(",")}`);
  const log = (s: string) => console.log(s);
  const started = Date.now();

  try {
    const days = Number(arg("backfill-days") ?? 0);
    if (days > 0) {
      if (days > 30) throw new Error("--backfill-days is at most 30");
      const r = await backfill(store, gates, days, undefined, log);
      log(`backfill ${days}d: ${r.calls} calls, ${r.tracks} tracks, ${r.found} crossings found, ${r.crossings} new${r.errors.length ? `, ${r.errors.length} errors` : ""}`);
    } else {
      const stateFile = arg("state") ?? STATE_FILE;
      const state = loadState(stateFile);
      const r = await liveRun(store, state, gates, undefined, log);
      saveState(stateFile, state);
      log(`by gate: ${JSON.stringify(r.byGate)}`);
      if (r.errors.length) log(`errors (${r.errors.length}): ${r.errors.slice(0, 5).join(" | ")}`);
    }
    if (!flag("no-daily")) {
      const rows = await rebuildDaily(store, GATES, log, { backfillCounts: flag("backfill-counts") });
      const ok = rows.filter((r) => r.status === "ok").length;
      log(`daily rows: ${rows.length} (${ok} with a calibrated estimate)`);
    }
    log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    await store.close();
  }
}

main().catch((err) => {
  const e = err as { code?: string; message?: string };
  const msg = (e.message ?? String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
  console.error(`chokepoint-ais failed${e.code ? ` (${e.code})` : ""}: ${msg}`);
  process.exit(1);
});
