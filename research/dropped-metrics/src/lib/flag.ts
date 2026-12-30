/**
 * The flagging rule. Pure, and point in time: `flagDrops(releases, t)` reads
 * releases[t] and earlier ones only.
 */
export type FlagMetric = { key: string[]; name: string; values: number[]; kind?: string; /** Words of the table heading above the row. */ context?: string[] };
export type FlagRow = { label: string; nums: number[] };
export type FlagRelease = {
  accession: string; period: string;
  /** Not empty: the release cannot show that something is missing. */
  unreadable: string;
  metrics: FlagMetric[];
  /** Word sets of every row and sentence that has a number. */
  bags: Set<string>[];
  /** Table rows, for the overlap of prior-period values. */
  rows: FlagRow[];
  /** Word sets of sentences that speak of a sale, exit or closure of a business. */
  exits: Set<string>[];
  /** Word sets of all sentences, and of those that point to another document. */
  mentions: Set<string>[];
  pointers: Set<string>[];
  /** The release announces the sale or separation of a business, or shows discontinued operations. */
  saleNews: boolean;
  discontinued: boolean;
  /** The release says that segments were realigned or earlier periods recast. */
  reshaped: boolean;
  /** An 8-K Item 2.01 (completed acquisition or disposition) was filed since the release before. */
  item201: boolean;
};
export type Flag = { metric: FlagMetric; seen: number; lastValues: number[]; firstSeen: string };
export type Why = "ok" | "short history" | "gap in releases" | "unreadable" | "abbreviated";
export type Result = { status: Why; tracked: FlagMetric[]; flags: Flag[]; renamed: { metric: FlagMetric; to: string }[]; seasonal: FlagMetric[]; sold: FlagMetric[]; moved: FlagMetric[]; reshaped: FlagMetric[] };

export const WINDOW = 8, NEED = 6, STRICT = 0.75, HISTORY = 0.6, COVER = 0.6, SHORT = 0.4;

const KEYWORD = /^(backlog|booktobill|booking|retention|churn|renewal|comparable|revpar|adr|occupancy|utilization|arpu|arr|acv|gmv|gtv|tpv|aum|mau|dau|volume|origination|order|customer|subscriber|user|member|account|store|restaurant|location|community|home|unit|patient|feet|visit|admission|census|production|throughput|delivery|shipment|traffic|transaction|enrollment|student|headcount|employee|rpo|oz|ton|bbl|boe|mboe|mmcf|bcf|mwh|gwh|mw|tractor|truck|trailer|mile|dayrate|aircraft|passenger|merchant|consultant|advisor|agent|clinic|hotel|room|ratio)$/;
const weight = (w: string): number => (KEYWORD.test(w) ? 2 : 1);

function editOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}
/** Same word, one typing slip apart, or one the beginning of the other ("restaurant", "restaurants'"). */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  return editOne(a, b) || (a.length >= 6 && b.length >= 6 && (a.startsWith(b) || b.startsWith(a)));
}
export function similarity(a: readonly string[], b: readonly string[]): number {
  const hit = a.filter((x) => b.some((y) => sameWord(x, y))).length;
  return hit / (a.length + b.length - hit || 1);
}
export const sameMetric = (a: readonly string[], b: readonly string[]): boolean => similarity(a, b) >= STRICT;

/** Words that companies swap for each other when they rename a line; only used to see whether a metric is still there. */
const SWAP = [["store", "restaurant", "unit", "club", "center", "clinic", "branch", "hotel"], ["customer", "subscriber", "user", "member", "account"], ["visit", "traffic", "transaction", "encounter"], ["volume", "shipment", "throughput"]];
const inBag = (w: string, bag: Set<string>): boolean => bag.has(w) || (w.length >= 5 && [...bag].some((x) => sameWord(w, x))) || SWAP.some((g) => g.includes(w) && g.some((x) => bag.has(x)));

/** How much of the metric's name a row or sentence covers; 0 when it has none of the name's operating words. */
export function coverage(key: readonly string[], bag: Set<string>): number {
  let all = 0, hit = 0, keyAll = 0, keyHit = 0;
  for (const w of key) {
    const g = weight(w);
    const has = inBag(w, bag);
    all += g;
    if (g > 1) keyAll++;
    if (has) { hit += g; if (g > 1) keyHit++; }
  }
  if (keyAll && !keyHit) return 0;
  return all ? hit / all : 0;
}
export const stillThere = (key: readonly string[], r: FlagRelease): boolean =>
  r.metrics.some((m) => sameMetric(key, m.key)) || r.bags.some((b) => coverage(key, b) >= COVER);

const digits = (v: number) => String(Math.abs(v)).replace(/^0\.?0*/, "").replace(".", "").replace(/0+$/, "").length;

/** The row in `now` that shows the metric's earlier value under a name the previous release did not have. */
export function renamedTo(metric: FlagMetric, history: { value: number }[], now: FlagRelease, before: FlagRelease): string | null {
  const old = new Set(before.rows.map((r) => r.label.toLowerCase()));
  for (const { value } of history) {
    if (digits(value) < 3) continue;
    for (const r of now.rows) if (!old.has(r.label.toLowerCase()) && r.nums.slice(1, 6).some((n) => Math.abs(n) === Math.abs(value))) return r.label;
  }
  return null;
}

const GENERIC = /^(average|company|cost|price|active|new|based|revenue|sale|net|gross|operation|segment|business|daily|adjusted|same|owned|operated|core|after|before|per|day|weighted|consolidated|estimated|organic|service|product|system|value|paid|paying|enterprise|recurring|installed|available|leased|open|opened|closed|domestic|international|united|state|north|america|other)$/;
/** The metric belongs to a business that the release (or the one before) says was sold, closed or left. */
export function businessLeft(m: FlagMetric, now: FlagRelease, last: FlagRelease): boolean {
  const own = [...m.key, ...(m.context ?? [])].filter((w) => !KEYWORD.test(w) && !GENERIC.test(w) && w.length > 2);
  if (!own.length) return false;
  return [...now.exits, ...last.exits].some((b) => own.filter((w) => b.has(w)).length >= Math.max(1, own.length / 2));
}

const inHistory = (key: readonly string[], r: FlagRelease): FlagMetric | null => r.metrics.find((x) => sameMetric(key, x.key)) ?? r.metrics.find((x) => similarity(key, x.key) >= HISTORY) ?? null;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export function flagDrops(releases: readonly FlagRelease[], t: number): Result {
  const none = (status: Why): Result => ({ status, tracked: [], flags: [], renamed: [], seasonal: [], sold: [], moved: [], reshaped: [] });
  const now = releases[t]!;
  if (t < WINDOW) return none("short history");
  const prev = releases.slice(t - WINDOW, t);
  const last = prev.at(-1)!;
  if (daysBetween(last.period, now.period) > 120) return none("gap in releases");
  if (now.unreadable) return none("unreadable");
  // A release with less than 40% of the usual table rows is a short form; what it lacks says nothing about one metric.
  const usual = prev.map((r) => r.rows.length).sort((a, b) => a - b)[WINDOW / 2]!;
  if (now.rows.length < SHORT * usual) return none("abbreviated");
  const yearAgo = prev.find((r) => Math.abs(daysBetween(r.period, now.period) - 365) < 25) ?? null;
  const out: Result = { status: "ok", tracked: [], flags: [], renamed: [], seasonal: [], sold: [], moved: [], reshaped: [] };
  for (const m of last.metrics) {
    const hits = prev.map((r) => inHistory(m.key, r));
    const seen = hits.filter(Boolean).length;
    if (seen < NEED) continue;
    if (out.tracked.some((x) => sameMetric(x.key, m.key))) continue;
    out.tracked.push(m);
    // Gone also means that no sentence speaks of it, figures or not: a definition or a remark shows that it goes on under some name.
    if (stillThere(m.key, now) || now.mentions.some((b) => coverage(m.key, b) >= (m.kind === "bullet" ? COVER : 0.8))) continue;
    // A line shown in some fiscal quarters only: it was not in the same quarter a year ago either.
    if (yearAgo && !stillThere(m.key, yearAgo)) { out.seasonal.push(m); continue; }
    const ya = yearAgo?.metrics.find((x) => sameMetric(m.key, x.key));
    const to = renamedTo(m, [ya?.values[0], m.values[0]].filter((v): v is number => v !== undefined).map((value) => ({ value })), now, last);
    if (to) { out.renamed.push({ metric: m, to }); continue; }
    if (now.pointers.some((b) => coverage(m.key, b) >= 0.5)) { out.moved.push(m); continue; }
    if (now.item201 || now.saleNews || (now.discontinued && !last.discontinued) || businessLeft(m, now, last)) { out.sold.push(m); continue; }
    if (now.reshaped && !last.reshaped) { out.reshaped.push(m); continue; }
    out.flags.push({ metric: m, seen, lastValues: m.values, firstSeen: prev[hits.findIndex(Boolean)]!.period });
  }
  return out;
}
