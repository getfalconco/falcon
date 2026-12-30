/** Finds the 10-Q or 10-K for the same quarter as a release and prints matching blocks. Usage: 10q-grep.ts <cik> <accession of release> <regex> */
import { loadCompany, documents, indexUrl } from "./lib/company.ts";
import { cachedText } from "./lib/net.ts";
import { parseHtml } from "./lib/html.ts";
const [cik, acc, re] = process.argv.slice(2);
const c = (await loadCompany(Number(cik)))!;
const f = c.filings.find((x) => x.accession === acc)!;
const q = c.filings.filter((x) => /^10-[QK]$/.test(x.form) && x.report < f.filed);
for (const x of [q.filter((y) => y.filed < f.filed).at(-1), q.find((y) => y.filed >= f.filed)]) {
  if (!x) { console.log("none"); continue; }
  const t = await cachedText(`periodic/${x.accession}.txt.gz`, `https://www.sec.gov/Archives/edgar/data/${cik}/${x.accession}.txt`);
  console.log(`== ${x.form} for ${x.report} filed ${x.filed} (release ${f.filed}) ${indexUrl(Number(cik), x.accession)}`);
  const R = new RegExp(re!, "i");
  let n = 0;
  for (const b of parseHtml(documents(t)[0]?.body ?? "").blocks) { const s = b.kind === "row" ? `[row] {${b.section}} ${b.label} | ${b.cells.join(" | ")}` : `[text] ${b.text}`; if (R.test(s) && n++ < 8) console.log("  ", s.slice(0, 240)); }
}
