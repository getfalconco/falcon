/**
 * Reads the downloaded releases of the main sample and applies the flagging
 * rule. Local files only. Usage: 05-extract.ts <list> <shard> <shards>
 * Writes cache/panel/<cik>.json.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CACHE, writeAtomic } from "./lib/net.ts";
import { judge, readCiks, iso } from "./lib/study.ts";
import { sameMetric } from "./lib/flag.ts";
const [list, shard, shards] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
for (const [i, cik] of readCiks(list).entries()) {
  if (i % shards !== shard) continue;
  const path = join(CACHE, "panel", `${cik}.json`);
  if (existsSync(path)) continue;
  const j = await judge(cik, true);
  if (!j) continue;
  const releases = j.judged.map(({ t, release: r, result }) => ({
    accession: r.accession, period: r.period, accepted: iso(r.accepted), ticker: r.ticker, sic: r.sic, exhibit: r.exhibits[0]?.filename ?? "", unreadable: r.unreadable,
    status: result.status, tracked: result.tracked.length, metrics: r.metrics.length, renamed: result.renamed.length, seasonal: result.seasonal.length, sold: result.sold.length, moved: result.moved.length, reshaped: result.reshaped.length,
    flags: result.flags.map((f) => {
      const old = t >= 5 ? j.releases[t - 5]!.metrics.find((x) => sameMetric(f.metric.key, x.key)) : undefined;
      const gap = t >= 5 ? (Date.parse(j.releases[t - 1]!.period) - Date.parse(j.releases[t - 5]!.period)) / 86_400_000 : 0;
      return { name: f.metric.name.slice(0, 200), key: f.metric.key, kind: f.metric.kind, seen: f.seen, last: f.lastValues[0] ?? null, yearBefore: Math.abs(gap - 365) < 30 ? (old?.values[0] ?? null) : null, previous: j.releases[t - 1]!.accession };
    }),
  }));
  writeAtomic(path, JSON.stringify({ cik, name: j.company.name, sic: j.company.sic, tickers: j.company.tickers, exchanges: j.company.exchanges, releases }));
}
console.log(`shard ${shard} done`);
