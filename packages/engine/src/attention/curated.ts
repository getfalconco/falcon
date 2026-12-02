/**
 * The Attention page's groups and its hand-picked subjects (Database >
 * Attention, GET /api/attention): every subject that is not an S&P 500
 * company. Companies come from Wikidata (scripts/attention-subjects.ts writes
 * companies.generated.ts); this list is the one place to add a theme, an
 * asset, a macro topic or a private company.
 *
 * `title` is the English Wikipedia article as written in its URL (underscores
 * or spaces both fine). The subjects script resolves every title through the
 * Wikipedia API, follows redirects to the article itself (pageviews count the
 * exact title only) and drops a title that does not exist, so a typo here
 * shows up in its output, never as a flat line.
 *
 * Pure data.
 */

export type GroupId = "tech" | "semis" | "finance" | "health" | "energy" | "consumer" | "industry" | "private" | "themes" | "crypto" | "assets" | "macro" | "geopolitics";

export type Group = { id: GroupId; label: string; company: boolean };

/** In the order the chips and the Group sort show them. */
export const GROUPS: readonly Group[] = [
  { id: "tech", label: "Technology", company: true },
  { id: "semis", label: "Semiconductors", company: true },
  { id: "finance", label: "Finance", company: true },
  { id: "health", label: "Health", company: true },
  { id: "energy", label: "Energy", company: true },
  { id: "consumer", label: "Consumer", company: true },
  { id: "industry", label: "Industry and defence", company: true },
  { id: "private", label: "Private", company: false },
  { id: "themes", label: "Themes", company: false },
  { id: "crypto", label: "Crypto", company: false },
  { id: "assets", label: "Assets", company: false },
  { id: "macro", label: "Macro", company: false },
  { id: "geopolitics", label: "Geopolitics", company: false },
];

export const GROUP_IDS: ReadonlySet<string> = new Set(GROUPS.map((g) => g.id));

/**
 * A listed company's group from its sector (the SEC SIC code mapped to the
 * 11 GICS sector names, apps/web/scripts/sic-sectors.mjs, as the Graph's
 * Sector filter): Information Technology and Communication Services are
 * Technology, Financials and Real Estate are Finance, Energy and Utilities
 * are Energy, both Consumer sectors are Consumer, Industrials and Materials
 * are Industry and defence. Chip makers (SIC 3674) and the chip equipment
 * makers in SEMI_EXTRA are Semiconductors. Pure.
 */
export function groupForSector(ticker: string, sector: string | null, sic: number | null): GroupId {
  if (sic === 3674 || SEMI_EXTRA.has(ticker)) return "semis";
  switch (sector) {
    case "Information Technology":
    case "Communication Services":
      return "tech";
    case "Financials":
    case "Real Estate":
      return "finance";
    case "Health Care":
      return "health";
    case "Energy":
    case "Utilities":
      return "energy";
    case "Consumer Discretionary":
    case "Consumer Staples":
      return "consumer";
    default:
      return "industry";
  }
}

/** Chip equipment and design-software names whose SIC is not 3674 (3559, 3827, 3825, 7372). */
export const SEMI_EXTRA: ReadonlySet<string> = new Set(["AMAT", "LRCX", "KLAC", "TER", "CDNS", "SNPS", "ASML", "ENTG", "MKSI"]);

/**
 * Names the page reads live first when the stored table is missing (local
 * development): the largest companies by market value. Order matters only
 * for which come first.
 */
export const LIVE_FIRST: readonly string[] = [
  "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "BRK-B", "JPM",
  "LLY", "V", "WMT", "ORCL", "NFLX", "PLTR", "XOM", "MA", "COST", "AMD",
  "UNH", "JNJ", "BAC", "CRM", "INTC", "BA", "DIS", "MU", "COIN", "GS",
];

/**
 * S&P 500 companies Wikidata cannot map: their CIK and ticker sit on a
 * holding-company item with no English article (PayPal Holdings, Reddit
 * Inc.), the CIK sits on the item of the company's earlier name, or the
 * ticker is on two items (TKO and WWE). Set by hand, checked
 * against Wikipedia by the subjects script like the topics.
 */
export const COMPANY_TITLES: Readonly<Record<string, string>> = {
  PYPL: "PayPal",
  RDDT: "Reddit",
  FITB: "Fifth Third Bank",
  IBKR: "Interactive Brokers",
  TT: "Trane Technologies",
  LITE: "Lumentum",
  TKO: "TKO Group Holdings",
  // The CIK is on the company's older article (Hewlett-Packard, Dr Pepper Snapple Group).
  HPQ: "HP Inc.",
  KDP: "Keurig Dr Pepper",
};

export type CuratedSubject ={ title: string; label?: string; group: Exclude<GroupId, "tech" | "semis" | "finance" | "health" | "energy" | "consumer" | "industry"> };

export const CURATED: readonly CuratedSubject[] = [
  // Private companies (no ticker).
  { title: "OpenAI", group: "private" },
  { title: "Anthropic", group: "private" },
  { title: "SpaceX", group: "private" },
  { title: "SpaceXAI", label: "xAI", group: "private" },
  { title: "Stripe, LLC", label: "Stripe", group: "private" },
  { title: "Databricks", group: "private" },
  { title: "ByteDance", group: "private" },
  { title: "Shein", group: "private" },
  { title: "Epic Games", group: "private" },
  { title: "Revolut", group: "private" },
  { title: "Canva", group: "private" },
  { title: "Perplexity AI", label: "Perplexity", group: "private" },
  { title: "Mistral AI", group: "private" },
  { title: "Anduril Industries", label: "Anduril", group: "private" },
  { title: "Scale AI", group: "private" },
  { title: "Waymo", group: "private" },
  { title: "Neuralink", group: "private" },
  { title: "Safe Superintelligence Inc.", label: "Safe Superintelligence", group: "private" },
  { title: "Cerebras Systems", label: "Cerebras", group: "private" },
  { title: "Huawei", group: "private" },

  // Themes.
  { title: "Artificial intelligence", group: "themes" },
  { title: "ChatGPT", group: "themes" },
  { title: "Large language model", group: "themes" },
  { title: "Generative AI", group: "themes" },
  { title: "AI bubble", group: "themes" },
  { title: "Data center", group: "themes" },
  { title: "Quantum computing", group: "themes" },
  { title: "Humanoid robot", group: "themes" },
  { title: "Self-driving car", group: "themes" },
  { title: "Electric vehicle", group: "themes" },
  { title: "Nuclear power", group: "themes" },
  { title: "Small modular reactor", group: "themes" },
  { title: "Semaglutide", group: "themes" },
  { title: "Tirzepatide", group: "themes" },
  { title: "Rare-earth element", group: "themes" },
  { title: "Stablecoin", group: "themes" },
  { title: "Prediction market", group: "themes" },
  { title: "Meme stock", group: "themes" },
  { title: "Initial public offering", label: "IPO", group: "themes" },
  { title: "Layoff", group: "themes" },

  // Crypto.
  { title: "Bitcoin", group: "crypto" },
  { title: "Ethereum", group: "crypto" },
  { title: "Cryptocurrency", group: "crypto" },
  { title: "Solana (blockchain platform)", label: "Solana", group: "crypto" },
  { title: "XRP Ledger", label: "XRP", group: "crypto" },
  { title: "Dogecoin", group: "crypto" },
  { title: "Tether (cryptocurrency)", label: "Tether", group: "crypto" },
  { title: "Binance", group: "crypto" },

  // Assets.
  { title: "Gold as an investment", label: "Gold", group: "assets" },
  { title: "Silver as an investment", label: "Silver", group: "assets" },
  { title: "Price of oil", label: "Oil price", group: "assets" },
  { title: "Copper", group: "assets" },
  { title: "Natural gas", group: "assets" },
  { title: "Uranium", group: "assets" },
  { title: "S&P 500", group: "assets" },
  { title: "Nasdaq-100", group: "assets" },
  { title: "Dow Jones Industrial Average", label: "Dow Jones", group: "assets" },
  { title: "VIX", group: "assets" },
  { title: "United States Treasury security", label: "Treasuries", group: "assets" },
  { title: "United States dollar", label: "US dollar", group: "assets" },
  { title: "Japanese yen", group: "assets" },
  { title: "Euro", group: "assets" },
  { title: "Real estate", group: "assets" },
  { title: "Exchange-traded fund", label: "ETFs", group: "assets" },

  // Macro.
  { title: "Inflation", group: "macro" },
  { title: "Federal funds rate", group: "macro" },
  { title: "Federal Reserve", group: "macro" },
  { title: "Jerome Powell", group: "macro" },
  { title: "Recession", group: "macro" },
  { title: "Stagflation", group: "macro" },
  { title: "Unemployment", group: "macro" },
  { title: "Consumer price index", group: "macro" },
  { title: "Gross domestic product", label: "GDP", group: "macro" },
  { title: "Interest rate", group: "macro" },
  { title: "Yield curve", group: "macro" },
  { title: "Quantitative easing", group: "macro" },
  { title: "Tariff", group: "macro" },
  { title: "National debt of the United States", label: "US national debt", group: "macro" },
  { title: "Government shutdowns in the United States", label: "Government shutdowns", group: "macro" },
  { title: "Bank of Japan", group: "macro" },
  { title: "European Central Bank", group: "macro" },

  // Geopolitics.
  { title: "Strait of Hormuz", group: "geopolitics" },
  { title: "Taiwan Strait", group: "geopolitics" },
  { title: "Strait of Malacca", group: "geopolitics" },
  { title: "Bab al-Mandab Strait", label: "Bab al-Mandab", group: "geopolitics" },
  { title: "Suez Canal", group: "geopolitics" },
  { title: "Panama Canal", group: "geopolitics" },
  { title: "South China Sea", group: "geopolitics" },
  { title: "Russo-Ukrainian war (2022–present)", label: "War in Ukraine", group: "geopolitics" },
  { title: "Gaza war", group: "geopolitics" },
  { title: "Iran–Israel conflict", group: "geopolitics" },
  { title: "China–United States trade war", label: "US-China trade war", group: "geopolitics" },
  { title: "International sanctions during the Russian invasion of Ukraine", label: "Sanctions on Russia", group: "geopolitics" },
  { title: "Greenland", group: "geopolitics" },
  { title: "NATO", group: "geopolitics" },
  { title: "OPEC", group: "geopolitics" },
  { title: "Venezuela", group: "geopolitics" },
];
