/**
 * Pilot round N: 20 random companies that report operating metrics, and every
 * flag of theirs from 2019 on. Usage: 03-pilot.ts <round> [minimum flags]
 * With a minimum, companies are drawn on in the same random order (any studied
 * sector, no cap) until that many flags are found, so the gate has something
 * to judge. Round 1 ran without that and without the look-up in other documents.
 */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { OUT, ROOT, shuffle, toCsv, writeAtomic } from "./lib/net.ts";
import { indexUrl, loadCompany, folder } from "./lib/company.ts";
import { elsewhere, judge, readCiks, readFrame, iso } from "./lib/study.ts";
import { EXCLUDED_SIC, sectorOf } from "./lib/scope.ts";

const round = Number(process.argv[2] ?? 1), minimum = Number(process.argv[3] ?? 0);
const SEED = 20260000 + round;
const taken = new Set(["dev-ciks.txt", ...(round > 1 ? ["dev2-ciks.txt"] : []), ...Array.from({ length: round - 1 }, (_, i) => `pilot${i + 1}-ciks.txt`)].flatMap(readCiks));
const CAP = 3, MOST = 600;
const perSector: Record<string, number> = {};
const why: Record<string, number> = {};
const no = (w: string) => { why[w] = (why[w] ?? 0) + 1; };
const chosen: Record<string, unknown>[] = [], cases: Record<string, unknown>[] = [];
const waiting: number[] = [];
let judged = 0, moved = 0;

async function look(cik: number, part: string): Promise<boolean> {
  const c = await loadCompany(cik);
  if (!c || EXCLUDED_SIC(c.sic)) { no("sector not studied"); return false; }
  const sector = sectorOf(c.sic);
  if (part === "first 20" && (perSector[sector] ?? 0) >= CAP) { no("sector full"); waiting.push(cik); return false; }
  if (c.filings.filter((x) => x.form === "8-K" && x.items.includes("2.02") && x.filed >= "2016-12-01").length < 12) { no("fewer than 12 earnings 8-Ks"); return false; }
  const j = (await judge(cik, false))!;
  const n = j.releases.length;
  if (n < 12) { no("fewer than 12 quarterly releases"); return false; }
  const first = j.judged[n - 4]!.result;
  if (part === "first 20" && !first.tracked.length) { no("no established operating metric"); waiting.push(cik); return false; }
  perSector[sector] = (perSector[sector] ?? 0) + 1;
  const s = j.judged.filter((x) => x.release.accepted >= "2019");
  let flags = 0;
  for (const { t, release, result } of s) {
    if (result.status === "ok") judged++;
    for (const x of result.flags) {
      const e = await elsewhere(j.company, release, x.metric);
      if (e.where) { moved++; continue; }
      flags++;
      cases.push({
        part, cik, company: c.name, period: release.period, accepted: iso(release.accepted), in_last_12: t >= n - 12 ? "yes" : "no", metric: x.metric.name.slice(0, 150), key: x.metric.key.join(" "), kind: x.metric.kind,
        seen_of_8: x.seen, last_value: x.lastValues[0], accession: release.accession, previous_accession: j.releases[t - 1]!.accession,
        url: indexUrl(cik, release.accession), exhibit: `${folder(cik, release.accession)}/${release.exhibits[0]!.filename}`, previous_url: indexUrl(cik, j.releases[t - 1]!.accession),
      });
    }
  }
  chosen.push({ part, cik, name: c.name, sic: c.sic, sector, tickers: c.tickers.join("/"), releases: n, last_release: j.releases.at(-1)!.period, tracked: first.tracked.length, flags });
  console.log(`${chosen.length} [${part}] ${c.name} | ${sector} | ${n} releases | judged ${s.filter((x) => x.result.status === "ok").length} | tracked ${first.tracked.length} | flags ${flags} | total ${cases.length}`);
  return true;
}
const order = shuffle(readFrame(), SEED);
let i = 0;
for (; i < order.length && chosen.length < 20; i++) {
  const f = order[i]!;
  if (taken.has(f.cik)) { no("development or earlier pilot"); continue; }
  const float = f.floats.at(-1)!;
  if (float.musd < 300 || float.musd > 10_000) { no("latest float outside $300M to $10B"); waiting.push(f.cik); continue; }
  await look(f.cik, "first 20");
}
for (const cik of [...waiting, ...order.slice(i).filter((f) => !taken.has(f.cik)).map((f) => f.cik)]) {
  if (cases.length >= minimum || chosen.length >= MOST) break;
  await look(cik, "extension");
}
writeFileSync(join(ROOT, `pilot${round}-ciks.txt`), chosen.map((c) => c.cik).join("\n") + "\n");
writeAtomic(join(OUT, `pilot${round}-companies.csv`), toCsv(chosen));
const pick = cases.length > 50 ? shuffle(cases, SEED).slice(0, 50) : cases;
writeAtomic(join(OUT, `pilot${round}-flags.csv`), toCsv(pick));
const sum = { companies: chosen.length, releasesJudged: judged, flags: cases.length, flagsFirst20: cases.filter((c) => c.part === "first 20").length, inLast12: cases.filter((c) => c.in_last_12 === "yes").length, stillInAnotherDocument: moved, toRead: pick.length, skipped: why };
writeAtomic(join(OUT, `pilot${round}-summary.json`), JSON.stringify(sum, null, 2) + "\n");
console.log(sum);
