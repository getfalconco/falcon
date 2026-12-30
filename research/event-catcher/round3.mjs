// Round 3: the rules that were live on 28 Dec 2026 (old, 42a162ebdf0a) against the changed ones (new, 5cb1ee966dc3), on the same filings of 1 to 8 Dec 2026.
//   node round3.mjs     (these new rules were changed again after this round and came into use after round 4: 0997a3defac5)
// round3-labels.csv was written from the filing text before round3-verdicts.csv existed. One labeller.
// Kept = strong, medium or earnings. Unsorted and dropped = not kept. group "kept" and "dropped" are the draw (seed 20261228, 50 + 50 by the
// old rules); "changed" = yes marks every filing of the 2,195 whose type or strength the new rules change.
import fs from "node:fs";

const csv = (f) => {
  const rows = fs.readFileSync(new URL(f, import.meta.url), "utf8").trim().split("\n")
    .map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')));
  return rows.slice(1).map((r) => Object.fromEntries(rows[0].map((h, i) => [h, r[i]])));
};
const labels = new Map(csv("round3-labels.csv").map((r) => [r.accession, r]));
const all = csv("round3-verdicts.csv").map((v) => ({ ...labels.get(v.accession), ...v }));
const kept = (s) => ["strong", "medium", "earnings"].includes(s);

function count(name, rows) {
  const important = rows.filter((r) => r.should_keep === "yes").length;
  console.log(`\n${name}: ${rows.length} filings, ${important} of them important`);
  for (const v of ["old", "new"]) {
    const k = rows.filter((r) => kept(r[v + "_strength"]));
    const right = k.filter((r) => r.should_keep === "yes").length;
    const type = k.filter((r) => r.true_type.split(";").includes(r[v + "_type"])).length;
    const missed = rows.filter((r) => r.should_keep === "yes" && !kept(r[v + "_strength"]));
    console.log(`  ${v}: kept ${k.length}, kept and right ${right}, kept and wrong ${k.length - right}, right type ${type} of ${k.length}, missed ${missed.length} (${missed.filter((r) => r[v + "_strength"] === "unsorted").length} of them unsorted)`);
  }
}
count("Draw", all.filter((r) => r.group !== "changed only"));
count("  Draw, kept by the old rules", all.filter((r) => r.group === "kept"));
count("  Draw, dropped by the old rules", all.filter((r) => r.group === "dropped"));
count("Every filing the two versions judge differently", all.filter((r) => r.changed === "yes"));
if (process.argv[2] === "list") for (const r of all) {
  const flag = ["old", "new"].map((v) => { const k = kept(r[v + "_strength"]); return k ? (r.should_keep === "yes" ? "ok" : "WRONG") + (r.true_type.split(";").includes(r[v + "_type"]) ? "" : "+TYPE") : r.should_keep === "yes" ? "MISSED" : "ok"; });
  console.log([r.group, r.changed, r.ticker, r.form, flag.join(" => "), `${r.old_strength} ${r.old_type} => ${r.new_strength} ${r.new_type}`, `true: ${r.true_type}`, r.reason].join(" | "));
}
