/** Second development batch: 80 more random frame companies (seed 1002), after pilot round 1 failed. Never used in a pilot or the main run. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, shuffle } from "./lib/net.ts";
import { loadCompany, prefetch } from "./lib/company.ts";
import { readCiks, readFrame } from "./lib/study.ts";
import { EXCLUDED_SIC } from "./lib/scope.ts";
const taken = new Set([...readCiks("dev-ciks.txt"), ...readCiks("pilot1-ciks.txt")]);
const out: number[] = [];
for (const f of shuffle(readFrame(), 1002)) {
  if (out.length >= 80) break;
  if (taken.has(f.cik)) continue;
  const c = await loadCompany(f.cik);
  if (!c || EXCLUDED_SIC(c.sic) || c.filings.filter((x) => x.form === "8-K" && x.items.includes("2.02") && x.filed >= "2016-12-01").length < 12) continue;
  await prefetch(c);
  out.push(f.cik);
  writeFileSync(join(ROOT, "dev2-ciks.txt"), out.join("\n") + "\n");
}
console.log(out.length);
