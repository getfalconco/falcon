/** Every pilot number used in REPORT.md. Offline: reads the labels and the cached filings. Writes out/pilot-results.json. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT, ROOT, writeAtomic } from "./lib/net.ts";
import { judge, readCiks, readCsv, readFrame } from "./lib/study.ts";
import { tQ } from "./lib/stats.ts";

const r1 = (x: number) => Math.round(x * 1000) / 10;
/** Wilson 95% interval of a share. It takes flags as independent; flags of one company are not, so the true one is wider. */
const wilson = (k: number, n: number) => { const z = 1.96, p = k / n, d = 1 + (z * z) / n, m = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)); return [r1((m - h) / d), r1((m + h) / d)]; };
const count = (xs: string[]) => { const o: Record<string, number> = {}; for (const x of xs) o[x] = (o[x] ?? 0) + 1; return o; };
const share = (rows: Record<string, string>[]) => {
  const real = rows.filter((r) => r.label === "real drop").length, soft = real + rows.filter((r) => r.doubtful === "yes").length, n = rows.length;
  return { flags: n, real, accuracy_pct: n ? r1(real / n) : null, ci95_pct: n ? wilson(real, n) : null, real_if_doubtful_counted: soft, accuracy_if_doubtful_counted_pct: n ? r1(soft / n) : null, ci95_if_doubtful_counted_pct: n ? wilson(soft, n) : null, labels: count(rows.map((r) => r.label!)) };
};
const out: Record<string, unknown> = { gate_pct: 70 };
for (const round of [1, 2]) {
  const rows = readCsv(join(OUT, `pilot${round}-labels.csv`)), ciks = readCiks(`pilot${round}-ciks.txt`);
  const status: Record<string, number> = {};
  let tracked = 0, withTracked = 0, narrowed = { renamed: 0, seasonal: 0, sold: 0, moved: 0, reshaped: 0 };
  for (const cik of ciks) {
    const j = (await judge(cik, true))!;
    let any = false;
    for (const { release, result } of j.judged) {
      if (release.accepted < "2019") continue;
      status[result.status] = (status[result.status] ?? 0) + 1;
      tracked += result.tracked.length;
      any ||= result.tracked.length > 0;
      for (const k of Object.keys(narrowed) as (keyof typeof narrowed)[]) narrowed[k] += result[k].length;
    }
    if (any) withTracked++;
  }
  const real = rows.filter((r) => r.label === "real drop");
  out[`round${round}`] = { companies: ciks.length, companies_with_a_tracked_metric: withTracked, releases_by_status_since_2019: status, tracked_metric_releases: tracked, missing_but_explained_by_the_rule: narrowed, all: share(rows), first_20_companies: round === 1 ? share(rows) : share(rows.filter((r) => r.part === "first 20")), last_12_releases: share(rows.filter((r) => r.in_last_12 === "yes")), companies_with_a_flag: new Set(rows.map((r) => r.cik)).size, companies_with_a_real_drop: new Set(real.map((r) => r.cik)).size, releases_with_a_real_drop: new Set(real.map((r) => r.accession)).size };
}
/* What a main run could have had, if round 2 is typical. The spread of 60 day returns is an assumption, no price was read. */
const s2 = JSON.parse(readFileSync(join(OUT, "pilot2-summary.json"), "utf8")), two = out.round2 as { companies: number; companies_with_a_real_drop: number; companies_with_a_flag: number };
const looked = s2.companies + Object.entries(s2.skipped as Record<string, number>).filter(([k]) => !/float|pilot/.test(k)).reduce((a, [, n]) => a + n, 0);
const frame = readFrame().length, usable = Math.round((frame * s2.companies) / looked);
const mde = (n: number, sd: number) => r1((tQ(0.05, 80) + 0.846) * sd / Math.sqrt(n));
const real = Math.round((usable * two.companies_with_a_real_drop) / two.companies), flagged = Math.round((usable * two.companies_with_a_flag) / two.companies);
out.main_run_estimate = { frame, looked_at_in_round2: looked, usable_companies: usable, companies_with_a_flag: flagged, companies_with_a_real_drop: real, assumed_sd_of_60_day_difference_pct: [20, 25], smallest_detectable_effect_pct_if_only_real_drops: [mde(real, 0.2), mde(real, 0.25)] };
out.matcher_sha256 = createHash("sha256").update(["html", "metrics", "releases", "flag", "study"].map((f) => readFileSync(join(ROOT, "src", "lib", `${f}.ts`), "utf8")).join("")).digest("hex");
writeAtomic(join(OUT, "pilot-results.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
