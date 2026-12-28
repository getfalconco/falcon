/** Downloads every Item 2.02 8-K since December 2016 for the companies in a list file (one CIK per line). Resumable. */
import { readFileSync } from "node:fs";
import { hasFiling, loadCompany, filingText } from "./lib/company.ts";
import { pool, calls } from "./lib/net.ts";
const list = process.argv[2]!;
const ciks = readFileSync(list, "utf8").split(/\r?\n/).map((l) => Number(l.split(",")[0])).filter((n) => n > 0);
const jobs: [number, string][] = [];
await pool(ciks, 4, async (cik) => {
  const c = await loadCompany(cik);
  if (!c) return console.log(cik, "no submissions");
  for (const f of c.filings) if (/^8-K/.test(f.form) && f.items.includes("2.02") && f.filed >= "2016-12-01" && !hasFiling(cik, f.accession)) jobs.push([cik, f.accession]);
});
console.log("companies", ciks.length, "to fetch", jobs.length);
let done = 0, failed = 0;
const t0 = Date.now();
await pool(jobs, 8, async ([cik, acc]) => {
  try { await filingText(cik, acc); } catch (e) { failed++; console.log("FAILED", cik, acc, String(e)); }
  if (++done % 250 === 0) console.log(done, "/", jobs.length, Math.round((Date.now() - t0) / 1000), "s calls", calls);
});
console.log("done", done, "failed", failed, "calls", calls, Math.round((Date.now() - t0) / 1000), "s");
