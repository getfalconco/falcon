/**
 * Sampling frame: every company whose annual report stated a public float
 * (dei:EntityPublicFloat, XBRL frames API) between $300M and $10B, for fiscal
 * years 2017 on. Built from filings, not from today's tickers, so companies
 * that later delisted are in it.
 */
import { join } from "node:path";
import { cachedText, OUT, toCsv, writeAtomic } from "./lib/net.ts";

const LO = 300e6, HI = 10e9;
type Row = { accn: string; cik: number; entityName: string; loc?: string; end: string; val: number };
const by = new Map<number, { cik: number; name: string; loc: string; floats: { end: string; val: number; accn: string }[] }>();
let facts = 0;
for (let y = 2017; y <= 2026; y++)
  for (let q = 1; q <= 4; q++) {
    const p = `CY${y}Q${q}I`;
    const t = await cachedText(`frames/float-${p}.json.gz`, `https://data.sec.gov/api/xbrl/frames/dei/EntityPublicFloat/USD/${p}.json`);
    if (!t) { console.log(p, "none"); continue; }
    const rows = (JSON.parse(t) as { data: Row[] }).data;
    facts += rows.length;
    let kept = 0;
    for (const r of rows) {
      const e = by.get(r.cik) ?? { cik: r.cik, name: r.entityName, loc: r.loc ?? "", floats: [] };
      e.floats.push({ end: r.end, val: r.val, accn: r.accn });
      by.set(r.cik, e);
      if (r.val >= LO && r.val <= HI) kept++;
    }
    console.log(p, rows.length, kept);
  }
const frame = [...by.values()].filter((e) => e.floats.some((f) => f.val >= LO && f.val <= HI)).sort((a, b) => a.cik - b.cik);
for (const e of frame) e.floats.sort((a, b) => a.end.localeCompare(b.end));
writeAtomic(join(OUT, "frame.csv"), toCsv(frame.map((e) => ({ cik: e.cik, name: e.name, loc: e.loc, floats: e.floats.map((f) => `${f.end}:${Math.round(f.val / 1e6)}:${f.accn}`).join(" ") }))));
console.log({ facts, companies: by.size, inFrame: frame.length });
