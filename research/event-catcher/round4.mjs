// Round 4: the rules that were in use (old, 42a162ebdf0a) against the ones now in use (new, 0997a3defac5), on the same filings of 16 to 30 Nov 2026.
//   node round4.mjs [labels.csv] [verdicts.csv] [list]     (without paths: round4-labels.csv and round4-verdicts.csv beside this file)
// The new rules were frozen before any filing of this round was looked at. An independent labeller wrote round4-labels.csv from the filings
// without having seen the rules or their verdicts; "unsure" in the reason marks a doubtful label.
// Written down before any label existed: the new rules are taken only if both hold on the filings the two versions judge differently:
//   1. "kept or not": more filings better than worse, two-sided sign test p < 0.05.
//   2. "kept or not, and the type": not more filings worse than better.
// Kept = strong, medium or earnings. Unsorted and dropped = not kept. group "kept" and "dropped" are the draw (seed 20261230, 50 + 50 by the
// old rules); changed_drawn = yes marks 80 drawn at random (seed 20261231) of the 100 filings, out of 3,928, whose type or strength the new
// rules change.
import fs from "node:fs";
import path from "node:path";

const paths = process.argv.slice(2).filter((a) => a.endsWith(".csv"));
const [labelFile = path.join(import.meta.dirname, "round4-labels.csv"), verdictFile = path.join(import.meta.dirname, "round4-verdicts.csv")] = paths;
const csv = (f) => {
  const rows = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/)
    .map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"').trim()));
  return rows.slice(1).map((r) => Object.fromEntries(rows[0].map((h, i) => [h, r[i]])));
};
const labels = new Map(csv(labelFile).map((r) => [r.accession, r]));
const verdicts = csv(verdictFile);
const bad = verdicts.filter((v) => !["yes", "no"].includes(labels.get(v.accession)?.should_keep));
if (bad.length) console.log(`WARNING: ${bad.length} of ${verdicts.length} filings have no yes or no label and are left out: ${bad.slice(0, 10).map((v) => v.accession).join(", ")}${bad.length > 10 ? " ..." : ""}`);
const all = verdicts.filter((v) => !bad.includes(v)).map((v) => ({ ...labels.get(v.accession), ...v }));
const kept = (s) => ["strong", "medium", "earnings"].includes(s);
const types = (r) => (r.true_type ?? "").split(";").map((t) => t.trim());
const keepRight = (r, v) => kept(r[v + "_strength"]) === (r.should_keep === "yes");
/** Kept with the right type, or rightly not kept. */
const allRight = (r, v) => keepRight(r, v) && (r.should_keep === "no" || types(r).includes(r[v + "_type"]));

function count(name, rows) {
  console.log(`\n${name}: ${rows.length} filings, ${rows.filter((r) => r.should_keep === "yes").length} of them important`);
  for (const v of ["old", "new"]) {
    const k = rows.filter((r) => kept(r[v + "_strength"]));
    const right = k.filter((r) => r.should_keep === "yes").length;
    const type = k.filter((r) => types(r).includes(r[v + "_type"])).length;
    const missed = rows.filter((r) => r.should_keep === "yes" && !kept(r[v + "_strength"]));
    console.log(`  ${v}: kept ${k.length}, kept and right ${right}, kept and wrong ${k.length - right}, right type ${type} of ${k.length}, missed ${missed.length} (${missed.filter((r) => r[v + "_strength"] === "unsorted").length} of them unsorted)`);
  }
}
/** Two-sided sign test: how often chance alone gives a split at least this uneven. */
function signTest(name, rows, right) {
  const better = rows.filter((r) => right(r, "new") && !right(r, "old")).length, worse = rows.filter((r) => !right(r, "new") && right(r, "old")).length, n = better + worse;
  let c = 1, sum = 0;
  for (let i = 0; i <= Math.min(better, worse); i++) { sum += c; c = (c * (n - i)) / (i + 1); }
  const p = n ? Math.min(1, (2 * sum) / 2 ** n) : 1;
  console.log(`  ${name}: new better ${better}, new worse ${worse}, no difference ${rows.length - n}, p = ${p < 0.001 ? p.toExponential(1) : p.toFixed(3)}`);
}
count("Draw", all.filter((r) => r.group !== "changed only"));
count("  Draw, kept by the old rules", all.filter((r) => r.group === "kept"));
count("  Draw, dropped by the old rules", all.filter((r) => r.group === "dropped"));
const changed = all.filter((r) => r.changed_drawn === "yes");
count("Filings the two versions judge differently", changed);
console.log("\nSign test on them");
signTest("kept or not", changed, keepRight);
signTest("kept or not, and the type", changed, allRight);
if (process.argv.includes("list")) for (const r of all) {
  const flag = ["old", "new"].map((v) => (kept(r[v + "_strength"]) ? (r.should_keep === "yes" ? "ok" : "WRONG") + (types(r).includes(r[v + "_type"]) ? "" : "+TYPE") : r.should_keep === "yes" ? "MISSED" : "ok"));
  console.log([r.group, r.changed, r.accession, flag.join(" => "), `${r.old_strength} ${r.old_type} => ${r.new_strength} ${r.new_type}`, `true: ${r.true_type}`, r.reason].join(" | "));
}
