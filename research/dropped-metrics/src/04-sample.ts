/** The main sample: every studied company of the frame that was not used for development or a pilot, in random order (seed 20262026). */
import { join } from "node:path";
import { OUT, ROOT, pool, shuffle, toCsv, writeAtomic } from "./lib/net.ts";
import { loadCompany } from "./lib/company.ts";
import { readCiks, readFrame } from "./lib/study.ts";
import { EXCLUDED_SIC, sectorOf } from "./lib/scope.ts";
const used = new Set(["dev-ciks.txt", "dev2-ciks.txt", "pilot1-ciks.txt"].flatMap(readCiks));
const count: Record<string, number> = {};
const add = (k: string) => { count[k] = (count[k] ?? 0) + 1; };
const rows: (Record<string, unknown> | null)[] = [];
const order = shuffle(readFrame(), 20262026);
await pool(order, 6, async (f, i) => {
  rows[i] = null;
  if (used.has(f.cik)) return add("used for development or a pilot");
  const c = await loadCompany(f.cik);
  if (!c) return add("no filing list at SEC");
  if (EXCLUDED_SIC(c.sic)) return add("sector not studied");
  const n = c.filings.filter((x) => x.form === "8-K" && x.items.includes("2.02") && x.filed >= "2016-12-01").length;
  if (n < 9) return add("fewer than 9 earnings 8-Ks since December 2016");
  add("in the main sample");
  rows[i] = { cik: f.cik, name: c.name, sic: c.sic, sector: sectorOf(c.sic), tickers_today: c.tickers.join("/"), listed_today: c.tickers.length && c.exchanges.some((e) => /NYSE|Nasdaq|CBOE/i.test(e ?? "")) ? "yes" : "no", earnings_8ks: n };
});
const keep = rows.filter((r) => r !== null) as Record<string, unknown>[];
writeAtomic(join(OUT, "main-sample.csv"), toCsv(keep));
writeAtomic(join(ROOT, "main-ciks.txt"), keep.map((r) => r.cik).join("\n") + "\n");
writeAtomic(join(OUT, "main-sample-counts.json"), JSON.stringify({ frame: order.length, ...count }, null, 2) + "\n");
console.log(count);
