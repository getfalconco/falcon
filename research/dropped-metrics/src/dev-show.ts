import { loadCompany } from "./lib/company.ts";
import { releasesOf } from "./lib/releases.ts";
const [cik, nth] = process.argv.slice(2).map(Number);
const c = (await loadCompany(cik!))!;
const t0 = Date.now();
const rs = await releasesOf(c, { offline: true });
console.log(c.name, rs.length, "releases", Date.now() - t0, "ms");
for (const [i, r] of rs.entries()) console.log(i, r.period, r.accepted, r.ticker, r.exhibits.map((e) => `${e.type}:${e.chars}/${e.images}`).join(" "), "tables", r.parsed.tables.length, "metrics", r.metrics.length, r.unreadable);
if (nth !== undefined && !Number.isNaN(nth)) for (const m of rs[nth]!.metrics) console.log(`  [${m.kind}/${m.via}] ${m.name}  => ${m.key.join(" ")} :: ${m.values.slice(0, 4).join(", ")}`);
