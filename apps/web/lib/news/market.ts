import { mentions, nameAliases, nameWords, relevantSymbols } from "./relevance.ts";

/**
 * Tickers for Finnhub's market-wide feeds (/news?category=general and
 * merger), whose articles carry no tickers. An article is stored only when
 * its headline names a company (relevantSymbols, the company-news rule, on
 * the headline alone); market news that names none (rates, oil, politics)
 * is skipped, since every stored article is company news.
 *
 * Precision over recall: a company the feeds miss is still swept by its
 * own tier. Hot and warm names (the S&P 500, members' tickers, the busiest)
 * count by their short names ("Pinterest", "Global Payments"), any other
 * universe company only by its whole name of two words or more ("John
 * Marshall Bancorp"), and any by a ticker form ("$PINS", "(NYSE: UNF)"). A
 * one-word short name never counts when it is an everyday, headline or
 * person's word ("Target" in "price target", "Price" for T. Rowe Price,
 * "Morgan" in an analyst note, "Trump", "Edwards"): FEED_STOP lists those,
 * mostly measured on 19,000 stored headlines (short names seen mostly in
 * headlines not about the company), and a whole name made only of such
 * words ("Global Industrial") does not count either. A short name two
 * different companies share is kept only by the one whose whole name it
 * is.
 *
 * Pure; run by Node directly through store.ts, so type-only TypeScript.
 */

const FEED_STOP = new Set(
  (
    "10x 111 800 access aci adi advance advantage aes agree aim air all alliance alto ambitions american americas and apartment arc " +
    "archer ark armour armstrong asia associated atlas australian automotive baird ball banco bank bar barclays bbb beauty benchmark " +
    "bernstein better beyond bill bit bitcoin black block boost brand brands brazil build bullish business canada canadian cantor " +
    "capitol carrier cars catalyst chain champion change charles check chemical chicago choice cincinnati citi citigroup clean climb " +
    "coastal coffee commercial connect consensus consolidated construction consumer cooper critical crown cto custom customers daily " +
    "decent deep definitive design deutsche dhi diagnostics diversified dna dollar dover dow dream drilling driven drugs dutch eagle " +
    "edwards empire energy enhanced equity euro evercore expand fair falcon farmers fidelity fifth finance first flag flexible floor " +
    "fly foods fort fortune forum forward founder fox franklin freedom freight frontier fuel full future gain game gaming gap garden " +
    "gas gates gct gemini gen general generate generation georgia german glass global goldman good grid grocery growth happen helios " +
    "henry here highway homes horizon host hour hub hunt huntington icon idaho idea iii illinois immersion imperial independent " +
    "indonesia industrial inflection information innovation intelligent interactive intercontinental invesco invest iron jackson james " +
    "jefferies jersey jet john johnson joint jones korea kronos lake landmark lands las launch lead leader lee legacy liquidity lite " +
    "lithium local long lulu magic market martin match mdb mega merchants meridian merit mesa metals midcap milestone mind minerals " +
    "mission mixed mizuho mobile mobility modular molecular monday monster morgan mount mountain moving multi myers nasdaq national " +
    "natural network neutron new news nine nov nova of office offshore oil once oppenheimer opportunity optical option our outdoor " +
    "outlook packaging pattern people performance permian physical piper platinum pop popular post power preferred premium price " +
    "principal priority private pro progress progressive public rail range rapid rare raymond rbc ready red regional reliance rent " +
    "republic research restaurant rich riley ring rising robert robot rocky ross royalty runway rush s&p safety science sea seaport " +
    "selective service seven shake sight sigma simon sinclair site six sixth sky slide smith snap snow soar social solid sonoma " +
    "southeast southern space spectrum sports stablecoin stanley starlink steel stifel stock strategy structure studio super superior " +
    "surgery take target team technologies technology telecom ten tenax the third token top toronto tower trade travel triple truist " +
    "trump turn turning twist ubs ultra under united unusual uranium utah valley venture versus vertical via visa warner washington " +
    "waste waters wedbush wells westinghouse westrock where white williams work wrap york zone"
  ).split(" "),
);

type Entry = { alias: string; symbols: string[] };

/** Short names and full names to look for in a headline, by their first word. */
export type FeedIndex = Map<string, Entry[]>;

/**
 * Builds the lookup for one run from the universe, ticker names (SEC) and the
 * names allowed a one-word short name. Pure.
 */
export function feedIndex(universe: readonly string[], names: Map<string, string>, trusted: ReadonlySet<string>): FeedIndex {
  const byAlias = new Map<string, Array<{ s: string; whole: boolean; name: string }>>();
  for (const s of universe) {
    const name = names.get(s);
    if (!name) continue;
    const words = nameWords(name);
    const whole = words.join(" ");
    const aliases = trusted.has(s) ? nameAliases(name) : words.length >= 2 && !words.every((w) => FEED_STOP.has(w)) ? [whole] : [];
    for (const alias of aliases) {
      if (!alias.includes(" ") && (FEED_STOP.has(alias) || alias.length < 3)) continue;
      const list = byAlias.get(alias) ?? [];
      list.push({ s, whole: whole === alias, name: whole });
      byAlias.set(alias, list);
    }
  }
  const index: FeedIndex = new Map();
  for (const [alias, list] of byAlias) {
    // Two companies under one short name ("constellation"): only the one it fully names keeps it.
    const owners = new Set(list.map((x) => x.name)).size > 1 ? list.filter((x) => x.whole) : list;
    if (!owners.length) continue;
    const first = alias.split(" ")[0]!;
    const entries = index.get(first) ?? [];
    entries.push({ alias, symbols: [...new Set(owners.map((x) => x.s))] });
    index.set(first, entries);
  }
  return index;
}

const TICKER_FORMS = [/\$([A-Z][A-Z.]{0,5})\b/g, /\((?:(?:NYSE|NASDAQ|Nasdaq|NYSE American|AMEX|Cboe)\s*:\s*)?([A-Z][A-Z.]{0,5})\)/g, /\b(?:NYSE|NASDAQ|Nasdaq)\s*:\s*([A-Z][A-Z.]{0,5})\b/g];

/** The tickers a market-feed headline names, or none. Pure. */
export function feedSymbols(index: FeedIndex, universe: ReadonlySet<string>, headline: string, names: Map<string, string>): string[] {
  const found = new Set<string>();
  for (const re of TICKER_FORMS) for (const m of headline.matchAll(re)) if (universe.has(m[1]!) && names.has(m[1]!)) found.add(m[1]!);
  const low = headline.toLowerCase().replace(/[’']s\b/g, "");
  for (const word of new Set(low.split(/[^a-z0-9&]+/))) {
    for (const e of index.get(word) ?? []) {
      for (const s of e.symbols) if (!found.has(s) && mentions(headline, s, [e.alias])) found.add(s);
    }
  }
  if (!found.size) return [];
  return relevantSymbols([...found].sort(), headline, "", names);
}
