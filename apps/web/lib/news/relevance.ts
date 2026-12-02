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
  const forms = [...new Set([base, base.replace(".", "-"), base.replace(".", "")])].map(escape).join("|");
  const hits: number[] = [];
  // Each pattern's group 1 is the boundary before the name, skipped in the position.
  const at = (m: RegExpExecArray | null) => {
    if (m) hits.push(m.index + (m[1] ?? "").length);
  };
  // $TICKER, (TICKER), "Nasdaq: TICKER", "NYSE:TICKER" always count.
  at(new RegExp(`()(\\$(${forms})\\b|\\((${forms})\\)|\\b(nasdaq|nyse|amex|nyse american|otc)\\s*:\\s*(${forms})\\b)`, "i").exec(text));
  // A bare ticker counts when it is 3+ letters, written in capitals and not an ordinary word.
  if (base.replace(/\W/g, "").length >= 3 && !AMBIGUOUS_TICKERS.has(base)) at(new RegExp(`(^|[^A-Za-z0-9$])(${forms})(?![A-Za-z0-9])`).exec(text));
  const lower = text.toLowerCase().replace(/[’']s\b/g, "");
  for (const a of aliases) at(new RegExp(`(^|[^a-z0-9])${escape(a).replace(/ /g, "[\\s.,-]+")}(?![a-z0-9])`).exec(lower));
  return hits.length ? Math.min(...hits) : -1;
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
};

/** At most this many symbols come from the summary's first sentence. */
const MAX_LEAD_SYMBOLS = 3;

/**
 * The symbols an article is mainly about. When the headline names any of the
 * tagged companies, only those it names; otherwise those the summary's first
 * sentence names, at most MAX_LEAD_SYMBOLS of them, earliest mentioned first.
 * Symbols with no known company name are always kept.
 */
export function relevantSymbols(symbols: string[], headline: string, summary: string, names: Map<string, string>): string[] {
  const known = symbols.flatMap((s) => {
    const name = names.get(s);
    if (!name) return [];
    return [{ s, aliases: [...nameAliases(name), ...(BRANDS[s.toUpperCase()] ?? []).map((b) => b.toLowerCase().replace(/[’']s\b/g, ""))] }];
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
];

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
 * wife and I"), Reddit and advice columns, and market-mover roundups, with
 * or without a company label in front. Groups are checked in that order, so
 * a headline counts once, under the first group that matches.
 */
export function clickbaitRule(headline: string): ClickbaitRule | null {
  const h = headline.replace(/\s+/g, " ").trim();
  const core = headlineCore(h);
  for (const [name, rules] of CLICKBAIT) if (rules.some((r) => r.test(h) || (core !== h && r.test(core)))) return name;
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
