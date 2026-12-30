import { readFileSync } from "node:fs";
import { loadCompany } from "./lib/company.ts";
import { releasesOf, forFlags } from "./lib/releases.ts";
import { flagDrops, sameMetric, coverage, COVER } from "./lib/flag.ts";
import { blockText } from "./lib/metrics.ts";
const ciks = readFileSync(process.argv[2]!, "utf8").trim().split("\n").map((l) => Number(l.split(",")[0]));
for (const cik of ciks) {
  const c = (await loadCompany(cik))!;
  const rs = await releasesOf(c, { offline: true });
  const fr = rs.map(forFlags);
  for (let t = 8; t < rs.length; t++) {
    const r = flagDrops(fr, t);
    if (r.status !== "ok") continue;
    for (const m of r.tracked) {
      if (r.flags.some((f) => f.metric === m) || r.renamed.some((f) => f.metric === m) || r.seasonal.includes(m)) continue;
      if (fr[t]!.metrics.some((x) => sameMetric(m.key, x.key))) continue;
      let best = 0, txt = "";
      for (const b of rs[t]!.parsed.blocks) { if (b.kind !== "row" && !/\d/.test(b.text)) continue; const { tokens } = await import("./lib/metrics.ts"); const v = coverage(m.key, new Set(tokens(blockText(b)))); if (v > best) { best = v; txt = blockText(b) + (b.kind === "row" ? " |R " + b.nums.slice(0, 3).join("/") : ""); } }
      console.log(`${c.name.slice(0, 18)} ${rs[t]!.period} [${m.kind}] "${m.name.slice(0, 80)}" (${m.values.slice(0, 2).join("/")}) ~${best.toFixed(2)} "${txt.slice(0, 170)}"`);
    }
  }
}
