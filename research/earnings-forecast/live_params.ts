/**
 * Falcon v2 parameters for live use: c, w and the 80% and 50% interval
 * quantiles as of today (point in time, the same pipeline as run_v2.ts), written to
 * packages/engine/src/forecast/earnings-move.params.json, which the website's
 * earnings card reads. Re-run from the repo root at the start of each month
 * (c and w are monthly refits) and commit the JSON:
 *
 *   pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/live_params.ts [YYYY-MM-DD]
 *
 * Reads Supabase with SELECT only in read-only transactions (load.ts,
 * run_v2.ts loadExtra). The optional date overrides today (New York).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset } from "./load.ts";
import { predict } from "./model.ts";
import { liveParams } from "./model_v2.ts";
import { implieds, loadExtra, v2Inputs } from "./run_v2.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PARAMS_PATH = path.resolve(HERE, "../../packages/engine/src/forecast/earnings-move.params.json");
export const COMMAND = "pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/live_params.ts";

const nyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function main() {
  const asOf = process.argv[2] ?? nyToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(`bad date ${asOf}`);
  const ds = await loadDataset({ log: (s) => console.log(s) });
  const targets = ds.events.filter((e) => e.implied !== null);
  const p1 = new Map(predict(targets, ds.history).map((p) => [p.id, p]));
  const x = await loadExtra(ds.events);
  const imp = new Map(targets.map((e) => [e.id, implieds(e, x)]));
  const p = liveParams(v2Inputs(ds.events, p1, imp, "B"), asOf);
  if (!p) throw new Error(`no fit or interval for ${asOf} (too few past events)`);
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  const out = {
    ...p,
    qLo: round(p.qLo),
    qHi: round(p.qHi),
    qLo50: round(p.qLo50),
    qHi50: round(p.qHi50),
    model: "Falcon v2, Method B event-only implied move (research/earnings-forecast/report_v2.md)",
    generated: new Date().toISOString(),
    command: COMMAND,
  };
  fs.writeFileSync(PARAMS_PATH, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${path.relative(process.cwd(), PARAMS_PATH)}: c ${p.c}, w ${p.w} (fit ${p.fitMonth}, ${p.nFit} events), 80% interval x${Math.exp(p.qLo).toFixed(3)} to x${Math.exp(p.qHi).toFixed(3)}, 50% interval x${Math.exp(p.qLo50).toFixed(3)} to x${Math.exp(p.qHi50).toFixed(3)} (${p.nResid} residuals)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
