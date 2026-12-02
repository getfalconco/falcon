/**
 * Builds the Attention page's subject list (src/attention/subjects.generated.ts):
 *
 *   companies  today's S&P 500 (the backtester's sp500_today list), each
 *              mapped to its English Wikipedia article through Wikidata:
 *              the item whose SEC CIK (P5531) is the company's CIK (SEC's
 *              company_tickers.json) first, else the one item listing the
 *              ticker (P249) as a qualifier of a current NYSE, Nasdaq or Cboe
 *              listing (P414). Titles are never guessed from names: a ticker
 *              with no match, or several, is left out and printed.
 *              Group from the GICS sector (SEC SIC code, the Graph's map).
 *   topics     curated.ts, every title resolved through the Wikipedia API
 *              (redirects followed to the article; a missing title is
 *              dropped and printed).
 *
 *   pnpm --filter @falcon/engine run attention-subjects
 */

import fs from "node:fs";
import path from "node:path";
import { UNIVERSE_LISTS } from "../../backtest/src/universe-lists.ts";
import { COMPANY_TITLES, CURATED, groupForSector } from "../src/attention/curated.ts";
import type { Subject } from "../src/attention/subjects.ts";
import { WIKIMEDIA_USER_AGENT } from "../src/attention/wikimedia.ts";
import { ENGINE_ROOT, HOUR_MS, plainGet, secGet } from "../src/http.ts";
// @ts-expect-error plain .mjs without types (the Graph's SIC to GICS sector map)
import { sectorFor } from "../../../apps/web/scripts/sic-sectors.mjs";

const OUT = path.join(ENGINE_ROOT, "src", "attention", "subjects.generated.ts");
const SPARQL = "https://query.wikidata.org/sparql";
const EXCHANGES = ["Q13677", "Q82059", "Q846626"]; // NYSE, Nasdaq, Cboe
const UA_HEADERS = { "User-Agent": WIKIMEDIA_USER_AGENT, Accept: "application/sparql-results+json" };

type Binding = Record<string, { value: string } | undefined>;

async function sparql(query: string): Promise<Binding[]> {
  const body = await plainGet(`${SPARQL}?query=${encodeURIComponent(query)}`, { headers: UA_HEADERS, maxAgeMs: 24 * HOUR_MS, staleOk: true });
  return (JSON.parse(body) as { results: { bindings: Binding[] } }).results.bindings;
}

const qid = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);
const titleOf = (articleUrl: string) => decodeURIComponent(articleUrl.slice(articleUrl.indexOf("/wiki/") + 6));
const label = (title: string) => title.replace(/_/g, " ").replace(/\s*\([^)]*\)$/, "");
/** "Apple Inc." -> "Apple", "The J.M. Smucker Company" -> "J.M. Smucker": the article title without its legal form. Pure. */
const companyLabel = (title: string) =>
  label(title)
    .replace(/^The\s+/, "")
    .replace(/\s*&\s*Co\.?$/, "")
    .replace(/,?\s+(Inc\.?|Incorporated|Corporation|Company|Co\.|plc|PLC|N\.V\.|Ltd\.?|Limited|Holdings|S\.A\.)$/, "")
    .replace(/,?\s+(Inc\.?|Corporation|Company|Holdings)$/, "")
    .replace(/\s+(and|&)$/, "")
    .trim() || label(title);

type Article = { item: string; title: string };
type Resolved = { title: string; item: string | null; redirected: boolean };

/** Wikipedia titles -> the article each lands on (redirects followed), or null when missing. 50 a call. */
async function resolveTitles(titles: readonly string[]): Promise<Map<string, Resolved | null>> {
  const out = new Map<string, Resolved | null>();
  for (let i = 0; i < titles.length; i += 50) {
    const chunk = titles.slice(i, i + 50);
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=pageprops&ppprop=wikibase_item&titles=${encodeURIComponent(chunk.join("|"))}`;
    const body = JSON.parse(await plainGet(url, { headers: { "User-Agent": WIKIMEDIA_USER_AGENT }, maxAgeMs: 24 * HOUR_MS, staleOk: true })) as {
      query: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages: { title: string; missing?: boolean; invalid?: boolean; pageprops?: { wikibase_item?: string } }[];
      };
    };
    const norm = new Map((body.query.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((body.query.redirects ?? []).map((n) => [n.from, n.to]));
    const pages = new Map(body.query.pages.map((p) => [p.title, p]));
    for (const t of chunk) {
      const n = norm.get(t) ?? t;
      const final = redir.get(n) ?? n;
      const page = pages.get(final);
      out.set(t, !page || page.missing || page.invalid ? null : { title: final, item: page.pageprops?.wikibase_item ?? null, redirected: final !== n });
    }
  }
  return out;
}

async function main() {
  const sp = UNIVERSE_LISTS.sp500_today.tickers.split(" ").filter(Boolean).map((t) => t.toUpperCase().replace(/\./g, "-"));

  // SEC: ticker -> CIK.
  const secRows = JSON.parse(await secGet("https://www.sec.gov/files/company_tickers.json", { maxAgeMs: 24 * HOUR_MS, staleOk: true })) as Record<string, { cik_str: number; ticker: string }>;
  const cikOf = new Map<string, number>();
  for (const r of Object.values(secRows)) if (!cikOf.has(r.ticker.toUpperCase())) cikOf.set(r.ticker.toUpperCase(), r.cik_str);

  // Wikidata: CIK -> articles, ticker -> articles.
  const byCik = new Map<number, Article[]>();
  for (const b of await sparql(`SELECT ?item ?cik ?article WHERE { ?item wdt:P5531 ?cik . ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }`)) {
    const cik = Number(b.cik?.value);
    if (!Number.isFinite(cik) || !b.item || !b.article) continue;
    const list = byCik.get(cik) ?? [];
    list.push({ item: qid(b.item.value), title: titleOf(b.article.value) });
    byCik.set(cik, list);
  }
  const byTicker = new Map<string, Article[]>();
  for (const b of await sparql(
    `SELECT ?item ?ticker ?article WHERE { VALUES ?exch { ${EXCHANGES.map((q) => `wd:${q}`).join(" ")} } ?item p:P414 ?st . ?st ps:P414 ?exch ; pq:P249 ?ticker . FILTER NOT EXISTS { ?st pq:P582 ?end } ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }`,
  )) {
    if (!b.item || !b.article || !b.ticker) continue;
    const t = b.ticker.value.trim().toUpperCase().replace(/[./ ]/g, "-");
    const list = byTicker.get(t) ?? [];
    if (!list.some((a) => a.item === qid(b.item!.value))) list.push({ item: qid(b.item.value), title: titleOf(b.article.value) });
    byTicker.set(t, list);
  }

  // SIC codes the Graph already has.
  const sicMap = (JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-sic.json"), "utf8")) as { sic: Record<string, number> }).sic;

  const overrides = await resolveTitles(Object.values(COMPANY_TITLES));
  const companies = new Map<string, Subject>(); // by Wikidata item
  const unmatched: string[] = [];
  const ambiguous: string[] = [];
  for (const t of sp) {
    const cik = cikOf.get(t);
    const viaTicker = byTicker.get(t) ?? [];
    let pick: Article | null = null;
    const viaCik = cik !== undefined ? byCik.get(cik) ?? [] : [];
    const hand = COMPANY_TITLES[t] ? overrides.get(COMPANY_TITLES[t]!) : undefined;
    if (hand === null) console.log(`COMPANY_TITLES ${t}: "${COMPANY_TITLES[t]}" is not a Wikipedia article`);
    if (hand) pick = { item: hand.item ?? `title:${hand.title}`, title: hand.title };
    else if (viaCik.length === 1) pick = viaCik[0]!;
    else if (viaCik.length > 1) pick = viaCik.find((a) => viaTicker.some((v) => v.item === a.item)) ?? null;
    if (!pick && !hand && viaCik.length > 1) ambiguous.push(`${t} (CIK: ${viaCik.map((a) => a.title).join(", ")})`);
    if (!pick && !hand && viaCik.length === 0) {
      if (viaTicker.length === 1) pick = viaTicker[0]!;
      else if (viaTicker.length > 1) ambiguous.push(`${t} (ticker: ${viaTicker.map((a) => a.title).join(", ")})`);
    }
    if (!pick) {
      if (!viaCik.length && !viaTicker.length) unmatched.push(t);
      continue;
    }

    const seen = companies.get(pick.item);
    if (seen) {
      seen.tickers.push(t);
      // GOOG and GOOGL, FOX and FOXA: the longer (class A) ticker leads.
      if (t.startsWith(seen.ticker!) && t.length > seen.ticker!.length) {
        seen.id = t;
        seen.ticker = t;
      }
      continue;
    }
    let sic: number | null = sicMap[t] ?? null;
    if (sic === null && cik !== undefined) {
      try {
        const sub = JSON.parse(await secGet(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, { maxAgeMs: 30 * 24 * HOUR_MS, staleOk: true })) as { sic?: string };
        sic = sub.sic ? Number(sub.sic) : null;
      } catch {
        sic = null;
      }
    }
    const sector: string | null = sectorFor(t, sic) ?? null;
    companies.set(pick.item, {
      id: t,
      title: pick.title.replace(/ /g, "_"),
      label: companyLabel(pick.title),
      group: groupForSector(t, sector, sic),
      kind: "company",
      ticker: t,
      tickers: [t],
      wikidata: pick.item.startsWith("Q") ? pick.item : null,
      sector,
    });
  }

  // Curated topics: resolve titles (50 a call).
  const topics: Subject[] = [];
  const missing: string[] = [];
  const redirected: string[] = [];
  const resolved = await resolveTitles(CURATED.map((c) => c.title));
  for (const c of CURATED) {
    const r = resolved.get(c.title);
    if (!r) {
      missing.push(c.title);
      continue;
    }
    if (r.redirected) redirected.push(`${c.title} -> ${r.title}`);
    const title = r.title.replace(/ /g, "_");
    const id = `w:${title}`;
    if (topics.some((s) => s.id === id) || [...companies.values()].some((s) => s.title === title)) continue;
    topics.push({ id, title, label: c.label ?? label(r.title), group: c.group, kind: "topic", ticker: null, tickers: [], wikidata: r.item, sector: null });
  }

  const all = [...companies.values(), ...topics];
  const asOf = new Date().toISOString().slice(0, 10);
  const src = [
    "// Generated by packages/engine/scripts/attention-subjects.ts. Do not edit: change curated.ts and rerun",
    "// `pnpm --filter @falcon/engine run attention-subjects`.",
    'import type { Subject } from "./subjects.ts";',
    "",
    `export const SUBJECTS_AS_OF = ${JSON.stringify(asOf)};`,
    "",
    "export const SUBJECTS_GENERATED: Subject[] = [",
    ...all.map((s) => `  ${JSON.stringify(s)},`),
    "];",
    "",
  ].join("\n");
  fs.writeFileSync(OUT, src);

  const counts: Record<string, number> = {};
  for (const s of all) counts[s.group] = (counts[s.group] ?? 0) + 1;
  console.log(`${companies.size} companies (${sp.length} S&P 500 tickers), ${topics.length} topics -> ${path.relative(process.cwd(), OUT)}`);
  console.log("groups:", JSON.stringify(counts));
  if (unmatched.length) console.log(`no Wikidata match (${unmatched.length}): ${unmatched.join(" ")}`);
  if (ambiguous.length) console.log(`ambiguous, left out (${ambiguous.length}):\n  ${ambiguous.join("\n  ")}`);
  if (redirected.length) console.log(`curated titles redirected (${redirected.length}):\n  ${redirected.join("\n  ")}`);
  if (missing.length) console.log(`curated titles missing, dropped (${missing.length}): ${missing.join(" | ")}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
