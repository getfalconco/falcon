/**
 * Downloads prices and share counts for every company that has a judged
 * release with an established metric. Run only after PREREGISTRATION.md is
 * final: the script refuses when its hash is not in LOG.md.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, cachedText, pool, ROOT, writeGz } from "./lib/net.ts";
import { fetchFails, fetchYahoo, readFails, readYahoo } from "./lib/prices.ts";
import { firstAtOrAfter } from "./lib/returns.ts";
import { loadCompany } from "./lib/company.ts";

const hash = createHash("sha256").update(readFileSync(join(ROOT, "PREREGISTRATION.md"))).digest("hex");
if (!readFileSync(join(ROOT, "LOG.md"), "utf8").includes(hash)) throw new Error("PREREGISTRATION.md is not the version recorded in LOG.md");

type R = { cik: number; ticker: string; accepted: string; tracked: number };
const releases = (JSON.parse(readFileSync(join(CACHE, "releases.json"), "utf8")) as R[]).filter((r) => r.tracked > 0);
const ciks = [...new Set(releases.map((r) => r.cik))];
console.log("companies", ciks.length);
for (const [tax, tag] of [["dei", "EntityCommonStockSharesOutstanding"], ["us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic"]] as const) {
  let n = 0;
  await pool(ciks, 6, async (cik) => {
    const id = String(cik).padStart(10, "0");
    await cachedText(`shares/${tag}/${id}.json.gz`, `https://data.sec.gov/api/xbrl/companyconcept/CIK${id}/${tax}/${tag}.json`);
    if (++n % 500 === 0) console.log(tag, n);
  });
}
const files = await fetchFails("201810");
console.log("fails-to-deliver files", files.length);

const wanted = new Set(["SPY"]);
for (const cik of ciks) for (const t of (await loadCompany(cik))!.tickers) wanted.add(t.toUpperCase());
let k = 0;
await pool([...wanted], 2, async (t) => { await fetchYahoo(t); if (++k % 250 === 0) console.log("Yahoo", k, "/", wanted.size); });

const calendar = readYahoo("SPY")!.px.map((p) => p.date);
const symbols = new Set(releases.map((r) => r.ticker).filter(Boolean).map((t) => t.replace(/[.\-\/]/g, "")));
for (const t of wanted) symbols.add(t.replace(/[.\-\/]/g, ""));
const cusips = new Set<string>();
for (const f of files) for (const x of readFails(f)) if (symbols.has(x.symbol.replace(/[.\-\/ ]/g, ""))) cusips.add(x.cusip);
const lines: string[] = [];
for (const f of files) for (const x of readFails(f)) if (cusips.has(x.cusip)) {
  // The file gives the close of the trading day before the settlement date.
  const i = firstAtOrAfter(calendar, x.settle);
  if (i > 0) lines.push([x.cusip, x.symbol, calendar[i - 1], x.price, x.name].join("|"));
}
writeGz(join(CACHE, "fails-index.txt.gz"), lines.join("\n"));
console.log("fails rows kept", lines.length, "cusips", cusips.size, "trading days", calendar.length);
