/**
 * Draws the companies for the check of the financial figures, before any figure is looked at. What a draw takes: the
 * seed, the list of companies, SEC's lists of filings, the industry codes, and how much is traded (for the size only).
 * Run: node --import tsx research/financials/draw.ts <workflow data folder> <seed> <file to write> [earlier draws, whose companies are left out]
 */
import fs from "node:fs";
import path from "node:path";

const [data, seed, out] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]!];
const before = new Set(process.argv.slice(5).flatMap((f) => (JSON.parse(fs.readFileSync(f, "utf8")) as { companies: Array<{ cik: number }> }).companies.map((c) => c.cik)));
const json = (f: string) => JSON.parse(fs.readFileSync(path.join(data, f), "utf8"));
const lines = <T>(f: string): T[] => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);

type Report = { cik: number; accession: string; form: string; filed: string };
const pack = json("pack.json") as { cells: number; benchmark: number; companies: { cik: number[]; ticker: string[]; name: string[]; start: number[]; length: number[] } };
const prices = fs.readFileSync(path.join(data, "prices.bin"));
const typical = (i: number) => prices.readFloatLE((3 * pack.cells + pack.companies.start[i]! + pack.companies.length[i]! - 1) * 4);

const newest = new Map<number, { year?: Report; quarter?: Report }>();
const reports = path.join(data, "cache", "balance", "reports");
for (const f of fs.readdirSync(reports).filter((f) => /^202[56].*ndjson$/.test(f)).sort())
  for (const r of lines<Report>(path.join(reports, f)).sort((a, b) => a.filed.localeCompare(b.filed))) {
    const kind = /^(?:10-K|20-F|40-F)$/.test(r.form) ? "year" : r.form === "10-Q" ? "quarter" : null;
    if (kind && r.filed >= "2025-10-01") newest.set(r.cik, { ...newest.get(r.cik), [kind]: r });
  }
const sic = new Map<number, number | null>();
const sheets = path.join(data, "cache", "balance", "statements");
for (const f of fs.readdirSync(sheets).filter((f) => f >= "2025q4").sort()) for (const s of lines<{ cik: number; sic: number | null }>(path.join(sheets, f))) sic.set(s.cik, s.sic);

const all = pack.companies.cik.flatMap((cik, i) => {
  const { year, quarter } = newest.get(cik) ?? {};
  if (!year || i === pack.benchmark || before.has(cik) || !sic.has(cik) || !(typical(i) > 0)) return [];
  const code = sic.get(cik) ?? 0;
  const foreign = year.form !== "10-K";
  if (!foreign && !quarter) return [];
  return [{ cik, ticker: pack.companies.ticker[i]!, name: pack.companies.name[i]!, size: typical(i), group: foreign ? "foreign" : code >= 6000 && code <= 6411 ? "bank or insurer" : "other", year: year.accession, quarter: foreign ? null : quarter!.accession }];
});
const others = all.filter((c) => c.group === "other").sort((a, b) => b.size - a.size);
const groups = {
  large: [others.slice(0, Math.floor(others.length / 10)), 20],
  small: [others.slice(Math.floor(others.length / 2)), 20],
  "bank or insurer": [all.filter((c) => c.group === "bank or insurer"), 10],
  foreign: [all.filter((c) => c.group === "foreign"), 10],
} as const;

let state = seed >>> 0;
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const drawn = Object.entries(groups).flatMap(([group, [from, n]]) => {
  const left = [...from].sort((a, b) => a.cik - b.cik);
  return Array.from({ length: n }, () => left.splice(Math.floor(random() * left.length), 1)[0]!).map(({ cik, ticker, name, year, quarter }) => ({ group, cik, ticker, name, year, quarter }));
});
fs.writeFileSync(out, `${JSON.stringify({ seed, drawnFrom: Object.fromEntries(Object.entries(groups).map(([g, [from]]) => [g, from.length])), companies: drawn }, null, 1)}\n`);
