/**
 * From the extracted releases to events and possible peers. Looks up every
 * flagged metric in the other documents known by entry (downloads those), and
 * writes, without touching any price:
 *   out/flags-main.csv       every flag after the look-up, one row per metric
 *   cache/releases.json      every judged release from 2019 on
 *   out/events-stage1.json   counts
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CACHE, OUT, toCsv, writeAtomic } from "./lib/net.ts";
import { folder, indexUrl, loadCompany } from "./lib/company.ts";
import { elsewhere, judge, readFrame, readCiks } from "./lib/study.ts";
import { sectorOf } from "./lib/scope.ts";

export type PanelFlag = { name: string; key: string[]; kind: string; seen: number; last: number | null; yearBefore: number | null; previous: string };
type PanelRelease = { accession: string; period: string; accepted: string; ticker: string; sic: string; exhibit: string; unreadable: string; status: string; tracked: number; renamed: number; seasonal: number; sold: number; moved: number; reshaped: number; flags: PanelFlag[] };
type Panel = { cik: number; name: string; sic: string; tickers: string[]; exchanges: string[]; releases: PanelRelease[] };

const floats = new Map(readFrame().map((f) => [f.cik, f.floats]));
const checkedPath = join(CACHE, "flags-checked.json");
const checked: Record<string, { where: string; accession: string }> = existsSync(checkedPath) ? JSON.parse(readFileSync(checkedPath, "utf8")) : {};
const count: Record<string, number> = {};
const add = (k: string, n = 1) => { count[k] = (count[k] ?? 0) + n; };
const flags: Record<string, unknown>[] = [], out: Record<string, unknown>[] = [];

for (const cik of readCiks("main-ciks.txt")) {
  const path = join(CACHE, "panel", `${cik}.json`);
  if (!existsSync(path)) { add("companies without a panel file"); continue; }
  const p = JSON.parse(readFileSync(path, "utf8")) as Panel;
  add("companies");
  if (!p.releases.length) { add("companies without a quarterly release"); continue; }
  const company = (await loadCompany(cik))!;
  const filedOf = new Map(company.filings.map((f) => [f.accession, f.filed]));
  // When a public float of $300M to $10B first became known (the annual report's filing date; a later copy of the fact counts from its own date).
  const known = (floats.get(cik) ?? []).filter((f) => f.musd >= 300 && f.musd <= 10_000).map((f) => filedOf.get(f.accn) ?? `20${f.accn.slice(11, 13)}-12-31`).sort()[0] ?? "9999";
  let judge2: Awaited<ReturnType<typeof judge>> = null;
  let event = false, anyJudged = false;
  for (const r of p.releases) {
    if (r.accepted < "2019") continue;
    add(`releases: ${r.status}`);
    if (r.status !== "ok") continue;
    const kept: PanelFlag[] = [];
    for (const f of r.flags) {
      const id = `${r.accession}|${f.key.join(" ")}`;
      if (!checked[id]) {
        judge2 ??= await judge(cik, true);
        const rel = judge2!.releases.find((x) => x.accession === r.accession)!;
        const e = await elsewhere(company, rel, { key: f.key, name: f.name, values: [] });
        checked[id] = { where: e.where, accession: e.accession };
        writeAtomic(checkedPath, JSON.stringify(checked));
      }
      add(checked[id]!.where ? `flags dropped: still in ${checked[id]!.where}` : "flags kept");
      if (!checked[id]!.where) kept.push(f);
    }
    if (r.tracked) { anyJudged = true; add("releases with an established metric"); add("established metrics", r.tracked); }
    add("metrics renamed", r.renamed); add("metrics of a business sold", r.sold); add("metrics seasonal", r.seasonal); add("metrics moved by the company's own words", r.moved); add("metrics gone with a segment change", r.reshaped);
    const eligible = known < r.accepted.slice(0, 10);
    const sector = sectorOf(r.sic || p.sic);
    const first = kept.length > 0 && !event;
    if (kept.length) { event = true; add("releases with a drop"); }
    out.push({ cik, name: p.name, accession: r.accession, period: r.period, accepted: r.accepted, ticker: r.ticker, sector, sic: r.sic || p.sic, eligible, tracked: r.tracked, drops: kept.length, firstDrop: first, clean: r.tracked > 0 && !r.flags.length && !r.renamed && !r.sold && !r.moved && !r.reshaped });
    for (const f of kept) flags.push({ cik, company: p.name, sector, period: r.period, accepted: r.accepted, first_drop_of_company: first ? "yes" : "no", float_in_range_known: eligible ? "yes" : "no", metric: f.name, key: f.key.join(" "), kind: f.kind, seen_of_8: f.seen, last_value: f.last, value_year_before: f.yearBefore, accession: r.accession, previous_accession: f.previous, url: indexUrl(cik, r.accession), exhibit: `${folder(cik, r.accession)}/${r.exhibit}`, previous_url: indexUrl(cik, f.previous) });
  }
  if (anyJudged) add("companies with an established metric in a judged release");
  if (event) add("companies with a drop");
}
add("first drops with the float known to be in range", out.filter((r) => r.firstDrop && r.eligible).length);
writeAtomic(join(OUT, "flags-main.csv"), toCsv(flags));
writeAtomic(join(CACHE, "releases.json"), JSON.stringify(out));
writeAtomic(join(OUT, "events-stage1.json"), JSON.stringify(count, null, 2) + "\n");
console.log(count);
