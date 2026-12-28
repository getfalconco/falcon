// Draws the filings to judge by hand, from the output of `collect events --dropped`.
//   node sample.mjs <events.ndjson> <seed> <out-prefix> [csv whose accessions are left out ...]
// Writes <out-prefix>-events.csv (50 of strong, medium and earnings), <out-prefix>-dropped.csv (50)
// and <out-prefix>-unsorted.csv (20), with empty label columns.
// Round 1: seed 20261226, without seen-while-writing.csv. Round 2: seed 20261227, without that and the round 1 files.
import fs from "node:fs";
const [file, seed, out, ...skip] = process.argv.slice(2);
const rows = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
const seen = new Set(skip.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/\d{10}-\d{2}-\d{6}/g)].map((m) => m[0])));
// mulberry32: the same seed gives the same order everywhere.
let a = Number(seed) >>> 0;
const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const draw = (pool, n) => { const p = pool.filter((r) => !seen.has(r.accession)).sort((x, y) => (x.accession < y.accession ? -1 : 1)); for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; } console.log(`pool ${p.length}`); return p.slice(0, n); };
const cell = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
const save = (name, head, list) => fs.writeFileSync(`${out}-${name}.csv`, [head, ...list].map((r) => r.map(cell).join(",")).join("\n") + "\n");
const events = rows.filter((r) => r.kind === "filing-event").map((r) => r.data);
const ev = (r) => [r.accession, r.ticker, r.form, r.items.join(" "), r.type, r.strength, r.rule, r.happened.date ?? "", r.acceptedAt, r.fresh, r.url, "", "", "", ""];
const EV = ["accession", "ticker", "form", "items", "type", "strength", "rule", "happened", "accepted", "fresh", "url", "type_right", "times_right", "important", "reason"];
save("events", EV, draw(events.filter((e) => e.strength !== "unsorted"), 50).map(ev));
save("dropped", ["accession", "ticker", "form", "items", "accepted", "drop_reason", "url", "should_keep", "reason"], draw(rows.filter((r) => r.kind === "filing-dropped").map((r) => r.data), 50).map((r) => [r.accession, r.ticker, r.form, r.items.join(" "), r.acceptedAt, r.reason, r.url, "", ""]));
save("unsorted", EV, draw(events.filter((e) => e.strength === "unsorted"), 20).map(ev));
