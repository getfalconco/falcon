import { loadCompany, documents, filingText } from "./lib/company.ts";
import { exhibitsOf } from "./lib/releases.ts";
import { parseHtml } from "./lib/html.ts";
// cik accession regex : matching blocks of the exhibits
const [cik, acc, re] = process.argv.slice(2);
const t = await filingText(Number(cik), acc!);
console.log(documents(t).map((d) => `${d.type}:${d.filename}`).join(" "));
const R = new RegExp(re!, "i");
for (const d of exhibitsOf(t)) for (const b of parseHtml(d.body).blocks) {
  const s = b.kind === "row" ? `[row t${b.table}] {${b.section}} ${b.label} | ${b.cells.join(" | ")}` : `[${b.bullet ? "bullet" : "text"}] ${b.text}`;
  if (R.test(s)) console.log(" ", s.slice(0, 400));
}
