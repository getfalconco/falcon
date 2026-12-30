/**
 * Writes the figures of everybody who filed a report since 2021 into one file as the job `financials` does for the
 * listed companies, with the industry code of each one's last report beside it. For the study only: so the companies
 * that left the market before our prices begin are in the business part of the test.
 *
 *   node --max-old-space-size=2500 --import tsx scripts/forecast/figures.ts --cache DIR --all DIR --out FILE
 *
 * `--cache`: the folder `balance` of the job `financials` (read only). `--all`: what all-facts.ts wrote. No balance sheets
 * are read: debt and cash are not needed. So a fund with the industry code of something else (`isFund`) counts as that here.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { readLines } from "../../src/balance.ts";
import { packed, rowsOf, withImpairment, type Filed, type Value } from "../../src/financials.ts";

const { cache, all, out } = parseArgs({ options: { cache: { type: "string" }, all: { type: "string" }, out: { type: "string" } } }).values;
if (!cache || !all || !out) throw new Error("--cache, --all and --out are needed");
const folder = path.join(cache, "figures");
const json = <T>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const impairments = json<Record<string, Value[]>>(path.join(all, "impairments.json"));
const covers = json<Record<string, [string, number]>>(path.join(all, "covers.json"));
const NEEDED = new Set(["revenue", "netIncome", "impairment", "equity", "shares", "eps"]);
const seen = new Set<string>();
const own = new Map<number, Filed[]>();
const add = (f: Filed | null) => {
  if (!f || seen.has(f.accession)) return;
  seen.add(f.accession);
  const kept = withImpairment(f, impairments[f.accession]);
  const list = own.get(f.cik);
  if (list) list.push(kept);
  else own.set(f.cik, [kept]);
};
// A quarter's file before the months that stand for one that has none yet, and what was read one by one last.
const names = fs.readdirSync(folder).filter((f) => /^\d{4}(?:q\d|_\d\d)\.ndjson$/.test(f)).sort((a, b) => a.replace(/q(\d)/, (__, q) => `_${String(Number(q) * 3 - 2).padStart(2, "0")}`).localeCompare(b.replace(/q(\d)/, (__, q) => `_${String(Number(q) * 3 - 2).padStart(2, "0")}`)));
for (const name of names) for (const f of readLines<Filed>(path.join(folder, name))) add(f);
for (const { filed } of readLines<{ filed: Filed | null }>(path.join(folder, "singles.ndjson"))) add(filed);
const sics: Record<number, number | null> = {};
const companies = [...own].sort((a, b) => a[0] - b[0]).map(([cik, filed]) => {
  sics[cik] = filed.toSorted((a, b) => a.at - b.at).findLast((f) => f.sic)?.sic ?? null;
  own.delete(cik);
  const made = rowsOf(filed, new Map(), covers);
  return { ...made, cik, rows: made.rows.filter((r) => NEEDED.has(r.figure)) };
});
fs.writeFileSync(out, packed(companies, { built: new Date().toISOString(), through: "2026-12-28", hidden: [] }));
fs.writeFileSync(`${out}.sics.json`, JSON.stringify(sics));
console.log(`${companies.length} companies, ${companies.reduce((n, c) => n + c.rows.length, 0)} figures, ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
