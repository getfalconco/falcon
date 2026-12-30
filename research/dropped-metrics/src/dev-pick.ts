/** Lists the matcher-development companies: random frame companies (seed 1001), never used in a pilot or the main run. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUT, ROOT, shuffle } from "./lib/net.ts";
import { loadCompany } from "./lib/company.ts";
import { EXCLUDED_SIC } from "./lib/scope.ts";
const ciks = readFileSync(join(OUT, "frame.csv"), "utf8").trim().split("\n").slice(1).map((l) => Number(l.split(",")[0]));
const out: number[] = [];
for (const cik of shuffle(ciks, 1001)) {
  if (out.length >= 65) break;
  const c = await loadCompany(cik);
  if (!c || EXCLUDED_SIC(c.sic)) continue;
  if (c.filings.filter((f) => f.form === "8-K" && f.items.includes("2.02") && f.filed >= "2016-12-01").length < 9) continue;
  out.push(cik);
}
writeFileSync(join(ROOT, "dev-ciks.txt"), out.join("\n") + "\n");
console.log(out.length);
