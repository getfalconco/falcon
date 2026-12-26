/**
 * Rebuilds the three files made from SEC's company records (free, no keys):
 *
 *   data/company-sic.json        SIC code of every company in the filing graph
 *   data/company-industry.json   SIC code and market cap (Yahoo, USD billions)
 *                                of every listed company and graph company,
 *                                for industry peers
 *   src/shared/former-names.ts   former names SEC lists for each listed
 *                                company, so a headline that uses an old name
 *                                keeps its ticker
 *
 *   pnpm --filter @falcon/collectors run company-data                         # about 6,000 SEC requests, 4 a second
 *   pnpm --filter @falcon/collectors run company-data --limit 20 --dry-run    # counts only
 *
 * Once every few months is enough: SIC codes rarely change, and the market
 * caps only order the peers.
 */

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dataPath } from "../src/shared/data.ts";
import { loadGraph } from "../src/shared/graph.ts";
import { secGet } from "../src/shared/http.ts";
import { nameWords } from "../src/shared/relevance.ts";
import { yahooQuotes } from "../src/shared/yahoo.ts";
import { loadUniverse } from "../src/universe.ts";

/** Former names dropped before this date are left out (news no longer uses them). */
const SINCE = "2000-01-01";
const FORMER_NAMES = fileURLToPath(new URL("../src/shared/former-names.ts", import.meta.url));

const { values: flags } = parseArgs({ options: { limit: { type: "string" }, "dry-run": { type: "boolean" } } });
const dashed = (t: string) => t.toUpperCase().replace(/\./g, "-");
const today = new Date().toISOString().slice(0, 10);

type Submissions = { sic?: string; formerNames?: { name: string; to: string }[] };

const { cikOf, names } = await loadUniverse({});
const ciks = new Map([...cikOf].map(([t, cik]) => [dashed(t), cik]));
const graph = new Set(loadGraph().edges.flatMap((e) => [e.from, e.to]).filter((t): t is string => !!t).map(dashed));
// Share classes and preferreds of the graph (PCG-PE) fall back to the common ticker.
for (const t of graph) {
  const common = ciks.get(t) ?? ciks.get(t.split("-")[0]!);
  if (common) ciks.set(t, common);
}

const byCik = new Map<string, string[]>();
for (const [t, cik] of ciks) byCik.set(cik, [...(byCik.get(cik) ?? []), t]);
const todo = [...byCik].slice(0, Number(flags.limit) || Infinity);
console.log(`company-data: ${byCik.size} companies, ${todo.length} to read`);

const sic: Record<string, number> = {};
const former: Record<string, string[]> = {};
const failed: string[] = [];
let done = 0;
for (const [cik, tickers] of todo) {
  try {
    const sub = JSON.parse(await secGet(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`)) as Submissions;
    for (const t of tickers) {
      if (Number(sub.sic) > 0) sic[t] = Number(sub.sic);
      const dotted = t.replace(/-/g, ".");
      const name = names.get(dotted);
      if (!name) continue;
      const now = nameWords(name).join(" ");
      const old = (sub.formerNames ?? [])
        .filter((f) => f.to.slice(0, 10) >= SINCE)
        .sort((a, b) => b.to.localeCompare(a.to))
        .map((f) => f.name.trim())
        .filter((f) => nameWords(f).length && nameWords(f).join(" ") !== now);
      if (old.length) former[dotted] = [...new Set(old)];
    }
  } catch (err) {
    failed.push(`${tickers[0]}: ${(err as Error).message}`);
  }
  if (++done % 250 === 0) console.log(`  ${done}/${todo.length}`);
}

const cap: Record<string, number> = {};
const list = Object.keys(sic).sort();
for (let i = 0; i < list.length; i += 50) {
  try {
    for (const q of await yahooQuotes(list.slice(i, i + 50))) {
      const v = Number(q.marketCap);
      if (q.symbol && v > 0 && (q.currency ?? "USD") === "USD") cap[dashed(String(q.symbol))] = Math.round(v / 1e8) / 10;
    }
  } catch (err) {
    failed.push(`Yahoo batch ${i}: ${(err as Error).message}`);
  }
}

console.log(`company-data: ${list.length} with a SIC, ${Object.keys(cap).length} with a market cap, ${Object.keys(former).length} with former names; ${failed.length} failed`);
for (const f of failed.slice(0, 20)) console.log(`  ${f}`);
if (flags["dry-run"]) process.exit(0);
if (flags.limit || failed.length > todo.length / 100) {
  console.error("Nothing written: a run with --limit, or with more than 1% failures, would drop companies.");
  process.exit(1);
}

fs.writeFileSync(dataPath("company-sic.json"), `${JSON.stringify({ source: "SEC EDGAR submissions (sic)", generatedAt: today, sic: Object.fromEntries(list.filter((t) => graph.has(t)).map((t) => [t, sic[t]])) })}\n`);
fs.writeFileSync(
  dataPath("company-industry.json"),
  `${JSON.stringify({
    source: "SEC EDGAR submissions (sic); Yahoo v7 quote (marketCap, USD billions)",
    generatedAt: today,
    method: "Every listed and filing-graph company with a SEC SIC code: [sic, market cap in USD billions or null]. Written by scripts/company-data.ts.",
    companies: Object.fromEntries(list.map((t) => [t, [sic[t], cap[t] ?? null]])),
  })}\n`,
);
const sorted = Object.fromEntries(Object.entries(former).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(
  FORMER_NAMES,
  `/**
 * Former names of listed companies (SEC submissions \`formerNames\`, dropped
 * on or after ${SINCE}): ticker -> names, newest first. Generated by
 * scripts/company-data.ts on ${today}; do not edit.
 */
export const FORMER_NAMES: Record<string, string[]> = ${JSON.stringify(sorted).replace(/\],"/g, '],\n  "').replace(/^\{/, "{\n  ").replace(/\}$/, ",\n}")};
`,
);
