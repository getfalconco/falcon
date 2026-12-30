/**
 * Reads SEC's file with the figures of all companies once (1.4 GB, free) and keeps two things out of it, of everybody who
 * filed a report since 2021 and not only of those listed today: what was written off in one go, and the numbers of shares
 * on the covers. The first is also what `financials-seed` has to send once, for the `daily` job only adds to it.
 *
 *   node --max-old-space-size=2500 --import tsx scripts/forecast/all-facts.ts --cache DIR --out DIR
 *
 * `--cache`: the folder `balance` that the job `financials` fills (read only). `--out`: gets impairments.json and covers.json.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { notesIn, readLines } from "../../src/balance.ts";
import { coversIn, impairmentsIn, type Filed } from "../../src/financials.ts";
import { download } from "../../src/sec-list.ts";

const { cache, out } = parseArgs({ options: { cache: { type: "string" }, out: { type: "string" } } }).values;
if (!cache || !out) throw new Error("--cache and --out are needed");
fs.mkdirSync(out, { recursive: true });
const zip = path.join(out, "companyfacts.zip");
if (!fs.existsSync(zip) && !(await download("https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip", zip))) throw new Error("SEC's file of all figures is not there");
const ciks = new Set<number>();
const folder = path.join(cache, "figures");
for (const f of fs.readdirSync(folder)) if (/^\d{4}(?:q\d|_\d\d)\.ndjson$/.test(f)) for (const { cik } of readLines<Filed>(path.join(folder, f))) ciks.add(cik);
const [impairments, covers] = [{}, {}];
let n = 0;
notesIn(zip, ciks, new Map(), (_, facts) => {
  n++;
  Object.assign(impairments, impairmentsIn(facts));
  Object.assign(covers, coversIn(facts));
});
fs.writeFileSync(path.join(out, "impairments.json"), JSON.stringify(impairments));
fs.writeFileSync(path.join(out, "covers.json"), JSON.stringify(covers));
fs.rmSync(zip);
console.log(`${n} of ${ciks.size} companies, ${Object.keys(impairments).length} filings with something written off, ${Object.keys(covers).length} covers`);
