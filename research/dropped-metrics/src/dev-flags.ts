import { readFileSync } from "node:fs";
import { loadCompany, indexUrl } from "./lib/company.ts";
import { releasesOf, forFlags } from "./lib/releases.ts";
import { flagDrops } from "./lib/flag.ts";
import { elsewhere } from "./lib/study.ts";
const ciks = readFileSync(process.argv[2]!, "utf8").trim().split("\n").map((l) => Number(l.split(",")[0]));
let ev = 0, tr = 0, fl = 0, rel = 0;
for (const cik of ciks) {
  const c = (await loadCompany(cik))!;
  const rs = await releasesOf(c, { offline: true });
  const fr = rs.map(forFlags);
  const st: Record<string, number> = {};
  const lines: string[] = [];
  let trackedMax = 0;
  for (let t = 0; t < rs.length; t++) {
    const r = flagDrops(fr, t);
    st[r.status] = (st[r.status] ?? 0) + 1;
    if (r.status !== "ok") continue;
    ev++; tr += r.tracked.length; trackedMax = Math.max(trackedMax, r.tracked.length);
    let any = false;
    for (const f of r.flags) { const e = await elsewhere(c, rs[t]!, f.metric); if (e.where) { lines.push(`   ${rs[t]!.period} elsewhere (${e.where}) "${f.metric.name}"`); continue; } if (!any) { any = true; rel++; } fl++; lines.push(`   ${rs[t]!.period} ${rs[t]!.accession} DROP [${f.metric.kind}] "${f.metric.name}" seen ${f.seen} last ${f.lastValues.slice(0, 3).join("/")}`); }
    for (const f of r.sold) lines.push(`   ${rs[t]!.period} sold/left "${f.name}"${rs[t]!.item201 ? " (2.01)" : ""}`);
    for (const f of r.reshaped) lines.push(`   ${rs[t]!.period} reshaped "${f.name}"`);
    for (const f of r.moved) lines.push(`   ${rs[t]!.period} moved "${f.name}"`);
    for (const f of r.seasonal) lines.push(`   ${rs[t]!.period} seasonal "${f.name}"`);
    for (const f of r.renamed) lines.push(`   ${rs[t]!.period} renamed "${f.metric.name}" -> "${f.to}"`);
  }
  console.log(`${cik} ${c.name}: ${rs.length} releases, ${JSON.stringify(st)}, tracked up to ${trackedMax}`);
  for (const l of lines) console.log(l);
}
console.log({ evaluated: ev, trackedMetricReleases: tr, flags: fl, releasesWithFlags: rel });
