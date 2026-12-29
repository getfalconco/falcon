/**
 * The check of debt alone: 40 companies whose newest sheet has debts of several kinds, by the words of its lines and
 * not by the debt we make of them. "draw" writes them before any figure is looked at. "read" prints for each our debt
 * and every line of the sheet below the assets as SEC's page shows it, also those of parties and parts; somebody
 * adds up what is borrowed and writes the verdict.
 *
 * Run: node --import tsx research/financials/debt.mts draw <folder with statements> <pack.json> <seed> <file to write> [earlier draws, whose companies are left out]
 *      node --import tsx research/financials/debt.mts read <financials.bin> <draw.json> <folder for SEC's pages>
 */
import fs from "node:fs";
import path from "node:path";
import { readFinancials } from "../../apps/web/lib/falcon/financials.ts";
import { isLender, readLines, type Sheet } from "../../packages/data-jobs/src/balance.ts";
import { get } from "../../packages/data-jobs/src/sec-list.ts";

type Drawn = { kind: string; cik: number; ticker: string; name: string; accession: string; form: string; end: string };
const KINDS: ReadonlyArray<readonly [string, RegExp]> = [
  ["interest-bearing", /interest[- ]bearing/i],
  ["sold income and financing", /future (?:royalt|revenue|receipt)|financ(?:ing|ial) (?:obligation|liabilit|arrangement)|other financial liab/i],
  ["receivables, equipment, stock", /securitiz|receivables? (?:facility|financing|credit)|equipment (?:loan|note|financ)|floor ?plan|inventory (?:loan|financ)|insurance (?:loan|financ)/i],
  ["related parties", /(?:loan|note|borrowing|debt|advance).*(?:related part|director|shareholder|stockholder|affiliate|sponsor|parent)/i],
  ["convertible", /convertible (?:senior |subordinated |promissory )*(?:note|debt|debenture|bond|loan)/i],
  ["banks", /bank (?:loan|borrowing)|credit facilit|lines? of credit|revolv|overdraft|mortgage/i],
  ["notes, bonds and other debt", /debt|notes? payable|senior notes|bonds?\b|commercial paper|debenture|borrowing|\bloans?\b/i],
  ["no such line", /(?:)/],
];

const [mode, ...args] = process.argv.slice(2);
if (mode === "draw") {
  const [statements, packFile, seed, out, ...earlier] = args as [string, string, string, string, ...string[]];
  const pack = (JSON.parse(fs.readFileSync(packFile, "utf8")) as { companies: { cik: number[]; ticker: string[]; name: string[] } }).companies;
  const place = new Map(pack.cik.map((c, i) => [c, i]));
  const before = new Set(earlier.flatMap((f) => (JSON.parse(fs.readFileSync(f, "utf8")) as { companies: Array<{ cik: number }> }).companies.map((c) => c.cik)));
  const newest = new Map<number, Sheet>();
  for (const f of fs.readdirSync(statements).filter((f) => f >= "2026q1").sort())
    for (const s of readLines<Sheet>(path.join(statements, f))) if (place.has(s.cik) && !before.has(s.cik) && !isLender(s.sic) && s.lines.length > 8 && !((newest.get(s.cik)?.end ?? "") > s.end)) newest.set(s.cik, s);
  const groups = new Map<string, Sheet[]>(KINDS.map(([k]) => [k, []]));
  for (const s of [...newest.values()].sort((a, b) => a.cik - b.cik)) {
    const owed = s.lines.slice(s.lines.findIndex(([t]) => t === "Assets") + 1).filter(([, l, v]) => v && !/receivable from|notes? receivable|securities/i.test(l));
    groups.get(KINDS.find(([k, words]) => k === "no such line" || owed.some(([, l]) => words.test(l)))![0])!.push(s);
  }
  const sizes = Object.fromEntries([...groups].map(([k, g]) => [k, g.length]));
  let state = Number(seed) >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Five of each kind; what a small kind lacks comes from the next one.
  let short = 0;
  const companies = [...groups].flatMap(([kind, from]) => {
    const n = Math.min(5 + short, from.length);
    short = 5 + short - n;
    return Array.from({ length: n }, () => from.splice(Math.floor(random() * from.length), 1)[0]!).map((s): Drawn => ({ kind, cik: s.cik, ticker: pack.ticker[place.get(s.cik)!]!, name: pack.name[place.get(s.cik)!]!, accession: s.accession, form: s.form, end: s.end }));
  });
  fs.writeFileSync(out, `${JSON.stringify({ seed: Number(seed), drawnFrom: sizes, companies }, null, 1)}\n`);
} else {
  const [file, drawFile, folder] = args as [string, string, string];
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  fs.mkdirSync(folder, { recursive: true });
  for (const c of (JSON.parse(fs.readFileSync(drawFile, "utf8")) as { companies: Drawn[] }).companies) {
    const all = await readFinancials(file, c.cik);
    const ours = all?.rows.find((r) => r.figure === "debt" && r.url.includes(c.accession));
    console.log(`\n## ${c.kind} | ${c.ticker} ${c.name} | ${c.form} ${c.end} | ours ${ours?.value ?? "unknown"} | https://www.sec.gov/Archives/edgar/data/${c.cik}/${c.accession.replaceAll("-", "")}/${c.accession}-index.htm`);
    for (let n = 2; n <= 8; n++) {
      const at = path.join(folder, `${c.accession}-R${n}.htm`);
      if (!fs.existsSync(at)) fs.writeFileSync(at, (await get(`https://www.sec.gov/Archives/edgar/data/${c.cik}/${c.accession.replaceAll("-", "")}/R${n}.htm`)) ?? "");
      const html = fs.readFileSync(at, "utf8");
      const title = text(/<th class="tl"[^>]*>([\s\S]*?)<\/th>/.exec(html)?.[1] ?? "");
      if (!/balance sheet|financial (?:position|condition)|assets/i.test(title) || /parenthetical/i.test(title)) continue;
      console.log(title, "|", [...html.matchAll(/<th class="th"[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]!)).join(" / "));
      let below = false;
      for (const [, row] of html.matchAll(/<tr class="[^"]*">([\s\S]*?)<\/tr>/g)) {
        const label = text(/<td class="pl[^>]*>([\s\S]*?)<\/td>/.exec(row!)?.[1] ?? "");
        const first = text(/<td class="(?:nump|num|text)"[^>]*>([\s\S]*?)<\/td>/.exec(row!)?.[1] ?? "");
        if (below && !/^(?:common|additional paid|treasury|retained|accumulated)/i.test(label)) console.log(`  ${label.slice(0, 130)} | ${first}`);
        if (/total assets|^assets, total/i.test(label)) below = true;
      }
      break;
    }
  }
}
