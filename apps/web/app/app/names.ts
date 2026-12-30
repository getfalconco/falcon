/** The names of companies as one says them. SEC's list has "JPMORGAN CHASE & CO" and "APPLIED MATERIALS INC /DE". */

/** The state or the word SEC puts behind a name: "/DE/", "/NEW", "\DE\", "/ MA", "(DE)". Not the end of "Ascendis Pharma A/S". */
const BEHIND = /\s*[/\\]\s*[A-Z]{2,}[/\\]?$|\s*\([A-Z]{2}\)$|\s*[/\\]$/i;
const LEGAL = /[\s,&]+(?:incorporated|inc|corporation|corp|company|co|public|limited|ltd|plc|l\.?l\.?c|l\.?p|s\.?a|n\.?v|ag|se|ab|s\.?p\.?a|a[/ ]s|asa|oyj|pbc|sab|de|c\.?v)\.?$/i;
/** Words that are not written as "Word". */
const WORDS: Record<string, string> = Object.fromEntries(["JPMorgan", "UnitedHealth", "NVIDIA", "McDonald's", "Lowe's", "FedEx", "PayPal", "eBay", "PepsiCo", "ConocoPhillips", "AstraZeneca", "MetLife", "US", "USA", "of", "and", "the", "for", "in"].map((w) => [w.replace("'", "").toUpperCase(), w]));

const cased = (word: string, ticker: string, first: boolean) => {
  const known = WORDS[word];
  if (known && !(first && known === known.toLowerCase())) return known;
  // Initials: "KLA", "CVS", "AT&T", "II". A longer word that is the ticker as well is a word: "Five Below".
  if ((word.length < 4 && ticker.startsWith(word)) || !/[AEIOUY]/.test(word) || /[\d&.]/.test(word) || /^[IVX]+$/.test(word)) return word;
  return word.toLowerCase().replace(/(^|-)([a-z])/g, (_, before, letter) => before + letter.toUpperCase());
};

const without = (name: string, end: RegExp) => {
  for (let now = name; ; name = now) if ((now = name.replace(end, "").trim() || name) === name) return name;
};

/** "UnitedHealth Group", "Eli Lilly", "Applied Materials" */
export function companyName(filed: string, ticker = ""): string {
  const name = without(without(filed.trim(), BEHIND), LEGAL).replace(/[,.]+$/, "").replace(/ COM$/, "");
  return /[a-z]/.test(name) ? name : name.split(/\s+/).map((word, i) => cased(word, ticker, i === 0)).join(" ");
}

/** For a sentence: "UnitedHealth", "Lucid" */
export const shortName = (name: string) => without(name, /\s+(?:Group|Holdings?)$/i);
