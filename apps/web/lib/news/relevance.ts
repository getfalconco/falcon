/**
 * Which tickers a Finnhub article is really about, and which headlines are
 * listicles or clickbait. Finnhub's /company-news returns any article that
 * merely mentions a ticker (SpaceX or Sam's Club stories under AMZN), so the
 * news sweeper (lib/news/store.ts) keeps a symbol only when the headline, or
 * (when the headline names none of them) the summary's first sentence, names
 * the company or its ticker. Listicle, teaser and market-mover roundup
 * headlines are stored but hidden: readNews drops clickbait and repeated
 * headlines at read time, and the news classification (packages/engine
 * src/news) labels them impact "none" by rule (clickbaitRule names the rule).
 *
 * Company names come from SEC company_tickers_exchange.json (kept by the
 * filings sweeper in public.filing_sweep_state.ciks). A symbol with no known
 * name is kept, so a missing map never empties the store.
 *
 * Pure; run by Node directly through store.ts, so type-only TypeScript.
 */

import { FORMER_NAMES } from "./former-names.ts";

/** Words too generic to stand alone as a company's short name: the alias takes the next word too. */
const GENERIC = new Set(
  (
    "american america first general united international global national new bank banc bancorp energy capital health healthcare royal great " +
    "western eastern southern northern pacific atlantic central community citizens home life real digital advanced applied smart green blue " +
    "alpha beta golden gold silver star sun solar world power data net tech bio medical pharma total park union peoples federal mid north south " +
    "east west enterprise liberty heritage pioneer summit vision focus premier prime select security standard strategic universal value " +
    "victory trust financial investors investment income realty properties property resources industries partners group holdings company " +
    "corporation the a an us usa china hong first-citizens commerce credit insurance mutual savings city county state metro texas florida " +
    "california ohio new-york carolina virginia old modern integrated innovative precision quantum next one two three four five can open " +
    "live core key bright clear true sound safe main best big high grand"
  ).split(" "),
);

/** Legal suffixes and share-class tails removed from a company name. */
const SUFFIX =
  /\b(incorporated|inc|corp|corporation|co|company|ltd|limited|plc|llc|lp|l\.p|n\.v|nv|s\.a|sa|se|ag|asa|ab|oyj|spa|s\.p\.a|holdings?|group|trust|reit|the|class [a-z]|com|de|cos|cl [a-z]|adr|ads)\b\.?/gi;

/** Lowercase name words, suffixes removed ("AMAZON COM INC" -> ["amazon"]). */
export function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[,.()/'’]/g, " ")
    .replace(SUFFIX, " ")
    .split(/[\s-]+/)
    .filter((w) => w && w.length > 1 && w !== "and");
}

/** Short names to look for: the first word, or the first two when the first is generic, plus the full cleaned name. */
export function nameAliases(name: string): string[] {
  const words = nameWords(name);
  if (!words.length) return [];
  const out = new Set<string>();
  const first = words[0]!;
  // "AT&T", "S&P Global": the first token as written.
  const raw = name.trim().split(/\s+/)[0]!.toLowerCase().replace(/[,.]+$/, "");
  if (raw.includes("&") && raw.length >= 3) out.add(raw);
  if (!GENERIC.has(first) && first.length >= 3) out.add(first);
  else if (words.length >= 2) out.add(/^(of|for|de|la|du)$/.test(words[1]!) && words[2] ? `${first} ${words[1]} ${words[2]}` : `${first} ${words[1]}`);
  if (words.length >= 2) out.add(words.slice(0, Math.min(words.length, 3)).join(" "));
  return [...out];
}

/** Tickers that are ordinary uppercase words or acronyms: they count only as $T, (T), "NYSE: T" and the like. */
const AMBIGUOUS_TICKERS = new Set(
  "AI IT ON ALL ARE NOW CEO EV EVS USA US OPEN BIG CAN GO SO BE DO AN AT FOR ONE TWO NEW OLD CAR FUN LOVE HOME BUY SELL HOLD UP RUN WELL REAL KEY NICE FAST TRUE BEST SAFE GOOD PLAY LIFE MAIN CASH GDP IPO ETF SEC FDA FED AM PM OR AND THE TV PC VR AR ESG OK IQ HR PR ID USD EU UK".split(" "),
);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first sentence of a summary (at most 400 characters). */
export function firstSentence(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  const m = /^(.{20,400}?[.!?])(\s+["“A-Z0-9]|$)/.exec(t);
  return (m ? m[1]! : t.slice(0, 400)).trim();
}

/**
 * Where `text` first names the company (one of its aliases) or its ticker, or
 * -1. Alias positions are taken in the lowercased text with possessives
 * removed, so they are close to, not exactly, positions in `text`.
 */
export function mentionAt(text: string, symbol: string, aliases: string[]): number {
  if (!text) return -1;
  const base = symbol.toUpperCase();
  const forms = tickerForms(base);
  const hits: number[] = [];
  // $TICKER, (TICKER), "Nasdaq: TICKER", "NYSE:TICKER" count; (TICKER) not when the name written before it is another company's (tickerFormFits).
  for (const m of text.matchAll(new RegExp(`\\$(${forms})\\b|\\((${forms})\\)|\\b(nasdaq|nyse|amex|nyse american|otc)\\s*:\\s*(${forms})\\b`, "gi"))) {
    if (m[3] || tickerFormFits(text.slice(0, m.index + (m[0].startsWith("(") ? 1 : 0)), base, aliases)) {
      hits.push(m.index);
      break;
    }
  }
  // A bare ticker counts when it is 3+ letters, written in capitals and not an ordinary word, and not another exchange's listing ("SWX:ROP").
  if (base.replace(/\W/g, "").length >= 3 && !AMBIGUOUS_TICKERS.has(base)) {
    for (const m of text.matchAll(new RegExp(`(^|[^A-Za-z0-9$])(${forms})(?![A-Za-z0-9])`, "g"))) {
      const at = m.index + m[1]!.length;
      if (tickerFormFits(text.slice(0, at), base, aliases)) {
        hits.push(at);
        break;
      }
    }
  }
  const lower = text.toLowerCase().replace(/[’']s\b/g, "");
  for (const a of aliases) {
    const m = new RegExp(`(^|[^a-z0-9])${escape(a).replace(/ /g, "[\\s.,-]+")}(?![a-z0-9])`).exec(lower);
    if (m) hits.push(m.index + m[1]!.length);
  }
  return hits.length ? Math.min(...hits) : -1;
}

/** The ways a ticker is written ("BRK.B", "BRK-B", "BRKB"), as a regex alternation. */
function tickerForms(base: string): string {
  return [...new Set([base, base.replace(".", "-"), base.replace(".", "")])].map(escape).join("|");
}

/**
 * Exchange codes of listings outside the US, as news writes them before a
 * ticker ("Roche Holding (SWX:ROP)", "Shell (LSE:SHEL)", "Methanex (TSX:MX)",
 * "SK Hynix (KOSE:A000660)"). Such a ticker is the company's home listing,
 * and a US ticker with the same letters is often another company (ROP is
 * Roper Technologies).
 */
const FOREIGN_EXCHANGES = new Set(
  (
    "swx six vtx lse lon aim tse tsx tsxv cve cnsx cse neo tyo jpx etr xetra xtra fra fwb ber mun stu dus ham epa enxtpa ams enxtam ebr enxtbr elis enxtli " +
    "bit bme mce sto omx ngm ose obx cph hel hkg hkex sehk asx nzx nzse sgx krx kose kosdaq bse nse sha she sse szse twse tpe tpex jse bvmf bovespa bmv " +
    "wse wbag vie ise ist tase tadawul sase set idx klse myx pse dfm adx qse ksx bvl bcba bvc"
  ).split(" "),
);

/** US exchange codes: a ticker after one of them is the US listing. */
const US_EXCHANGES = new Set("nasdaq nyse amex otc nysearca arca nasdaqgs nasdaqgm nasdaqcm cboe bats otcqx otcqb otcmkts american".split(" "));

/** Words in front of a ticker that say nothing about which company it is ("Stock", "Shares Of", "Investing In"). */
const NAME_STOP = new Set(
  (
    "stock stocks share shares inc corp co ltd plc llc the a an of in on for and to at by with from as is are was its it investing investors invest " +
    "says said why how what buy sell hold holding holdings group company companies nasdaq nyse today new after before into than more ticker symbol"
  ).split(" "),
);

/**
 * Short names of the company's former names (SEC formerNames, former-names.ts):
 * news services keep writing an old name beside the ticker for years
 * ("Adherex Technologies (FENC)" for Fennec Pharmaceuticals, "Spartacus
 * Acquisition (NN)" for NextNav), and that name is still this company's.
 */
function formerAliases(symbol: string): string[] {
  return (FORMER_NAMES[symbol] ?? []).flatMap(nameAliases);
}

/**
 * Whether the name written right before a ticker form is this company's:
 * true when one of its words is, contains or is contained in a word of the
 * company's aliases or brands, starts the ticker ("HP (HPQ)") or is the
 * aliases' initials ("TSMC" for Taiwan Semiconductor Manufacturing); false
 * when it names something else; null when there is no name to compare, or
 * the company has no alias to compare it with. Former names (formerAliases)
 * count as the company's too.
 */
function nameFits(before: string, symbol: string, aliases: string[]): boolean | null {
  const wordsOf = (names: string[]) => names.flatMap((a) => a.toLowerCase().split(/\s+/)).filter((w) => w.length >= 2);
  const current = wordsOf([...aliases, ...(BRANDS[symbol] ?? [])]);
  // Former names only add matches: a company whose current name gives nothing to compare ("Q2 Holdings") stays unjudged.
  if (!current.length) return null;
  const company = new Set([...current, ...wordsOf(formerAliases(symbol))]);
  const m = /((?:[A-Z0-9][\w.&'’+,/-]*\s+){1,4})$/.exec(/\s$/.test(before) ? before : `${before} `);
  if (!m) return null;
  // "... Looks Even Bigger. (SPCX)": the ticker starts a new sentence, so no name comes before it ("Inc." and the like aside).
  const last = m[1]!.trim().split(/\s+/).pop() ?? "";
  if (/[.!?]$/.test(last) && !/^(inc|corp|co|ltd|plc|llc|s\.a|n\.v|u\.s|cos)\.$/i.test(last)) return null;
  const words = m[1]!
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']s\b/g, "")
    .split(/\s+|-{2,}|[–—,;]/)
    .map((w) => w.replace(/[^a-z0-9&+]/g, ""))
    .filter((w) => w.length >= 2 && !NAME_STOP.has(w));
  if (!words.length) return null;
  const ticker = symbol.toLowerCase().replace(/\W/g, "");
  const longest = aliases.reduce((a, b) => (b.split(" ").length > a.split(" ").length ? b : a), "");
  const initials = longest.split(" ").filter(Boolean).length >= 2 ? longest.split(" ").map((w) => w[0]).join("") : "";
  return words.some(
    (w) =>
      company.has(w) ||
      w === ticker ||
      ticker.startsWith(w) ||
      (ticker.length >= 3 && w.startsWith(ticker)) ||
      [...company].some((c) => (c.length >= 4 && w.length >= 4 && (c.includes(w) || w.includes(c))) || (c.length >= 6 && w.length >= 3 && c.includes(w))) ||
      (initials.length >= 2 && w.startsWith(initials)) ||
      // "La-Z-Boy" written as one word holds two of the name's words ("la", "boy").
      [...company].filter((c) => w.includes(c)).length >= 2,
  );
}

/**
 * Whether a ticker form starting after `before` stands for this US company.
 * A form after a non-US exchange code ("SWX:ROP") counts only when the name
 * written before it is the company's (Shopify (TSX:SHOP) is Shopify); a form
 * in parentheses ("Roche (ROP)") counts unless that name is another
 * company's. A form after a US exchange ("NYSE: SQM") and any other form
 * count.
 */
function tickerFormFits(before: string, symbol: string, aliases: string[]): boolean {
  const m = /(\(\s*)?(\b([A-Za-z]{2,12})\s*:\s*)?\$?$/.exec(before)!;
  const paren = Boolean(m[1]);
  const code = m[3]?.toLowerCase() ?? "";
  // A US exchange's ticker is the US listing ("Sociedad Quimica Y Minera (NYSE:SQM)"), whatever name comes before it.
  if (US_EXCHANGES.has(code)) return true;
  const foreign = FOREIGN_EXCHANGES.has(code);
  // A word and a colon that is no non-US exchange ("Breaking: ROP falls") is just text.
  if (!paren && !foreign) return true;
  const fits = nameFits(before.slice(0, m.index), symbol.toUpperCase(), aliases);
  return foreign ? fits === true : fits !== false;
}

/**
 * True when `text` writes the ticker only as another company's listing
 * ("Roche Holding (SWX:ROP)" for ROP, Roper Technologies) and never names
 * the US company itself. The news sweeper (relevantSymbols), readers and the
 * news classification (packages/engine/src/news/context.ts) then leave the
 * ticker out. Pure.
 */
export function misnamedTicker(text: string, symbol: string, aliases: string[]): boolean {
  if (!text) return false;
  const base = symbol.toUpperCase();
  let wrong = false;
  for (const m of text.matchAll(new RegExp(`(^|[^A-Za-z0-9])(${tickerForms(base)})(?![A-Za-z0-9])`, "g"))) {
    const before = text.slice(0, m.index + m[1]!.length);
    if (!/(\(\s*|:\s*)$/.test(before)) continue;
    if (tickerFormFits(before, base, aliases)) return false;
    wrong = true;
  }
  return wrong && mentionAt(text, base, aliases) < 0;
}

/** Aliases a company is found by in news text: its SEC name's (nameAliases, and the whole cleaned name), plus well-known brands. */
export function companyAliases(symbol: string, name: string): string[] {
  const words = nameWords(name);
  const full = words.length >= 2 ? [words.join(" ")] : [];
  return [...new Set([...nameAliases(name), ...full, ...(BRANDS[symbol.toUpperCase()] ?? []).map((b) => b.toLowerCase().replace(/[’']s\b/g, ""))])];
}

/** `symbols` without those the text writes only as another company's listing (misnamedTicker). Symbols with no known name stay. Pure. */
export function dropMisnamed(symbols: string[], text: string, names: ReadonlyMap<string, string>): string[] {
  return symbols.filter((s) => {
    const name = names.get(s);
    return !name || !misnamedTicker(text, s, companyAliases(s, name));
  });
}

/** True when `text` names the company (one of its aliases) or its ticker. */
export function mentions(text: string, symbol: string, aliases: string[]): boolean {
  return mentionAt(text, symbol, aliases) >= 0;
}

/** Well-known units and brands that stand for their parent in a headline ("Waymo recall" is Alphabet news). */
const BRANDS: Record<string, string[]> = {
  GOOGL: ["google", "alphabet", "waymo", "youtube", "deepmind", "verily"],
  GOOG: ["google", "alphabet", "waymo", "youtube", "deepmind", "verily"],
  AMZN: ["amazon", "aws", "whole foods", "zoox", "kuiper"],
  META: ["facebook", "instagram", "whatsapp", "threads", "oculus"],
  MSFT: ["microsoft", "azure", "linkedin", "xbox", "github"],
  AAPL: ["iphone", "ipad", "app store"],
  WMT: ["walmart", "sam's club"],
  BRK: ["berkshire", "geico"],
  "BRK.B": ["berkshire", "geico"],
  "BRK.A": ["berkshire", "geico"],
  DIS: ["disney", "espn", "pixar", "hulu"],
  GM: ["general motors", "chevrolet", "cadillac", "cruise"],
  F: ["ford"],
  JNJ: ["johnson & johnson", "j&j", "janssen"],
  LLY: ["eli lilly", "lilly"],
  FUN: ["six flags", "cedar fair"],
  PEP: ["pepsico", "frito-lay", "gatorade"],
  KO: ["coca-cola", "coke"],
  NFLX: ["netflix"],
  TSLA: ["tesla"],
  NVDA: ["nvidia"],
  // EDAP TMS SA trades as FOCL under its new name, which SEC does not list yet.
  FOCL: ["focaltherics"],
};

/** At most this many symbols come from the summary's first sentence. */
const MAX_LEAD_SYMBOLS = 3;

/**
 * The symbols an article is mainly about. When the headline names any of the
 * tagged companies, only those it names; otherwise those the summary's first
 * sentence names, at most MAX_LEAD_SYMBOLS of them, earliest mentioned first.
 * Symbols with no known company name are always kept. A ticker written as
 * another company's listing ("Roche Holding (SWX:ROP)" under ROP, Roper
 * Technologies) does not count as naming the company (mentionAt).
 */
export function relevantSymbols(symbols: string[], headline: string, summary: string, names: Map<string, string>): string[] {
  const known = symbols.flatMap((s) => {
    const name = names.get(s);
    if (!name) return [];
    return [{ s, aliases: companyAliases(s, name) }];
  });
  let keep = new Set(known.filter((k) => mentions(headline, k.s, k.aliases)).map((k) => k.s));
  if (!keep.size) {
    const lead = firstSentence(summary);
    // A lead with a link or "subscribe" is a video or podcast sponsor plug ("build your business on the free HubSpot CRM: https://..."), not the story.
    if (/https?:\/\/|\bsubscribe\b/i.test(lead)) return symbols.filter((s) => !names.get(s));
    const hits = known.map((k) => ({ s: k.s, at: mentionAt(lead, k.s, k.aliases) })).filter((h) => h.at >= 0);
    keep = new Set(hits.sort((a, b) => a.at - b.at).slice(0, MAX_LEAD_SYMBOLS).map((h) => h.s));
  }
  return symbols.filter((s) => !names.get(s) || keep.has(s));
}

const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)";

/**
 * Why a headline is clickbait: the rule group that caught it. The news
 * classification pre-filter (packages/engine/src/news) logs counts per group,
 * keeps the article and labels it impact "none" without a model call.
 */
export type ClickbaitRule =
  | "listicle"
  | "buy_teaser"
  | "hype"
  | "income_teaser"
  | "comparison"
  | "whos_right"
  | "what_if"
  | "personal_finance"
  | "advice_column"
  | "valuation_opinion"
  | "roundup";

const CLICKBAIT: Array<[Exclude<ClickbaitRule, "roundup">, RegExp[]]> = [
  [
    "listicle",
    [
      // "5 Stocks to Buy in 2027", "3 Reasons to ...", "2 Top Growth Stocks ...", "10 Dividend Stocks ..."
      new RegExp(`^\\s*${NUM}(?!\\s+flags\\b)\\s+(?:[\\w'’-]+\\s+){0,4}(stocks?|reasons?|things|etfs?|picks|ways|shares|companies|names|charts?|lessons|mistakes|signs|moves|questions|millionaire|takeaways|facts)\\b`, "i"),
      new RegExp(`^\\s*${NUM}\\s+(magnificent|unstoppable|brilliant|incredible|spectacular|no-brainer|monster|surefire|top|best|cheap|ultra|high-yield|dirt-cheap|beaten-down|phenomenal|genius|smart|stellar|explosive|elite|wonderful|safe)\\b`, "i"),
      /^\s*top\s+\d+\b/i,
      /\btop\s+\d+\s+(?:[\w'-]+\s+){0,2}(stocks?|picks|etfs?)\b/i,
      /^\s*(the )?best\b.{0,40}\bstocks?\b/i,
      /\bbest\s+(?:[\w-]+\s+){0,2}stocks?\s+to\b/i,
      /\bstocks?\s+to\s+(buy|sell|own|hold|avoid|watch)\b/i,
      // "Key Takeaways for Long-Term Investors". Headline only: Yahoo's analysis pieces open their summary with "Key Takeaways" too, and those carry news.
      /\bkey takeaways\b/i,
    ],
  ],
  [
    "buy_teaser",
    [
      // "Should I Buy DraftKings Stock After Its Fall?", "Should Investors Hold CSX Stock ...?"
      /^\s*should (i|you|investors|we|traders|shareholders)\s+(still\s+|now\s+|really\s+)?(buy|sell|hold|invest|worry|be worried|keep|dump|avoid|own|retain|add|bet|trim|consider|follow)\b/i,
      // "Is It Time To Sell Your Transocean Stock?", "Is It Time to Take Profits in Nvidia?"
      /\bis (it|now) (the |a good )?time to (buy|sell)\b/i,
      /^\s*is (it|now) (the |a good |finally )?time to\b/i,
      // "Should Invesco Large Cap Value ETF (PWV) Be on Your Investing Radar?"
      /\bbe on your (investing )?radar\b/i,
      /^\s*(is|are)\b[^?]{0,80}\b(a|still a|now a)\s+(buy|sell|bargain|steal)\b/i,
      /^\s*(is|are)\b[^?]{0,80}\b(too late to buy|a smart buy|worth buying|a good buy)\b/i,
      /\b(buy|sell) (it )?(now|right now|today)\?\s*$/i,
      // "Buy, Sell Or Hold Marvell Stock At $141?"
      /\bbuy,?\s+sell,?\s+or\s+hold\b/i,
      // "Anthropic Stock Is Now Trading as ANT. Should You Buy Today or Wait?", "6 Big Funds Sold Marvell. Should You Follow Them Before Earnings?"
      /(^|[.:!?]\s+)should (i|you|investors) (still |now )?(buy|sell|hold|pick|add|follow)\b[^?]{0,60}\?\s*$/i,
      /^\s*(want|looking) (to|for)\b.*\?\s/i,
      // "A $100 Billion Reason to Buy Palantir Stock Now"
      /\breasons? to (buy|sell|own|hold)\b/i,
    ],
  ],
  [
    "hype",
    [
      /millionaire[- ]?maker|make you (a )?millionaire|could make you rich|turn \$[\d,]+ into/i,
      /^\s*prediction\s*:/i,
      /\b(no[- ]brainer|screaming buy|hand over fist|too late to buy|set to soar|could soar|could double|surefire|life-changing|generational (buy|opportunity)|buy and hold forever|forever stocks?)\b/i,
      /^\s*(here'?s|here is) why\b/i,
      /^\s*why\s+(?:[\w.'’&-]+\s+){1,4}(stock|shares)\s+(could|is|are|might)\s+(a|the|soar|double|be)\b/i,
      /\bwall street (thinks|says)\b.*\bcould\b/i,
    ],
  ],
  [
    "income_teaser",
    [
      // "A $600,000 Portfolio in ... Pays $23,687 a Year in Dividends"
      /\$[\d,.]+\s*(k|thousand|million)?\s+portfolio\b/i,
      /\bpays?\s+(you\s+)?(about\s+)?\$[\d,.]+k?\s+(a|per|every)\s+(year|month|week|quarter)\b/i,
      /\$[\d,.]+k?\s+(a|per)\s+(year|month)\s+in\s+(dividends|dividend income|passive income)\b/i,
      /\bpassive income\b/i,
      /\bmonthly income from\b/i,
      /\bturn (a |your )?\$[\d,.]+\s*(k|thousand|million)?(\s+investment)?\s+into\b/i,
      /\bpaycheck every month\b|\bmonthly paycheck\b|\bset you up for life\b/i,
      // "Got $1,400? This 17%-Yielding Dividend Stock ..."
      /^\s*got \$[\d,.]+\s*(k|thousand|million)?\?/i,
      // "Dividend Stocks Yielding Over 5%", "2 Dividend Stocks With Yields Above 6%"
      /\bdividend stocks?\s+(yielding|with yields?|that yields?)\b/i,
    ],
  ],
  [
    "comparison",
    [
      // "Accenture vs. Intuit: Which Technology Stock Is a Better Buy for 2027?", "Better Buy: X vs. Y",
      // "HST or PSA: Which Is the Better Value Stock Right Now?", "Walmart vs. Target: One Has Triple the Dividend, and It's the Better Buy"
      /\bwhich\b[^?]{0,100}\b(better|smarter|best)\s+(buy|bet|pick|investment|value|option|choice|stock)\b/i,
      /\bthe better\s+(?:[\w'’-]+\s+){0,3}(buy|bet|pick|investment|choice)\b/i,
      /^\s*(the\s+)?better\s+(?:[\w'’-]+\s+){0,3}(buy|stocks?|bet|pick)\b/i,
      /\b(vs\.?|versus|or)\s[^:?]{1,60}:\s*(which|only one|one (has|is|looks|gets|stands))\b/i,
      /^\s*which\b[^?]{0,80}\b(or|vs\.?|versus)\b[^?]{0,60}\?\s*$/i,
    ],
  ],
  [
    "whos_right",
    [
      // "12 Big Funds Bought Costco Wholesale Last Quarter, While 7 Sold. Who's Right?"
      /\bwho(['’]s| is) right\b/i,
    ],
  ],
  [
    "what_if",
    [
      // "If You Invested $1000 In Walmart Stock 5 Years Ago, You Would Have This Much Today", "Here's How Much You Would Have Made Owning ..."
      /^\s*if you(['’]d| had)? invest(ed)?\s+\$[\d,.]+/i,
      /\bhere['’]?s how much you(['’]d| would| need)\b/i,
      // "Here's How Much a $1000 Investment in Coherent Made 10 Years Ago Would Be Worth Today"
      /\bhow much an? \$[\d,.]+\s*(k|thousand)?\s+investment\b/i,
      /\bhow much (do )?you need to retire\b/i,
    ],
  ],
  [
    "personal_finance",
    [
      // Retirees, retirement saving, Social Security, IRAs and 401(k)s, "I'm 62 with $1.2 million", "my wife and I".
      /\bretirees?\b|\b(for|in|into) retirement\b|\bretirement (stocks?|investors?|income|portfolios?|savings|accounts?|plan(ning)?|nest egg|goals?)\b/i,
      /\b(if i|when i|can i|could i|you can|you could|help you|you)\s+(had to\s+|finally\s+)?retire\b|\bretire (early|tomorrow|rich|comfortably|on|with|at \d\d)\b/i,
      /\bsocial security\b|\b401\(?k\)?s?\b|\broth (ira|conversion|401)|\binto a roth\b|\b(an|her|his|my|your|their|our) (roth )?ira\b|\bira (holding|account|withdrawal|distribution)s?\b|\brequired minimum distributions?\b|\bnest egg\b/i,
      /\b(i['’]m|i am|we['’]re|we are)\s+(\d\d|in (my|our) \d0s)\b|\bmy (wife|husband|spouse|kids|son|daughter|parents|mom|dad)\b|\b(wife|husband) and i\b/i,
      // "She Moves $200,000 of Her $900,000 IRA Into a Roth ...", "He Lets His Tesla Drive at 93, ..."
      /^\s*(she|he)\s.{0,160}\b(her|his)\s+(\$[\d,.]+|medical|savings|copays?|ira|401|social|retirement|pension|estate|ex-wife|kids|husband|wife|mortgage|paycheck)/i,
      /^\s*(she|he)\s+[\w'’-]+\s+\$[\d,.]+/i,
      /\bmay owe you( money)?\b/i,
    ],
  ],
  [
    "advice_column",
    [
      // Reddit and advice-column framing: "... — The Reddit Solution", "Dear Deere Stock Fans, Mark Your Calendars", "Ramsey Tells ..."
      /\breddit (solution|user|thread|post|poster)\b|\bredditors?\b|\br\/[a-z]\w+|\b(asks?|asked|told) reddit\b/i,
      /^\s*dear\s/i,
      /\b(dave )?ramsey (tells|says|warns|slams|explains|reveals)\b|\bsuze orman\b|\b(robert )?kiyosaki\b|\bgrant cardone\b|\bcaleb hammer\b/i,
    ],
  ],
  [
    "valuation_opinion",
    [
      // Simply Wall St style valuation-model and narrative pieces: "Roche Holding (SWX:ROP) Could Be 53% Below Fair Value As Lupus Approval Lands",
      // "Akamai (AKAM) Stock May Be 14% Undervalued On New AI Security Launch", "Alibaba (BABA) Stock Sees Fair Value Cut As Analysts Weigh ...".
      /\b(below|above|under|over|near|close to|in line with|discount to|premium to)\s+(its\s+|their\s+)?(estimated\s+)?(fair|intrinsic)\s+value\b/i,
      /\b(fair|intrinsic) value\s+(cut|lift|boost|trim|gap|debate|edges|moves|falls|rises|drops|slips|climbs|jumps|estimates?|back in focus)\b/i,
      /\b(sees|gets|faces)\s+(an?\s+)?([\w%-]+\s+)?(fair|intrinsic) value\b/i,
      /\b(calculating|estimating) the (fair|intrinsic) value\b/i,
      // "Is Trane Technologies (TT) Undervalued On Its Cancoil Acquisition?", "Are Investors Undervaluing Methanex (MEOH) Right Now?"
      /\b(undervalued|overvalued|undervaluation|overvaluation|undervaluing|overvaluing)\b/i,
      // "Multi Price Push Might Change The Case For Investing In Dollar Tree (DLTR)"
      /\bchange the (investment )?case for\b|\bthe case for investing in\b/i,
      // "Did Earnings Beat Just Shift Marathon Petroleum's (MPC) Investment Narrative?", "Will Plex Client Win Change Rockwell Automation (ROK) Narrative"
      /^\s*(did|will|could|can|does|has)\b.{0,120}\b(change|shift|reshape|alter)\b.{0,80}\bnarrative\b/i,
      /\bcould change\b.{0,80}\bnarrative\b|\b(investment|stock|valuation|undervalued|turnaround) narrative\b/i,
      // "Is The Valuation Already Priced In?", "IDT (IDT) Earnings And Dividend Put Valuation Back In Focus", "Faces A Fresh Valuation Test"
      /\bvaluation\s+(questions?|test|clues|case|gap|story|upside|debate|looking full|(is |are )?(already |still )?priced in|(back |stays? )?in focus)\b/i,
      /\b(puts?|has|keeps?|draws)\s+(its\s+|the\s+|fresh\s+)?valuation\b.{0,25}\bfocus\b/i,
      /\bis the valuation\b|\bjustif(y|ies) (its|the) valuation\b/i,
      // ChartMill stock-screen pieces: "Repligen (NASDAQ:RGEN): Strong Growth Meets a High-Quality Technical Setup", "Affordable Growth With a Reasonable Valuation"
      /\b(technical setup|breakout setup|technical breakout|technical strength|trend scores|screen metrics)\b/i,
      /\baffordable growth\b|\bgarp\b|\bgrowth-at-a-reasonable-price\b|\bquality (investing )?candidate\b|\bdividend quality\b/i,
      /\)\s*:\s.*\b(reasonable|attractive|relative|mixed) valuation\b/i,
    ],
  ],
];

/**
 * Activist and deal news says a company is undervalued too ("Elliott says
 * Phillips 66 is undervalued, seeks board seats"); those headlines are news,
 * so the valuation_opinion group skips them.
 */
const VALUATION_NEWS = /\b(activists?|elliott|starboard|icahn|ackman|trian|jana|proxy|board seats?|nominat\w*|urges?|letter|takeover|tender offer|buyout|bid|offer to (buy|acquire)|stake in)\b/i;

/**
 * The headline without a leading "Company:" label or a trailing "| Source"
 * tail, so "Diana Shipping: 3 Key Takeaways for Long-Term Investors" is
 * checked as "3 Key Takeaways for Long-Term Investors".
 */
function headlineCore(h: string): string {
  return h.replace(/^[^:?!|]{2,60}:\s+/, "").replace(/\s+\|\s+[^|]{2,40}$/, "");
}

/**
 * Market-mover roundups ("Most Active US Stocks by Volume ...", "After-Hours
 * Market Movers ...") list many tickers in passing and are about none of
 * them, so they are dropped whatever their ticker count.
 */
const ROUNDUP: RegExp[] = [
  /\bmost active\b.{0,30}\bstocks\b/i,
  /\b(market|gap|top|premarket|pre-market|after-hours|after hours|midday|unusual volume|stock)\s+movers\b/i,
  /\btop\s+(us\s+|u\.s\.\s+)?(stock\s+)?(gainers|losers|decliners)\b/i,
  /\bgainers\s*(and|&|,)\s*(losers|decliners)\b/i,
  /\b\d+\s+stocks\s+moving\b/i,
  /\bstocks making the biggest moves\b/i,
  // Zacks' daily "New Strong Buy Stocks for November 27th"
  /^\s*new strong (buy|sell) stocks\b/i,
];

/** True for market-mover roundup headlines. */
export function isRoundup(headline: string): boolean {
  const h = headline.replace(/\s+/g, " ").trim();
  return ROUNDUP.some((r) => r.test(h));
}

/**
 * The clickbait rule group a headline falls under, or null: listicles,
 * "should you buy" and "is it time to" teasers, hype, income teasers
 * ("$X Portfolio", "Dividend Stocks Yielding"), comparisons ("X vs. Y: Which
 * Is a Better Buy?"), "Who's Right?", what-if ("If You Invested $1000 ..."),
 * personal finance (retirees, Social Security, IRAs, "I'm 62 with ...", "my
 * wife and I"), Reddit and advice columns, valuation opinion ("Could Be 53%
 * Below Fair Value", "Is X Undervalued?", "Might Change The Case For
 * Investing In X", "Did X Just Shift Y's Investment Narrative?"; activist
 * and deal headlines excepted), and market-mover roundups, with
 * or without a company label in front. Groups are checked in that order, so
 * a headline counts once, under the first group that matches.
 */
export function clickbaitRule(headline: string): ClickbaitRule | null {
  const h = headline.replace(/\s+/g, " ").trim();
  const core = headlineCore(h);
  for (const [name, rules] of CLICKBAIT) {
    if (name === "valuation_opinion" && VALUATION_NEWS.test(h)) continue;
    if (rules.some((r) => r.test(h) || (core !== h && r.test(core)))) return name;
  }
  return isRoundup(h) ? "roundup" : null;
}

/**
 * True for any clickbait headline (clickbaitRule). readNews
 * (lib/news/store.ts) hides them from every feed; the sweeper stores them
 * anyway, so the news classification can label them impact "none".
 * Executive retirements, Roth Capital notes and Medicare policy news are
 * company news and stay.
 */
export function isClickbait(headline: string): boolean {
  return clickbaitRule(headline) !== null;
}

/** A headline normalized for spotting the same headline on different articles. */
export function headlineKey(headline: string): string {
  return headline.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
}
