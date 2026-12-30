// Every number of packages/collectors/EVENTS.md.
//   node summary.mjs <filings.ndjson> <events.ndjson>      counts, and fresh per day
//   node summary.mjs                                       shares from the judged CSVs in this folder
import fs from "node:fs";
const read = (f) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
const count = (xs, key) => { const o = {}; for (const x of xs) { const k = key(x); o[k] = (o[k] ?? 0) + 1; } return Object.fromEntries(Object.entries(o).sort()); };
const day = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
const [filings, events] = process.argv.slice(2);
if (filings && events) {
  const fin = read(filings).filter((r) => r.kind === "filing").map((r) => r.data);
  const rows = read(events);
  const ev = rows.filter((r) => r.kind === "filing-event").map((r) => r.data);
  const drop = rows.filter((r) => r.kind === "filing-dropped").map((r) => r.data);
  const core = ev.filter((e) => e.strength === "strong" || e.strength === "medium");
  console.log("filings in", fin.length, "| amended", fin.filter((f) => f.form.endsWith("/A")).length, "| late notices", [...ev, ...drop].filter((e) => e.form.startsWith("NT")).length);
  console.log("by strength", count(ev, (e) => e.strength), "| dropped", drop.length, "| amended kept", ev.filter((e) => e.amendment && e.strength !== "unsorted").length);
  console.log("news, strong and medium", count(core, (e) => e.news.status));
  console.log("price null, strong and medium", core.filter((e) => !e.price).length, "| no normal move", core.filter((e) => e.price && e.price.normalMove === null).length);
  console.log("size, strong and medium", count(core, (e) => e.size.group), "| event date missing", count(ev, (e) => String(e.happened.date === null)));
  console.log("types", count(ev, (e) => `${e.strength} ${e.type}`));
  console.log("dropped because", count(drop, (d) => d.reason.replace(/^Routine:.*/, "Routine items")));
  const days = [...new Set([...fin.map((f) => f.publishedAt), ...ev.map((e) => e.acceptedAt)].map(day))].sort();
  console.log("day         in  strong+medium  earnings  unsorted  fresh");
  for (const d of days) {
    const e = ev.filter((x) => day(x.acceptedAt) === d);
    const n = (s) => e.filter((x) => s.includes(x.strength)).length;
    console.log(d, String(fin.filter((f) => day(f.publishedAt) === d).length).padStart(4), String(n(["strong", "medium"])).padStart(10), String(n(["earnings"])).padStart(12), String(n(["unsorted"])).padStart(9), String(e.filter((x) => x.fresh).length).padStart(8));
  }
  console.log("fresh", ev.filter((e) => e.fresh).length, count(ev.filter((e) => e.fresh), (e) => e.type));
}
/** CSV with quoted cells. */
const csv = (f) => {
  const [head, ...body] = fs.readFileSync(new URL(f, import.meta.url), "utf8").trim().split("\n").map((line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replace(/""/g, '"')));
  return body.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] ?? ""])));
};
for (const round of [1, 2]) {
  for (const kind of ["events", "dropped", "unsorted"]) {
    const f = `round${round}-${kind}.csv`;
    if (!fs.existsSync(new URL(f, import.meta.url))) continue;
    const r = csv(f);
    const yes = (k, rows = r) => `${rows.filter((x) => x[k] === "yes").length} of ${rows.length}`;
    const blank = r.filter((x) => (kind === "dropped" ? x.should_keep : x.important) === "").length;
    if (kind === "dropped") console.log(f, "should have been kept", yes("should_keep"), blank ? `BLANK ${blank}` : "");
    else console.log(f, "type right", yes("type_right"), "| times right", yes("times_right"), "| important", yes("important"), kind === "events" ? `| strong ${yes("important", r.filter((x) => x.strength === "strong"))}, medium ${yes("important", r.filter((x) => x.strength === "medium"))}, earnings ${yes("important", r.filter((x) => x.strength === "earnings"))}` : "", blank ? `BLANK ${blank}` : "");
  }
}
