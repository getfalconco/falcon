/**
 * Compares the financials file with the filings themselves. For each drawn company it opens the statements of its last
 * yearly and last quarterly report as SEC shows them (the "R" pages) and looks for each figure by the words of its
 * line. It knows nothing of the tags or rules that made the file. Where the two differ, somebody looks at the filing
 * and writes the verdict into the verdicts file: "right", "wrong" or "unknown" (the filing has it, the file does not).
 *
 * Run: node --import tsx research/financials/check.mts <financials.bin> <draw.json> <folder for SEC's pages> [verdicts.json]
 */
import fs from "node:fs";
import path from "node:path";
import { known, readFinancials, type Figure, type Row } from "../../apps/web/lib/falcon/financials.ts";
import { get } from "../../packages/data-jobs/src/sec-list.ts";

type Drawn = { group: string; cik: number; ticker: string; name: string; year: string; quarter: string | null };
type Verdict = "right" | "wrong" | "unknown";
const [file, drawFile, folder, verdictFile] = process.argv.slice(2) as [string, string, string, string | undefined];
const { companies } = JSON.parse(fs.readFileSync(drawFile, "utf8")) as { companies: Drawn[] };
const verdicts: Record<string, [Verdict, string]> = verdictFile && fs.existsSync(verdictFile) ? JSON.parse(fs.readFileSync(verdictFile, "utf8")) : {};
fs.mkdirSync(folder, { recursive: true });

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/\s+/g, " ").trim();
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

type Line = { label: string; money: number | null; plain: number | null };
type Page = { title: string; day: string; months: number; lines: Line[] };
/** A page's column for the newest period: the shortest one of a quarter or the longest one, as asked. */
function pageOf(html: string, want: (months: number[]) => number): Page | null {
  const title = text(/<th class="tl"[^>]*>([\s\S]*?)<\/th>/.exec(html)?.[1] ?? "");
  const heads = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1]!.matchAll(/<th class="th"([^>]*)>([\s\S]*?)<\/th>/g)].map((h) => ({ span: Number(/colspan="(\d+)"/.exec(h[1]!)?.[1] ?? 1), text: text(h[2]!) }))).filter((h) => h.length);
  if (!title || !heads.length) return null;
  const spans = heads.length > 1 && /Months? Ended/i.test(heads[0]!.map((h) => h.text).join()) ? heads[0]!.flatMap((h) => Array<string>(h.span).fill(h.text)) : [];
  const days = (spans.length ? heads[1]! : heads[0]!).map((h) => {
    const d = /([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})/.exec(h.text);
    return d ? `${d[3]}-${String(MONTHS.indexOf(d[1]!.toLowerCase()) + 1).padStart(2, "0")}-${d[2]!.padStart(2, "0")}` : "";
  });
  const length = days.map((_, i) => Number(/(\d+) Months?/i.exec(spans[i] ?? "")?.[1] ?? 0));
  const last = days.reduce((m, d) => (d > m ? d : m), "");
  const places = days.flatMap((d, i) => (d === last ? [i] : []));
  const months = want(places.map((i) => length[i]!));
  const place = places.find((i) => length[i] === months) ?? 0;
  const scale = /\$ in billions|^(?!.*\$ in).*in billions/i.test(title) ? 1e9 : /[^a-z]in millions/i.test(title.replace(/shares in \w+/i, "")) ? 1e6 : /[^a-z]in thousands/i.test(title.replace(/shares in \w+/i, "")) ? 1e3 : 1;
  const lines: Line[] = [];
  for (const [, row] of html.matchAll(/<tr class="[^"]*">([\s\S]*?)<\/tr>/g)) {
    const label = text(/<td class="pl[^>]*>([\s\S]*?)<\/td>/.exec(row!)?.[1] ?? "");
    if (/\[Member\]/.test(label) || /Member'/.test(row!)) break;
    const cell = [...row!.matchAll(/<td class="(nump|num|text)"[^>]*>([\s\S]*?)<\/td>/g)][place];
    const digits = cell && cell[1] !== "text" ? text(cell[2]!).replace(/\[\d+\]/g, "").replace(/[^\d.]/g, "") : "";
    const n = digits === "" ? null : Number(digits) * (cell![1] === "num" ? -1 : 1);
    if (label) lines.push({ label, money: n === null ? null : n * scale, plain: n });
  }
  return { title, day: last, months, lines };
}

const low = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\([^)]*\b(?:note|in )[^)]*\)/g, " ").replace(/\s+/g, " ").trim();
const has = (l: Line) => l.money !== null;
type Found = { value: number | null; label: string; more: string[] };
const nothing: Found = { value: null, label: "", more: [] };
const say = (l: Line | undefined, all: Line[] = [], field: "money" | "plain" = "money"): Found => (l ? { value: l[field], label: l.label, more: all.map((x) => `${x.label}: ${x[field]}`) } : { ...nothing, more: all.map((x) => `${x.label}: ${x[field]}`) });

function byWords(is: Page | null, cf: Page | null, bs: Page | null): Partial<Record<Figure, Found>> {
  const rows = (p: Page | null, yes: RegExp, no = /^$/) => (p?.lines ?? []).filter((l) => has(l) && yes.test(low(l.label)) && !no.test(low(l.label)));
  const sales = rows(is, /revenue|sales|turnover/, /cost|expense|tax|marketing|before|gain|proceeds|other income|percent|% of|excluding|loss/);
  const total = sales.filter((l) => /^total/.test(low(l.label)));
  const net = rows(is, /^(?:consolidated )?(?:net )?(?:\(?(?:loss|income|earnings|profit)\)?)|^\(?loss\)?|attributable to|^net /, /before|per (?:ordinary |common |basic |diluted )*(?:share|unit)|non-?controlling|minority|comprehensive|other|operations?\b(?!.*attrib)|tax|interest|revenue|sales|discontinued|preferred|dividend|cash|gross|operating|finance|investment|participating|weighted/);
  const own = net.filter((l) => /attributable to|available to|applicable to|common/.test(low(l.label)));
  const whole = rows(bs, /equity|deficit|capital/, /liabilities|paid|total assets|non-?controlling|redeemable|securities|investment|method|accumulated|capital lease|working/).filter((l) => /^total|equity attributable|^(?:share|stock)holders'? ?'?s? ?\(?(?:equity|deficit)/.test(low(l.label)));
  const theirs = rows(bs, /^(?:total )?(?:non-?controlling|minority) interests?/);
  const property = rows(cf, /(?:purchase|acquisition|addition|payment|expenditure|invest|acquir|capital).*(?:property|equipment|plant|fixed assets|vessel|capital expenditure)|^capital (?:expenditures?|spending|investments?)|^(?:property|equipment)/, /proceed|sale|dispos|amorti|incurred|accrued|payable|non-?cash|deposit|loan|depreciation|impairment|gain|loss|obtained|exchange|change|unpaid|financed/);
  const debts = (bs?.lines ?? []).slice((bs?.lines ?? []).findIndex((l) => /^total assets/.test(low(l.label))) + 1).filter((l) => has(l) && /debt|borrowing|loan|notes?\b|bond|debenture|mortgage|commercial paper|credit facilit|line of credit|lines of credit|revolv|current maturities/.test(low(l.label)) && !/receivable|^total (?:current )?liabilities|equity|warrant|derivative|accrued interest/.test(low(l.label)));
  const cash = rows(bs, /^(?:total )?cash/, /restricted|flow|surrender/);
  const spent = property.length ? { ...property[0]!, money: Math.abs(property[0]!.money!) } : undefined;
  return {
    revenue: say(total.at(-1) ?? sales[0], sales),
    grossProfit: say(rows(is, /^(?:total )?gross (?:profit|margin|\(?loss|income|earnings)/)[0]),
    operatingIncome: say(rows(is, /^(?:total )?(?:net )?\(?(?:operating \(?(?:income|profit|loss|earnings)|(?:income|loss|profit|earnings)\)?[ /(]*(?:income|loss|profit)?\)? ?from (?:continuing )?operat|results? from operat|earnings from operat)/, /before|per |discontinued|tax/)[0]),
    netIncome: say(own[0] ?? net[0], net),
    eps: say((is?.lines ?? []).filter((l) => has(l) && /dilut/.test(low(l.label)) && !/in shares/i.test(l.label) && !/weighted|average|number of|shares outstanding|effect|share count|\(in shares\)|adjust/.test(low(l.label)) && Math.abs(l.plain!) < 100_000).at(-1), [], "plain"),
    operatingCash: say(rows(cf, /(?:net )?cash.*operating activities|cash.*operations|operating activities.*net|net operating cash/, /adjust|before|continuing|discontinued/).at(-1)),
    capitalSpending: say(spent, property),
    cash: say(cash[0], cash),
    // A sheet without any such line: none.
    debt: say(bs ? { label: debts.map((d) => d.label).join(" + "), money: debts.reduce((n, d) => n + d.money!, 0), plain: null } : undefined, debts),
    equity: say(whole.find((l) => theirs.length > 0 && !/^total equity$|^total (?:stockholders|shareholders)' equity and/.test(low(l.label))) ?? whole[0], whole.concat(theirs)),
  };
}

const page = async (cik: number, accession: string, n: number): Promise<string | null> => {
  const at = path.join(folder, `${accession}-R${n}.htm`);
  if (fs.existsSync(at)) return fs.readFileSync(at, "utf8") || null;
  let html: string | null;
  try {
    html = await get(`https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-", "")}/R${n}.htm`);
  } catch (err) {
    // SEC's own trouble with one page: named above the table and not kept, so that the next run asks again.
    if (!(err instanceof Error && err.message.startsWith("HTTP 5"))) throw err;
    lines.push(`NOT GIVEN | ${err.message}`);
    return null;
  }
  fs.writeFileSync(at, html ?? "");
  return html;
};

const FIGURES: Figure[] = ["revenue", "grossProfit", "operatingIncome", "netIncome", "eps", "operatingCash", "capitalSpending", "freeCash", "cash", "debt", "equity", "shares"];
const tally: Record<string, Record<Verdict | "none", number>> = {};
const lines: string[] = [];
for (const c of companies) {
  const all = await readFinancials(file, c.cik);
  for (const [kind, accession] of [["year", c.year], ["quarter", c.quarter]] as const) {
    if (!accession) continue;
    const pages: string[] = [];
    for (let n = 1; n <= 10; n++) {
      const html = await page(c.cik, accession, n);
      if (html) pages.push(html);
    }
    const first = (yes: RegExp, no: RegExp, want: (m: number[]) => number) => pages.slice(1).map((h) => pageOf(h, want)).find((p) => p && yes.test(p.title) && !no.test(p.title) && p.lines.filter(has).length > 4) ?? null;
    const [short, long] = [(m: number[]) => Math.min(...m), (m: number[]) => Math.max(...m)];
    const is = first(/operations|income|earnings|loss|profit/i, /parenthetical|balance|financial (?:position|condition)|cash flow|equity|changes/i, kind === "year" ? long : short);
    const cf = first(/cash flow/i, /parenthetical/i, long);
    const bs = first(/balance sheet|financial (?:position|condition)|assets/i, /parenthetical/i, short);
    const found = byWords(is, cf, bs);
    const cover = pages[0] ? [...pages[0].matchAll(/<tr class="[^"]*">([\s\S]*?)<\/tr>/g)].filter((r) => /EntityCommonStockSharesOutstanding/.test(r[1]!)).flatMap((r) => [...r[1]!.matchAll(/<td class="nump"[^>]*>([\s\S]*?)<\/td>/g)].map((x) => Number(text(x[1]!).replace(/[^\d.]/g, "")))) : [];
    const coverScale = /shares in Millions/i.test(pages[0] ?? "") ? 1e6 : /shares in Thousands/i.test(pages[0] ?? "") ? 1e3 : 1;
    found.shares = cover.length === 1 ? { value: cover[0]! * coverScale, label: "cover", more: [] } : { ...nothing, more: cover.map(String) };
    found.freeCash = found.operatingCash?.value != null && found.capitalSpending?.value != null ? { value: found.operatingCash.value - found.capitalSpending.value, label: "the two above", more: [] } : nothing;
    const ours = (f: Figure): Row | null => {
      const from = (all?.rows ?? []).filter((r) => r.figure === f && r.url.includes(accession));
      const months = f === "cash" || f === "debt" || f === "equity" || f === "shares" ? 0 : kind === "year" ? 12 : f === "operatingCash" || f === "capitalSpending" || f === "freeCash" ? (cf?.months ?? 3) : 3;
      const end = all?.reports.find((r) => r.url.includes(accession))?.end;
      return known(from, f, months as Row["months"]).filter((r) => f === "shares" || r.end === end).at(-1) ?? null;
    };
    for (const f of FIGURES) {
      const [row, there] = [ours(f), found[f] ?? nothing];
      const close = row && there.value !== null && Math.abs(row.value - there.value) <= (f === "eps" ? 0.0051 : Math.max(1, Math.abs(there.value) * 1e-6));
      const key = `${c.ticker} ${kind} ${f}`;
      const byRule = !row && all !== null && all.kind !== "company" && ["revenue", "grossProfit", "operatingIncome", "cash", "debt"].includes(f);
      const auto = close ? "right" : byRule || (!row && there.value === null) ? "none" : null;
      const said = verdicts[key]?.[0] ?? auto;
      const group = (tally[f] ??= { right: 0, wrong: 0, unknown: 0, none: 0 });
      if (said) group[said]++;
      if (!said || (verdicts[key] && said !== "right"))
        lines.push(`${said ?? "LOOK"} | ${c.group} | ${key} | ours ${row ? `${row.value} (${row.tag})` : "none"} | there ${there.value} (${there.label}) | ${there.more.slice(0, 7).join("; ")} | ${verdicts[key]?.[1] ?? ""} | https://www.sec.gov/Archives/edgar/data/${c.cik}/${accession.replaceAll("-", "")}/${accession}-index.htm`);
    }
  }
}
console.log(lines.join("\n"));
console.table(Object.fromEntries(FIGURES.map((f) => [f, { ...tally[f], open: lines.filter((l) => l.startsWith("LOOK") && l.includes(` ${f} |`)).length, "right of shown %": ((100 * tally[f]!.right) / Math.max(1, tally[f]!.right + tally[f]!.wrong)).toFixed(1) }])));
