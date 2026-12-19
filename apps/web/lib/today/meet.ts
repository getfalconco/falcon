/**
 * Pure: the text of "Meet Falcon", the first post in the Today feed
 * (today/TodayFeed.tsx). Fixed parts are code templates; the middle is built
 * from the member's own holdings:
 *
 *   1. the greeting with the member's first name;
 *   2. what Falcon will do, and its paper version of the portfolio (fixed);
 *   3. "I already went through your four positions. Two things stood out.";
 *   4. up to two findings, most significant first:
 *        story        two to four holdings that are at least STORY_MIN_SHARE
 *                     of the portfolio together and ride on one story. The
 *                     story phrase is the only text a model may write (one
 *                     Sonnet call per member, ./meet-server.ts), checked by
 *                     ./meet-check.ts; without it, two or more stocks in one
 *                     sector (Yahoo's asset profile) say it in code's words.
 *        look-through a stock held directly and inside a fund the member
 *                     holds: direct weight + fund weight x the stock's weight
 *                     in the fund (the fund's top holdings, Yahoo), when that
 *                     adds LOOK_MIN_ADD points or more.
 *        other        when those two leave room: Falcon's first-look
 *                     candidates (lib/first-look/candidates.ts: a shared key
 *                     supplier, an event in the next 14 days, the past
 *                     year's return against the benchmark, then a material
 *                     story or filing last), in Falcon's own words
 *                     (./meet-server.ts extrasOf: never a pasted headline).
 *      The count line says exactly how many findings follow.
 *   5. the closing question: the biggest loss from cost basis when it is
 *      BIG_LOSS or more, else the largest position. The answer is kept as
 *      the member's thesis for that ticker (user_metadata.analyst_theses_v1).
 *
 * Every number is computed in code from weights (percent of the portfolio,
 * cash included) and returns since cost; no money amount is in the text, so
 * hiding values changes nothing. A holding's weight is said once in the post:
 * a later finding or the question leaves it out. The post for a member with
 * no portfolio yet is `introParagraphs`.
 */

/* ------------------------------------------------------------------ inputs */

/** A position as Meet Falcon reads it (cash and options are left out). */
export type MeetHolding = {
  ticker: string;
  /** The company or fund name ("Apple Inc."), empty when unknown. */
  name: string;
  /** "stock", "etf", "fund", "adr", "crypto", ... */
  kind: string;
  /** Percent of the whole portfolio, cash included. */
  weight: number;
  /** Return since what was paid, percent; null without a cost basis. */
  sinceCost: number | null;
};

/** One line of a fund's top holdings: the stock's symbol and its weight in the fund, percent. */
export type FundLine = { symbol: string; pct: number };

/**
 * One of code's other findings in Falcon's own words, figures rendered and
 * rounded. `weightOf`: the holding whose weight the post adds after it,
 * unless an earlier paragraph already said it.
 */
export type MeetExtra = { kind: "overlap" | "event" | "return" | "news"; text: string; weightOf?: string };

/** What the server adds: the story the model named (already checked), the funds' top holdings, sectors and code's other findings. */
export type MeetFacts = {
  story: { tickers: string[]; phrase: string } | null;
  /** By fund ticker (Yahoo's fund top holdings). */
  funds: Record<string, FundLine[]>;
  /** By stock ticker (Yahoo's asset profile sector), for the code fallback. */
  sectors: Record<string, string>;
  /** Other findings, most notable first, already written by code with their figures (first-look candidates). */
  extras: MeetExtra[];
};

const FUND_KINDS = new Set(["etf", "fund"]);
export const isFund = (h: Pick<MeetHolding, "kind">) => FUND_KINDS.has(h.kind);
const norm = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

/** A position row of the Today overview as Meet Falcon reads it (TodayPositions model rows). */
export type MeetRow = { ticker: string | null; symbol: string; name: string; kind: string; value: number | null; weight: number | null; unrealizedPct: number | null };

/** Pure: the overview's rows as Meet Falcon's holdings: valued, weighed positions, options and cash left out, one per ticker. */
export function meetHoldingsOf(rows: readonly MeetRow[]): MeetHolding[] {
  const by = new Map<string, MeetHolding>();
  for (const r of rows) {
    if (r.kind === "option" || r.kind === "cash" || r.value === null || r.weight === null || !(r.weight > 0)) continue;
    const ticker = (r.ticker ?? r.symbol).trim().toUpperCase();
    const prev = by.get(norm(ticker));
    if (prev) {
      // The same ticker in two rows (another group): one position, the weights added, no single return since cost.
      by.set(norm(ticker), { ...prev, weight: prev.weight + r.weight, sinceCost: null });
      continue;
    }
    by.set(norm(ticker), { ticker, name: r.name, kind: r.kind, weight: r.weight, sinceCost: r.unrealizedPct });
  }
  return [...by.values()].sort((a, b) => b.weight - a.weight);
}

/* ------------------------------------------------------------------ words */

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** "four", digits past twelve. */
export function numberWord(n: number): string {
  return SMALL[n] ?? String(n);
}

/** "XAR", "XAR and MP", "XAR, MP and AAPL". */
export function listText(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A share of the portfolio in words where words are exact enough: "almost half", "more than a third of", else "41% of". */
export function shareWords(pct: number): string {
  if (pct >= 35 && pct < 40) return "more than a third of";
  if (pct >= 43 && pct < 49.5) return "almost half";
  if (pct >= 49.5 && pct <= 50.5) return "half";
  if (pct > 50.5 && pct < 57) return "just over half";
  if (pct >= 57 && pct < 65) return "more than half";
  if (pct >= 65 && pct < 70) return "about two thirds of";
  return `${Math.round(pct)}% of`;
}

/** "Apple Inc." -> "Apple", "MP Materials Corp" -> "MP Materials"; the ticker when there is no name. */
export function companyName(name: string, ticker: string): string {
  const s = name
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/,?\s+(Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Ltd\.?|Limited|plc|PLC|N\.V\.|S\.A\.|AG|SE|Holdings?|Group|Class [A-C]|Common Stock|Ordinary Shares)(?=$|[\s,])/g, "")
    .replace(/[,.\s]+$/, "")
    .trim();
  return s || ticker;
}

/** A weight with one decimal: "28.5%". */
const pct1 = (n: number) => `${n.toFixed(1)}%`;

/* ------------------------------------------------------------------ fixed parts */

/** The greeting; without a name, "Hi, I'm Falcon, your analyst." */
export function greetingLine(name: string | null): string {
  const n = name?.replace(/\s+/g, " ").trim();
  return n ? `Hi ${n}, I'm Falcon, your analyst.` : "Hi, I'm Falcon, your analyst.";
}

export const WATCH_LINE =
  "From now on I'll watch your portfolio every day: the filings, the news and the earnings behind every stock you own. I'll write to you here before the market opens, and whenever something important happens.";

export const PAPER_LINE =
  "I also keep my own paper version of your portfolio. When my research points somewhere, I'll trade that version, not yours, and tell you why. Treat those trades as ideas to look into, not advice. The decisions on your real money are always yours.";

/** The fixed sentence after a story finding (the member's own wording). */
export const STORY_TURNS = "If that story turns, they will likely fall together.";

/** The first post for a member with no portfolio yet: what Falcon will do, and the paper portfolio to start from. */
export function introParagraphs(name: string | null): string[] {
  return [
    greetingLine(name),
    "Once your portfolio is connected, I'll watch it every day: the filings, the news and the earnings behind every stock you own. I'll write to you here before the market opens, and whenever something important happens.",
    "I'll also keep my own paper version of your portfolio. When my research points somewhere, I'll trade that version, not yours, and tell you why. Treat those trades as ideas to look into, not advice. The decisions on your real money are always yours.",
    "If you don't have a portfolio yet, we can start from scratch with a paper portfolio.",
  ];
}

/** Together at least this share of the portfolio for a story finding. */
export const STORY_MIN_SHARE = 35;

/* ------------------------------------------------------------------ findings */

/**
 * How a finding is written: whether it is the second one, and the holdings
 * whose weight the post has already said (normalized tickers); `text` adds
 * the ones it says.
 */
export type MeetSay = { second: boolean; said: Set<string> };

export type MeetFinding = { kind: "story" | "sector" | "lookthrough" | "other"; text: (say: MeetSay) => string };

/** The model's story as a finding (already checked). */
function storyFinding(story: { tickers: string[]; phrase: string }, holdings: readonly MeetHolding[]): MeetFinding {
  const rows = story.tickers.map((t) => holdings.find((h) => norm(h.ticker) === norm(t))!).sort((a, b) => b.weight - a.weight);
  const share = rows.reduce((s, h) => s + h.weight, 0);
  return {
    kind: "story",
    text: () => `${listText(rows.map((h) => h.ticker))} are ${shareWords(share)} your portfolio, and they ride on the same story: ${story.phrase}. ${STORY_TURNS}`,
  };
}

/** Code's fallback: the largest sector two or more stocks share, when together at least STORY_MIN_SHARE. Pure. */
export function sectorFinding(holdings: readonly MeetHolding[], sectors: Readonly<Record<string, string>>): MeetFinding | null {
  const by = new Map<string, MeetHolding[]>();
  for (const h of holdings) {
    const s = sectors[norm(h.ticker)] ?? sectors[h.ticker];
    if (!s || isFund(h)) continue;
    by.set(s, [...(by.get(s) ?? []), h]);
  }
  const best = [...by.entries()]
    .filter(([, rows]) => rows.length >= 2)
    .map(([sector, rows]) => ({ sector, rows: rows.sort((a, b) => b.weight - a.weight), share: rows.reduce((s, h) => s + h.weight, 0) }))
    .filter((g) => g.share >= STORY_MIN_SHARE)
    .sort((a, b) => b.share - a.share)[0];
  if (!best) return null;
  return {
    kind: "sector",
    text: () => `${listText(best.rows.map((h) => h.ticker))} are ${shareWords(best.share)} your portfolio, and they are all in one sector, ${best.sector}. If that sector turns, they will likely fall together.`,
  };
}

/** Look-through adds less than this (percentage points): not worth saying. */
export const LOOK_MIN_ADD = 1;

export type LookThrough = { ticker: string; name: string; direct: number; total: number; funds: string[] };

/** The stock whose weight grows most once the funds' holdings are counted (direct + fund weight x its weight in the fund), when that adds LOOK_MIN_ADD points or more. Pure. */
export function lookThrough(holdings: readonly MeetHolding[], funds: Readonly<Record<string, readonly FundLine[]>>): LookThrough | null {
  const held = holdings.filter((h) => !isFund(h));
  const fundRows = holdings.filter(isFund);
  let best: LookThrough | null = null;
  for (const s of held) {
    let add = 0;
    const via: { ticker: string; add: number }[] = [];
    for (const f of fundRows) {
      const line = (funds[f.ticker] ?? funds[norm(f.ticker)] ?? []).find((l) => norm(l.symbol) === norm(s.ticker));
      if (!line || !(line.pct > 0)) continue;
      const a = (f.weight * line.pct) / 100;
      add += a;
      via.push({ ticker: f.ticker, add: a });
    }
    if (add < LOOK_MIN_ADD) continue;
    if (!best || add > best.total - best.direct) best = { ticker: s.ticker, name: companyName(s.name, s.ticker), direct: s.weight, total: s.weight + add, funds: via.sort((a, b) => b.add - a.add).map((v) => v.ticker) };
  }
  return best;
}

function lookFinding(l: LookThrough): MeetFinding {
  const holds = l.funds.length === 1 ? "holds" : "hold";
  return {
    kind: "lookthrough",
    text: ({ second, said }) => {
      said.add(norm(l.ticker));
      return `Your ${l.name} exposure is${second ? " also" : ""} bigger than it looks. ${l.ticker} is ${pct1(l.direct)} on its own, but ${listText(l.funds)} ${holds} ${l.name} too, so you're closer to ${Math.round(l.total)}%.`;
    },
  };
}

/** At most this many findings. */
export const MAX_FINDINGS = 2;

/** The order code's other findings fill the room in: what ties holdings together first, a news line last. */
const EXTRA_ORDER: Record<MeetExtra["kind"], number> = { overlap: 0, event: 1, return: 2, news: 3 };

/** One of code's other findings, with the weight of its holding when the post has not said it yet. */
function extraFinding(x: MeetExtra, holdings: readonly MeetHolding[]): MeetFinding {
  return {
    kind: "other",
    text: ({ said }) => {
      const h = x.weightOf ? holdings.find((r) => norm(r.ticker) === norm(x.weightOf!)) : undefined;
      if (!h || said.has(norm(h.ticker))) return x.text;
      said.add(norm(h.ticker));
      return `${x.text} ${h.ticker} is ${pct1(h.weight)} of your portfolio.`;
    },
  };
}

/** Up to two findings: the shared story (the model's, checked, else code's sector), the hidden look-through exposure, then code's other findings (a news line last). Pure. */
export function meetFindings(holdings: readonly MeetHolding[], facts: MeetFacts): MeetFinding[] {
  const out: MeetFinding[] = [];
  const held = facts.story && facts.story.tickers.every((t) => holdings.some((h) => norm(h.ticker) === norm(t)));
  const story = held ? storyFinding(facts.story!, holdings) : sectorFinding(holdings, facts.sectors);
  if (story) out.push(story);
  const look = lookThrough(holdings, facts.funds);
  if (look) out.push(lookFinding(look));
  const extras = facts.extras.map((x, i) => ({ x, i })).sort((a, b) => EXTRA_ORDER[a.x.kind] - EXTRA_ORDER[b.x.kind] || a.i - b.i);
  for (const { x } of extras) {
    if (out.length >= MAX_FINDINGS) break;
    out.push(extraFinding(x, holdings));
  }
  return out.slice(0, MAX_FINDINGS);
}

/* ------------------------------------------------------------------ question */

/** A loss the question goes to from this (percent below cost); a smaller one leaves it to the largest position. */
export const BIG_LOSS = 10;

export type MeetQuestion = { ticker: string; text: string };

const WHY = "Why did you buy it? Once I know your reason, I'll watch for anything that supports it or breaks it.";

/**
 * The biggest loss from cost basis when it is BIG_LOSS or more (the strongest
 * "why did you buy it"), else the largest position; null without positions.
 * `said`: holdings whose weight the post already gave (normalized tickers),
 * left out here. Pure.
 */
export function meetQuestion(holdings: readonly MeetHolding[], said: ReadonlySet<string> = new Set()): MeetQuestion | null {
  const loss = holdings.filter((h) => h.sinceCost !== null && h.sinceCost <= -BIG_LOSS).sort((a, b) => a.sinceCost! - b.sinceCost! || b.weight - a.weight)[0];
  if (loss) return { ticker: loss.ticker, text: `${loss.ticker} is your biggest loss so far, down ${Math.round(Math.abs(loss.sinceCost!))}% from what you paid. ${WHY}` };
  const top = [...holdings].sort((a, b) => b.weight - a.weight)[0];
  if (!top) return null;
  const only = holdings.length === 1;
  const weight = only || said.has(norm(top.ticker)) ? "" : `, ${pct1(top.weight)} of your portfolio`;
  return { ticker: top.ticker, text: `${top.ticker} is your ${only ? "only" : "largest"} position${weight}. ${WHY}` };
}

/* ------------------------------------------------------------------ the post */

/** "Two things stood out.", "One thing stood out.", or nothing yet: always the number of findings that follow. */
export function stoodLine(count: number): string {
  if (count <= 0) return "Nothing stood out yet. I'll tell you here when something does.";
  if (count === 1) return "One thing stood out.";
  const n = numberWord(count);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} things stood out.`;
}

/** The middle of the post (the count line, then each finding's paragraph) and the question, each weight said once. Pure. */
export function meetText(holdings: readonly MeetHolding[], facts: MeetFacts): { middle: string[]; question: MeetQuestion | null; findings: MeetFinding[] } {
  const n = holdings.length;
  const findings = meetFindings(holdings, facts);
  const said = new Set<string>();
  const paragraphs = findings.map((f, i) => f.text({ second: i > 0, said }));
  const went = n === 1 ? "I already went through your position." : `I already went through your ${numberWord(n)} positions.`;
  return { middle: [`${went} ${stoodLine(paragraphs.length)}`, ...paragraphs], question: meetQuestion(holdings, said), findings };
}

/** The middle of the post: the count line, then each finding's paragraph. Pure. */
export function meetMiddle(holdings: readonly MeetHolding[], facts: MeetFacts): string[] {
  return meetText(holdings, facts).middle;
}

/** Which positions the post was written for: it is written again only when this changes. */
export function positionsKey(holdings: readonly Pick<MeetHolding, "ticker">[]): string {
  return [...new Set(holdings.map((h) => norm(h.ticker)))].sort().join(",");
}

/** What is kept as user_metadata.analyst_meet_v1 (small: user_metadata rides in the access token). */
export type MeetRecord = {
  version: 1;
  /** positionsKey of the holdings it was written for. */
  key: string;
  at: string;
  /** The middle paragraphs (count line and findings). */
  middle: string[];
  question: MeetQuestion | null;
  /** Where the story finding's words came from: the model's checked phrase, code's sector sentence, or no story. */
  story: "model" | "code" | "none";
  model: string | null;
  costUsd: number;
  answered: boolean;
};

const MAX_PARAGRAPH = 600;

/** A kept record, or null when it is not one. Pure. */
export function meetRecordOf(raw: unknown): MeetRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<MeetRecord>;
  if (r.version !== 1 || typeof r.key !== "string" || !Array.isArray(r.middle) || !r.middle.length || r.middle.length > 4 || !r.middle.every((m) => typeof m === "string" && m.length <= MAX_PARAGRAPH)) return null;
  const q = r.question && typeof r.question === "object" && typeof r.question.ticker === "string" && typeof r.question.text === "string" ? { ticker: r.question.ticker, text: r.question.text.slice(0, MAX_PARAGRAPH) } : null;
  return { version: 1, key: r.key, at: String(r.at ?? ""), middle: r.middle, question: q, story: r.story === "model" || r.story === "code" ? r.story : "none", model: typeof r.model === "string" ? r.model : null, costUsd: typeof r.costUsd === "number" ? r.costUsd : 0, answered: r.answered === true };
}

/** The record for these holdings and facts. Pure. */
export function buildMeetRecord(x: { holdings: readonly MeetHolding[]; facts: MeetFacts; model: string | null; costUsd: number; nowMs: number }): MeetRecord {
  const { middle, question, findings } = meetText(x.holdings, x.facts);
  const story = findings.some((f) => f.kind === "story") ? "model" : findings.some((f) => f.kind === "sector") ? "code" : "none";
  return { version: 1, key: positionsKey(x.holdings), at: new Date(x.nowMs).toISOString(), middle, question, story, model: x.model, costUsd: x.costUsd, answered: false };
}

/** Facts with nothing found: what the browser shows when the route cannot be reached (code only, never kept). */
export const NO_FACTS: MeetFacts = { story: null, funds: {}, sectors: {}, extras: [] };

/** The whole post: greeting, the fixed paragraphs, the kept middle and the question. Pure. */
export function meetParagraphs(name: string | null, record: Pick<MeetRecord, "middle" | "question">): string[] {
  return [greetingLine(name), WATCH_LINE, PAPER_LINE, ...record.middle, ...(record.question ? [record.question.text] : [])];
}

/** What the reply box becomes once the member answers. */
export const answeredLine = (ticker: string) => `Saved your reason for ${ticker}. I'll watch for anything that supports it or breaks it.`;

/** The holdings from the browser as the server reads them: tickers, names, kinds, weights and returns since cost only. Pure. */
export function cleanMeetHoldings(raw: unknown, max = 40): MeetHolding[] {
  if (!Array.isArray(raw)) return [];
  const out: MeetHolding[] = [];
  for (const x of raw.slice(0, max)) {
    if (!x || typeof x !== "object") continue;
    const h = x as Record<string, unknown>;
    const ticker = typeof h.ticker === "string" ? h.ticker.trim().toUpperCase() : "";
    const weight = typeof h.weight === "number" && Number.isFinite(h.weight) ? h.weight : NaN;
    if (!/^[A-Z0-9.\-^=]{1,15}$/.test(ticker) || !(weight > 0) || weight > 100) continue;
    if (out.some((o) => norm(o.ticker) === norm(ticker))) continue;
    const sinceCost = typeof h.sinceCost === "number" && Number.isFinite(h.sinceCost) && Math.abs(h.sinceCost) < 10_000 ? h.sinceCost : null;
    const kind = typeof h.kind === "string" && /^[a-z]{1,12}$/.test(h.kind) ? h.kind : "stock";
    if (kind === "option" || kind === "cash") continue;
    out.push({ ticker, name: typeof h.name === "string" ? h.name.replace(/[\u0000-\u001f]+/g, " ").slice(0, 80) : "", kind, weight, sinceCost });
  }
  return out.sort((a, b) => b.weight - a.weight);
}
