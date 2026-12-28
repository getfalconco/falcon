/** Evidence for one flagged case: the metric's history and what the current release still says. Usage: view-case.ts <cik> <accession> [extra regex] */
import { judge } from "./lib/study.ts";
import { sameMetric } from "./lib/flag.ts";
import { blockText } from "./lib/metrics.ts";
const [cik, acc, extra] = process.argv.slice(2);
const j = (await judge(Number(cik), true))!;
const t = j.releases.findIndex((r) => r.accession === acc);
const now = j.releases[t]!, prev = j.releases[t - 1]!;
console.log(`## ${j.company.name} (${j.company.sicDescription}) ${now.period} ${now.accepted} chars ${prev.parsed.chars} -> ${now.parsed.chars} tables ${prev.parsed.tables.length} -> ${now.parsed.tables.length} exhibits ${prev.exhibits.map((e) => e.type)} -> ${now.exhibits.map((e) => e.type)} | next: ${j.releases[t + 1]?.period ?? "-"}`);
for (const f of j.judged[t]!.result.flags) {
  const m = f.metric;
  const row = prev.metrics.find((x) => sameMetric(x.key, m.key));
  console.log(`- "${m.name}" key[${m.key.join(" ")}] {${row?.row?.section ?? ""}} prev cells: ${row?.row?.cells.slice(0, 10).join(" ") ?? m.values.join("/")} | presence ${j.flat.slice(t - 8, t + 4).map((r) => (r.metrics.some((x) => sameMetric(x.key, m.key)) ? "1" : "0")).join("")}`);
  const words = m.key.filter((w) => w.length > 3).slice(0, 4);
  const re = new RegExp(`\\b(${[...words, ...(extra ? [extra] : [])].join("|")})`, "i");
  let k = 0;
  for (const b of now.parsed.blocks) { const s = blockText(b); if (re.test(s) && k++ < 7) console.log(`     now: ${(b.kind === "row" ? "[row] " : "") + s.slice(0, 190)}${b.kind === "row" ? " | " + b.cells.slice(0, 5).join(" ") : ""}`); }
}
const exits = now.parsed.blocks.filter((b) => b.kind === "text" && /\b(no longer|discontinu|replac(ed|es|ing)|change in (reporting|presentation)|begin(ning)? (this|with) (the )?(first|second|third|fourth)|recast|re-?segment|divest|sold (our|its|the)|sale of)/i.test(b.text)).slice(0, 6);
for (const b of exits) console.log(`   context: ${blockText(b).slice(0, 260)}`);
