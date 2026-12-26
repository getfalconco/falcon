/**
 * Checks a cited figure against the text or data it is said to come from.
 * News processing (run.ts) uses it to drop every key fact
 * whose number is not in its source.
 *
 *  - verifyCitation (no model call): the cited number must match the field
 *    (or, failing that, a value somewhere in the result) at the precision
 *    shown, tolerant to Turkish and English formats ("%58,9", "$1,2 mlr",
 *    "-0,8 puan", "1,234.5"). Document text (a filing with its exhibits, an
 *    article) is read to its end, each figure in its own units or its
 *    table's declared unit ("in thousands"); a cited figure without a unit
 *    matches only the same figure as written, unless the caller declares one.
 *    A figure missing from a copy stored cut short is "unchecked", not a mismatch.
 *  - Signs: "-$60.8M", "−60.8", "negative $60.8 million", "$(60.8) million" and a table's "(60,798)" are
 *    negative. A signed citation must agree in sign; an unsigned one matches the size, unless the caller
 *    says the wording allows no negative (negOk false). A negative citation matches a positive figure the
 *    source itself calls a loss ("net loss of $76.8 million").
 *  - Not numbers: identifiers are neither cited figures nor source figures: form names ("10-K", "8-K",
 *    "S-1", "424B4"), exhibit, item, section and note numbers ("Exhibit 99.1", "Items 2.02 and 9.01"),
 *    CIKs, accession and file numbers, footnote marks ("EBITDA(1)"), and identifier fields (`id`, `cik`).
 *    Per-share and par-value figures ("$0.001 par value", "$1 per share") and one-digit figures are never
 *    scaled by a table's declared unit, so a stray "$1" verifies nothing but "$1" itself.
 *  - dataNumbers finds the data-like numbers of a text (%, currency, multiples, decimals; not dates or
 *    plain counts).
 *
 * Pure.
 */

export type SourceBlock = { label: string; dataset?: string; as_of?: string; fetched_at?: string; url?: string };
export type CiteStatus = "verified" | "mismatch" | "unresolved" | "unchecked";
/** One citation in the reply, checked against its source. */
export type CiteCheck = {
  ref: string;
  field?: string;
  label: string;
  status: CiteStatus;
  /** The path of the value it matched (or the named field's, on a mismatch). */
  path?: string;
  /** The raw value at `path`. */
  value?: number | string;
  /** Why it is not verified, or how it matched. */
  note?: string;
  tool?: string;
  cmd?: string;
  source?: SourceBlock;
  /** The part of the tool result around the value (JSON or the audit's line). */
  excerpt?: string;
  /** The source document of that value (an SEC filing), when the result names one. */
  url?: string;
};
/** Where a source's data comes from, for an icon or a chip. `computed`: Falcon computed it from inputs the source line names. */
export type SourceKind = "databento" | "opra" | "sec" | "yahoo" | "falcon" | "computed" | "audit" | "other";
/**
 * Where one group of a tool result's figures comes from, when a result mixes sources (the result's `sources` list):
 * `covers` are field paths without indices ("valuation.peTtm", "events.stock_d0"; a trailing * matches a key
 * prefix, "events.abn*"), `when` a row's own field ("prices": "mixed"), matched on the nearest enclosing object
 * that has it. The most specific match names a cited figure's source; a figure no group covers has the result's
 * own `source`. A label that starts with "Computed" is a figure Falcon computed from the inputs it names.
 */
export type FieldSource = { covers: string[]; label?: string; dataset?: string; as_of?: string | null; fetched_at?: string; url?: string; when?: Record<string, string> };
/** A tool result the reply can cite. `data` is the parsed JSON, or the text (the audit's summary). */
export type SourceEntry = { id: string; name: string; input: unknown; ok: boolean; data: unknown; source: SourceBlock; cmd?: string };

/* ------------------------------------------------------------------ sources */

const DATASETS: [RegExp, string][] = [
  [/EQUS\.SUMMARY/i, "Databento EQUS.SUMMARY"],
  [/XNAS\.ITCH/i, "Databento XNAS.ITCH"],
  [/OPRA/i, "OPRA (Databento OPRA.PILLAR)"],
  [/XBRL/i, "SEC XBRL company facts"],
  [/full-text search/i, "SEC EDGAR full-text search"],
  [/Form 4/i, "SEC EDGAR Form 4"],
  [/EDGAR/i, "SEC EDGAR"],
  [/Yahoo/i, "Yahoo Finance"],
  [/Sightings/i, "Falcon Sightings"],
  [/graph/i, "Falcon filing graph"],
];

/** The entry whose pattern the text names first (a line such as "SEC XBRL ...; price from Yahoo" is SEC's). */
function firstNamed<T>(rules: readonly [RegExp, T][], text: string): T | undefined {
  let best: { at: number; v: T } | undefined;
  for (const [re, v] of rules) {
    const at = text.search(re);
    if (at >= 0 && (!best || at < best.at)) best = { at, v };
  }
  return best?.v;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, n = 200): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
const SEC_URL = /^https:\/\/(?:www\.)?sec\.gov\//i;

type Provider = "opra" | "databento" | "sec" | "yahoo" | "falcon";
const PROVIDERS: [RegExp, Provider][] = [
  [/\bOPRA\b/i, "opra"],
  [/Databento|EQUS\.SUMMARY|XNAS\.ITCH/i, "databento"],
  [/\bSEC\b|EDGAR|XBRL/i, "sec"],
  [/Yahoo/i, "yahoo"],
  [/Falcon/i, "falcon"],
];
export const PROVIDER_DOMAIN: Record<Provider, string> = { opra: "databento.com", databento: "databento.com", sec: "sec.gov", yahoo: "finance.yahoo.com", falcon: "getfalcon.co" };
/** A label for a figure Falcon computed: it names its inputs. */
export const COMPUTED = /^computed\b/i;

/** The data providers a source line names, in the order it names them (OPRA via Databento is OPRA's). */
export function providersIn(text: string): Provider[] {
  const hits: { at: number; p: Provider }[] = [];
  for (const [re, p] of PROVIDERS) {
    const g = new RegExp(re.source, "gi");
    for (let m = g.exec(text); m; m = g.exec(text)) hits.push({ at: m.index, p });
  }
  const out: Provider[] = [];
  for (const h of hits.sort((a, b) => a.at - b.at)) if (!out.includes(h.p)) out.push(h.p);
  // Databento's OPRA feed is one source.
  return out.includes("opra") ? out.filter((p) => p !== "databento") : out;
}

/**
 * A source's kind and the domain to show for it: the provider its label names first (a line names its main
 * source first), or, for a figure Falcon computed ("Computed by Falcon from ..."), `computed` with its inputs'
 * domains. Never a provider the line only mentions after the main one.
 */
export function sourceKind(name: string, source: SourceBlock): { kind: SourceKind; domain?: string } {
  if (name === "audit_run") return { kind: "audit" };
  const l = `${source.label} ${source.dataset ?? ""}`;
  if (COMPUTED.test(source.label)) {
    const inputs = Array.from(new Set(providersIn(source.label.replace(/^computed by falcon\b/i, "")).filter((p) => p !== "falcon").map((p) => PROVIDER_DOMAIN[p])));
    return { kind: "computed", domain: inputs.length ? inputs.join(" + ") : PROVIDER_DOMAIN.falcon };
  }
  const first = providersIn(l)[0];
  if (first) return { kind: first, domain: PROVIDER_DOMAIN[first] };
  if (name.startsWith("falcon_") || name === "earnings_events" || name === "load_events" || name === "load_graph" || name === "event_backtest") return { kind: "falcon", domain: PROVIDER_DOMAIN.falcon };
  return { kind: "other" };
}

/* ------------------------------------------------------------------ field sources */

/** "events[3].stock_d0" -> ["events", 3, "stock_d0"]. */
const pathParts = (path: string): (string | number)[] => path.split(/\.|(?=\[)/).filter(Boolean).map((p) => (/^\[\d+\]$/.test(p) ? Number(p.slice(1, -1)) : p));

/** How specifically `cover` names the field at `keys` (its key path without indices): -1 when it does not. */
function coverScore(cover: string, keys: string[]): number {
  const segs = cover.split(".").filter(Boolean);
  if (!segs.length || segs.length > keys.length) return -1;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    if (s.endsWith("*") ? !keys[i]!.startsWith(s.slice(0, -1)) : s !== keys[i]) return -1;
  }
  return segs.length * 2 - (segs[segs.length - 1]!.endsWith("*") ? 1 : 0);
}

/** The objects around the value at `path`, nearest first. */
function enclosing(data: unknown, path: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let v: unknown = data;
  for (const p of pathParts(path)) {
    if (v && typeof v === "object" && !Array.isArray(v)) out.unshift(v as Record<string, unknown>);
    v = v && typeof v === "object" ? (v as Record<string | number, unknown>)[p] : undefined;
  }
  return out;
}

/** The result's `sources` list (malformed entries dropped). */
function fieldSources(data: unknown): FieldSource[] {
  const list = obj(data).sources;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x) => {
    const o = obj(x);
    const covers = Array.isArray(o.covers) ? o.covers.filter((c): c is string => typeof c === "string" && !!c) : [];
    const label = str(o.label, 200) ?? str(o.dataset, 200);
    if (!covers.length || !label) return [];
    const when = obj(o.when);
    return [{ covers, label, ...(str(o.dataset, 200) ? { dataset: str(o.dataset, 200) } : {}), ...(str(o.as_of, 60) ? { as_of: str(o.as_of, 60) } : {}), ...(str(o.fetched_at, 40) ? { fetched_at: str(o.fetched_at, 40) } : {}), ...(str(o.url, 400) ? { url: str(o.url, 400) } : {}), ...(Object.keys(when).length ? { when: Object.fromEntries(Object.entries(when).map(([k, v]) => [k, String(v)])) } : {}) }];
  });
}

/**
 * The source of the figure at `path` in a tool result: the most specific group of the result's `sources` that
 * covers it, else the result's own source. Pure.
 */
export function fieldSource(data: unknown, path: string | undefined, base: SourceBlock): SourceBlock {
  if (!path || typeof data !== "object" || data === null) return base;
  const keys = pathParts(path).filter((p): p is string => typeof p === "string");
  let best: { f: FieldSource; score: number } | null = null;
  let rows: Record<string, unknown>[] | null = null;
  for (const f of fieldSources(data)) {
    const score = Math.max(...f.covers.map((c) => coverScore(c, keys)));
    if (score < 0) continue;
    if (f.when) {
      rows ??= enclosing(data, path);
      const ok = Object.entries(f.when).every(([k, v]) => {
        const row = rows!.find((r) => k in r);
        return row !== undefined && String(row[k]) === v;
      });
      if (!ok) continue;
    }
    const s = score + (f.when ? 1 : 0);
    if (!best || s > best.score) best = { f, score: s };
  }
  if (!best) return base;
  const f = best.f;
  const label = f.label ?? f.dataset ?? base.label;
  const dataset = f.dataset ?? firstNamed(DATASETS, label);
  const as_of = f.as_of ?? base.as_of;
  const fetched_at = f.fetched_at ?? base.fetched_at;
  return { label, ...(dataset ? { dataset } : {}), ...(as_of ? { as_of } : {}), ...(fetched_at ? { fetched_at } : {}), ...(f.url && /^https:\/\//.test(f.url) ? { url: f.url } : {}) };
}

/* ------------------------------------------------------------------ numbers */

export type Shown = {
  /** Candidate values (an ambiguous "1,234" is 1234 or 1.234), each with its rounding tolerance and the decimals it is written to. */
  values: { v: number; tol: number; d: number }[];
  pct: boolean;
  pts: boolean;
  bps: boolean;
  scale: number;
  signed: boolean;
  /** No unit: not a rate, multiple or scaled amount ("(36)", "35,741", "$45,812"). */
  bare: boolean;
  /** Written with a currency sign ("$45.8M", "$(0.24)"). */
  cur?: boolean;
  /** A multiple ("2.5x"). */
  mult?: boolean;
  /**
   * For an unsigned cited figure: whether it may match a negative source figure by its size. checkReply sets it
   * from the reply's wording (true when it says loss, negative, fell ...); unset (a caller without the reply's
   * text) it may.
   */
  negOk?: boolean;
};

const SCALE: Record<string, number> = {
  k: 1e3, bin: 1e3, thousand: 1e3,
  m: 1e6, mn: 1e6, milyon: 1e6, million: 1e6,
  b: 1e9, bn: 1e9, mlr: 1e9, milyar: 1e9, billion: 1e9,
  t: 1e12, tn: 1e12, trilyon: 1e12, trillion: 1e12,
};
const SUFFIX = "%|×|x|bps|bp|baz puan|puan|pts|pp|mlr|milyar|milyon|trilyon|mn|bn|tn|bin|billion|million|trillion|thousand|usd|tl|[bmkt]";
/** A number as written in prose: sign, currency or a leading % (Turkish), digits with separators, a unit or scale. */
const NUMBER_RE = new RegExp(`(?<![\\p{L}\\p{N}_.,/:])([-+−–]\\s?)?(?:([$€£₺])\\s?|(%)\\s?)?([-+−])?(\\d(?:[\\d.,]*\\d)?)(?:\\s?(${SUFFIX})(?![\\p{L}\\p{N}]))?(?:\\s?(%))?`, "giu");

/** "1.234,5" / "1,234.5" / "58,9" / "1,234" (ambiguous) -> candidate values and their decimals. */
export function readDigits(s: string): { v: number; decimals: number }[] {
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  const plain = (x: string) => Number(x);
  if (commas && dots) {
    const dec = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    const group = dec === "," ? "." : ",";
    const [int, frac = ""] = s.split(group).join("").split(dec);
    return [{ v: plain(`${int}.${frac}`), decimals: frac.length }];
  }
  if (!commas && !dots) return [{ v: plain(s), decimals: 0 }];
  const sep = commas ? "," : ".";
  const parts = s.split(sep);
  if (parts.length > 2) return parts.slice(1).every((p) => p.length === 3) ? [{ v: plain(parts.join("")), decimals: 0 }] : [];
  const [a, b] = parts as [string, string];
  const decimal = { v: plain(`${a}.${b}`), decimals: b.length };
  // "1,234" or "1.234": thousands or three decimals; "0,123" can only be a decimal.
  return b.length === 3 && a !== "0" && a !== "-0" ? [{ v: plain(a + b), decimals: 0 }, decimal] : [decimal];
}

type Token = { text: string; start: number; end: number; shown: Shown; decorated: boolean; separators: boolean; digits: string };

/** A scale or unit right after an accounting negative's closing parenthesis ("$(60.8) million"). */
const AFTER_PAREN = new RegExp(`^\\s?\\)(?:\\s?(${SUFFIX})(?![\\p{L}\\p{N}]))?`, "iu");
/** A sign in words right before the figure ("negative $60.8 million", "eksi %2"). */
const NEG_WORD = /(?:^|[^\p{L}])(?:negative|minus|negatif|eksi)\s+$/iu;
/**
 * The words that make the number after them a name, not a figure ("Item 2.02", "Exhibit 99.1", "Section 3.1",
 * "Note 5", "Rule 424", "CIK 1760689", "File No. 001-38000"), including the rest of a list ("Items 2.02 and 9.01").
 */
const ID_WORD = /(?:^|[^\p{L}])(?:items?|exhibits?|ex|sections?|§+|rules?|notes?|parts?|schedules?|forms?|articles?|chapters?|regulations?|reg|cik|asc|asu|topics?|subtopics?|cusip|isin|pages?|pp?\.|footnotes?|suite|level|tier|phase|series|no\.|nos\.|numbers?|madde|bölüm)\s*[.:#-]?\s*(?:\d[\dA-Za-z.()-]{0,11}\s*(?:,|and|or|&|through|ve|veya)\s*)*$/iu;

/**
 * A number as written, or null when it is not a figure: an identifier (a form name such as "10-K", "S-1" or
 * "424B4", an item, exhibit or section number, a CIK, an accession or file number, a date's parts, a footnote
 * mark). Reads accounting negatives ("(60,798)", "$(60.8) million", "($0.24)") and a sign in words.
 */
function tokenAt(m: RegExpExecArray): Token | null {
  const [whole, lead, cur, pre, innerSign, inner, suf, post] = m;
  const input = m.input;
  const start = m.index + (whole.length - whole.trimStart().length);
  const end = m.index + whole.trimEnd().length;
  const lineStart = input.lastIndexOf("\n", start - 1) + 1;
  const before = input.slice(Math.max(lineStart, start - 48), start);
  const after = input.slice(end, end + 24);
  let unit = (suf ?? "").toLowerCase();
  let curr = !!cur;
  let textStart = start;
  let textEnd = end;
  // Accounting negatives: the figure alone inside parentheses, a currency sign and a scale word outside them.
  // "($45.8 million)" with its scale inside is an aside in prose, not a negative.
  let paren = false;
  const open = !lead && !innerSign && !pre && !post && !unit ? /(?:([$€£₺])\s?)?\(\s?$/u.exec(before) : null;
  const close = open ? AFTER_PAREN.exec(after) : null;
  if (open && close) {
    const outsideCur = !!open[1];
    // "EBITDA(1)": a footnote mark, not minus one.
    if (!curr && !outsideCur && /^\d$/.test(inner!) && /[\p{L})]\(\s?$/u.test(before)) return null;
    // "(2025)" is a year.
    if (!(!curr && !outsideCur && !unit && /^(19|20)\d\d$/.test(inner!))) {
      paren = true;
      if (outsideCur && !curr) {
        curr = true;
        textStart = start - before.length + open.index + (open[0].length - open[0].trimStart().length);
      }
      if (close[1] && !unit) {
        unit = close[1].toLowerCase();
        textEnd = end + close[0].length;
      }
    }
  }
  const pct = !!pre || unit === "%" || !!post;
  // Form names "424B" and "497K" read as billions and thousands otherwise.
  if (!curr && !pct && /^(424|497|485)$/.test(inner!) && (/^[bk]$/.test(unit) || /^\p{L}/u.test(after))) return null;
  const plain = !curr && !pct && !unit && !lead && !innerSign && !paren;
  if (plain) {
    // "424B4", "14A", "10b5-1": letters attached to the digits.
    if (/^\p{L}/u.test(after)) return null;
    // "10-K", "8-K", "20-F"; "S-1", "EX-99.1"; dates, accession, file and EIN numbers ("0001628280-26-072310").
    if (/^[-–]\p{L}{1,3}(?!\p{L})/u.test(after) || /[\p{L}\p{N}][-–]$/u.test(before) || /^[-–]\d/.test(after)) return null;
    // A leading zero: a CIK, an accession number, a code, not a figure ("0001760689", "09").
    if (/^0\d/.test(inner!)) return null;
    if (ID_WORD.test(before)) return null;
  }
  const pts = /^(puan|pts|pp)$/.test(unit) || unit === "baz puan";
  const bps = unit === "bps" || unit === "bp" || unit === "baz puan";
  const scale = SCALE[unit] ?? 1;
  const negWord = !lead && !innerSign && !paren && NEG_WORD.test(before);
  const neg = /[-−–]/.test(lead ?? "") || /[-−]/.test(innerSign ?? "") || paren || negWord;
  const digits = readDigits(inner!);
  if (!digits.length) return null;
  const values = digits.map((d) => ({ v: (neg ? -1 : 1) * d.v * scale, tol: 0.5 * 10 ** -d.decimals * scale * 1.0001 + 1e-12, d: d.decimals }));
  const signed = !!lead || !!innerSign || paren || negWord;
  const mult = unit === "x" || unit === "×";
  const decorated = pct || pts || bps || curr || scale !== 1 || mult || unit === "usd" || unit === "tl";
  const text = textStart !== start || textEnd !== end ? input.slice(textStart, textEnd) : whole.trim();
  return {
    text,
    start: textStart,
    end: textEnd,
    shown: { values, pct, pts: pts && !bps, bps, scale, signed, bare: !pct && !pts && !bps && scale === 1 && !mult, ...(curr ? { cur: true } : {}), ...(mult ? { mult: true } : {}) },
    decorated,
    separators: /[.,]/.test(inner!),
    digits: inner!,
  };
}

/** The first figure in a citation label ("%58,9", "$1,2 mlr", "-0,8 puan", "negative $60.8 million"), or null (an identifier such as "Item 2.02" is none). */
export function parseShown(label: string): Shown | null {
  const re = new RegExp(NUMBER_RE.source, NUMBER_RE.flags);
  for (let m = re.exec(label); m; m = re.exec(label)) {
    const t = tokenAt(m);
    if (t) return t.shown;
  }
  return null;
}

/** Whether source value `c` is the shown `w` (within `tol`) by size alone, its sign aside: an unsigned figure whose reply allows it (negOk), or a negative one the source calls a loss. */
const sizeMatch = (c: number, w: number, tol: number, b: Shown, loss = false): boolean => Math.abs(Math.abs(c) - Math.abs(w)) <= tol && ((!b.signed && b.negOk !== false) || (b.signed && w < 0 && c > 0 && loss));

/** Whether a raw value is the shown figure at its precision (fractions vs percents, raw vs scaled units, sign in words). */
export function sameNumber(raw: number, shown: Shown): boolean {
  if (!Number.isFinite(raw)) return false;
  const cands = [raw];
  if (shown.pct || shown.pts) cands.push(raw * 100);
  if (shown.bps) cands.push(raw * 1e4, raw * 100);
  if (shown.scale !== 1) cands.push(raw * shown.scale);
  return shown.values.some(({ v, tol }) => cands.some((c) => Math.abs(c - v) <= tol || sizeMatch(c, v, tol, shown)));
}

/** A number found in a string value: its figure, where it starts, the table unit declared before it (1 when none), and whether the source's own words call it a loss ("net loss of $76.8 million"). */
type InText = Shown & { at: number; unit: number; text: string; loss?: boolean; asWritten?: boolean };

/** A per-share or par-value line: its figures are dollars, not the table's thousands ("$0.001 par value", "Net loss per share | $ (0.24)"). */
const PER_SHARE = /per\s+(?:share|unit|ADS)|par\s+value|hisse\s+başına/i;
/** The source's own words before a figure that make it a loss ("Net loss of", "| Net loss |", "cash used in"). */
const SOURCE_LOSS = /\b(?:loss(?:es)?|deficit|outflows?|used\s+in)\b[^.;\n]{0,60}$/i;

/** A table's declared unit ("in thousands", "(000s)", "$000"): its bare figures are in that unit. */
const TABLE_UNIT = /\bin\s+(thousands|millions|billions)\b|\(\s*(?:in\s+)?(?:US)?\$?\s?000'?s?\s*\)|\$\s?000s?\b/gi;
const unitOf = (m: RegExpExecArray): number => (/million/i.test(m[1] ?? "") ? 1e6 : /billion/i.test(m[1] ?? "") ? 1e9 : 1e3);

/** The last table unit a text declares (0 when none). */
function lastUnit(s: string): number {
  let unit = 0;
  const re = new RegExp(TABLE_UNIT.source, TABLE_UNIT.flags);
  for (let m = re.exec(s); m; m = re.exec(s)) unit = unitOf(m);
  return unit;
}

/** Every number inside a string value ("+12.3%", "58.9", "$1.2B", a table's "| 35,712 |"), in order. `carry`: the unit an earlier part of the result declared. */
function numbersIn(s: string, carry = 1): InText[] {
  const units: { at: number; unit: number }[] = [];
  const ur = new RegExp(TABLE_UNIT.source, TABLE_UNIT.flags);
  for (let m = ur.exec(s); m; m = ur.exec(s)) units.push({ at: m.index, unit: unitOf(m) });
  const re = new RegExp(NUMBER_RE.source, NUMBER_RE.flags);
  const out: InText[] = [];
  let u = 0;
  let unit = carry;
  // A whole filing or article is read to its end (the figures of an 8-K's press release come after its main document).
  for (let m = re.exec(s); m && out.length < 20_000; m = re.exec(s)) {
    while (u < units.length && units[u]!.at < m.index) unit = units[u++]!.unit;
    const t = tokenAt(m);
    if (!t) continue;
    const a = s.lastIndexOf("\n", t.start - 1) + 1;
    const e = s.indexOf("\n", t.end);
    const line = s.slice(a, e < 0 ? s.length : e);
    // A par value or a per-share figure is in dollars, and a one-digit "$1" or "5" is never scaled: neither stands for the table's thousands.
    const lone = /^\d$/.test(t.digits) || /^0[.,]00+\d$/.test(t.digits);
    const asWritten = unit !== 1 && (lone || PER_SHARE.test(line));
    const at = asWritten ? 1 : unit;
    // Under a declared unit "35,741" is thirty-five thousand units, never 35.741.
    const values = at !== 1 && t.shown.values.length > 1 ? t.shown.values.filter((x) => x.d === 0) : t.shown.values;
    const loss = SOURCE_LOSS.test(s.slice(Math.max(a, t.start - 80), t.start));
    if (values.length) out.push({ ...t.shown, values, at: t.start, unit: at, text: t.text, ...(loss ? { loss } : {}), ...(asWritten ? { asWritten } : {}) });
  }
  return out;
}
/** A string this long (or with line breaks) is document text: a filing, an article, an excerpt. */
const isDocText = (s: string) => s.length > 160 || s.includes("\n");

/**
 * A figure in document text against the cited label, read strictly: in its own units ("$35.7 million",
 * "$35,712,000"), or a bare table figure in the unit its table declares ("35,712" under "in thousands"). A bare
 * "9.3" in prose is not "$9.3 million", and a rate ("9.3%") is never an amount. A cited figure with no unit
 * ("(36)", "35,712") matches only a figure the text writes the same way, to the same decimals: "(36)" is not
 * "35,741" read as 35.741, nor that figure's thousands rounded. A bare figure under a declared unit is read only
 * in that unit ("35,741" in thousands is $35.7M, never $36K). Returns the factor the text's figure was read
 * with (1, or its table's unit), 0 when it is not the shown figure.
 */
function sameInText(a: InText, b: Shown): number {
  const aRate = a.pct || a.pts || a.bps;
  if (aRate && !(b.pct || b.pts || b.bps)) return 0;
  if (aRate) return sameShown(a, b) ? 1 : 0;
  // "$1 per share" is not "1.0x", nor a multiple a dollar amount.
  if ((a.cur && b.mult) || (a.mult && b.cur)) return 0;
  // A par value, a per-share figure or a one-digit cell in a table with a declared unit matches only a citation written the same way.
  if (a.asWritten && !b.bare) return 0;
  if (b.bare) {
    if (a.scale !== 1) return 0;
    const same = a.values.some((x) => b.values.some((y) => x.d === y.d && (Math.abs(x.v - y.v) <= y.tol || sizeMatch(x.v, y.v, y.tol, b, a.loss))));
    return same ? 1 : 0;
  }
  const near = (c: number) => b.values.some(({ v: w, tol }) => Math.abs(c - w) <= tol || sizeMatch(c, w, tol, b, a.loss));
  // A bare table figure under a declared unit is an amount in that unit only: "35,741" in thousands is not $36K.
  if (a.scale === 1 && a.unit !== 1 && !(b.pct || b.pts || b.bps)) return a.values.some(({ v }) => near(v * a.unit)) ? a.unit : 0;
  return a.values.some(({ v }) => near(v)) ? 1 : 0;
}

/** Two shown figures agree (a number in a string value against the cited label). */
function sameShown(a: Shown, b: Shown): boolean {
  return a.values.some(({ v }) => {
    // The string's own value in its own units; scale it like a raw number would be read.
    const raw = a.pct && !b.pct ? v / 100 : v;
    return sameNumber(raw, b) || sameNumber(v, b);
  });
}

/* ------------------------------------------------------------------ leaves */

/** `unit`: the table unit an earlier string of the result declared (a filing excerpt's table under an "in thousands" heading). */
type Leaf = { path: string; key: string; value: number | string; parent: unknown; context?: string; unit?: number; ident?: boolean };

/** Fields that hold identifiers, not figures (`id: 812`, `cik`, `accessionNumber`, `items`): matched only when a citation names them. */
const ID_KEY = /^(?:id|ids|cik|accession\w*|file_?(?:no|num|number)|sic(?:_?code)?|naics|cusip|isin|figi|lei|ein|zip|phone|items?|exhibits?|form|section)$|(?:_id|Id|ID)$/;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Marks a text the caller kept shortened: what follows the cut is unknown. */
export const STORED_CUT = "… (shortened)";

/** Whether a result is a copy cut short in session storage. */
const storedCut = (data: unknown): boolean => typeof data === "string" && data.trimEnd().endsWith(STORED_CUT);

/** A JSON result stored cut short (no longer parses): its text with JSON's escapes read back. */
const cutJson = (s: string): string | null => (/^\s*[[{]/.test(s) ? s.replace(/\\n/g, "\n").replace(/\\"/g, '"') : null);

function leaves(data: unknown, max = 6_000): Leaf[] {
  const out: Leaf[] = [];
  const cut = typeof data === "string" ? cutJson(data) : null;
  // A JSON result stored cut short is one document text, read like a filing's.
  if (cut !== null) return [{ path: "result", key: "", value: cut, parent: null }];
  if (typeof data === "string") {
    // Prose (the audit's summary): each number with the text before it on its line.
    const lines = data.split("\n");
    lines.forEach((line, i) => {
      const re = new RegExp(NUMBER_RE.source, NUMBER_RE.flags);
      for (let m = re.exec(line); m; m = re.exec(line)) {
        const t = tokenAt(m);
        if (t) out.push({ path: `line ${i + 1}`, key: "", value: t.text, parent: line, context: line.slice(Math.max(0, t.start - 48), t.start) });
      }
    });
    return out;
  }
  let unit = 1;
  const walk = (v: unknown, path: string, key: string, parent: unknown) => {
    if (out.length >= max) return;
    const ident = ID_KEY.test(key) ? { ident: true } : {};
    if (typeof v === "number") out.push({ path, key, value: v, parent, ...ident });
    else if (typeof v === "string") {
      out.push({ path, key, value: v, parent, ...(unit !== 1 ? { unit } : {}), ...ident });
      // The model's own query declares nothing about the document.
      if (isDocText(v) && key !== "query") unit = lastUnit(v) || unit;
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, key, v));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, k, v);
  };
  walk(data, "", "", null);
  return out;
}

/** The shown figure in a leaf: `at` its offset in document text (0 otherwise), `text` the number as the text writes it; null when it is not there. */
function matchIn(l: Leaf, shown: Shown): { at: number; text?: string } | null {
  if (typeof l.value === "number") return sameNumber(l.value, shown) ? { at: 0 } : null;
  if (!isDocText(l.value)) {
    if (/^\d{4}-\d{2}-\d{2}/.test(l.value)) return null;
    return numbersIn(l.value).some((s) => sameShown(s, shown)) ? { at: 0 } : null;
  }
  for (const n of numbersIn(l.value, l.unit ?? 1)) {
    const f = sameInText(n, shown);
    if (f) return { at: n.at, text: f === 1 ? n.text : `${n.text} (${f === 1e3 ? "in thousands" : f === 1e6 ? "in millions" : "in billions"})` };
  }
  return null;
}

/** Metric words the audit's lines use, for a cited field ("oos.cagr", "max_dd", "trades"). */
const PROSE_WORDS: [RegExp, RegExp][] = [
  [/maxdd|drawdown/, /drawdown/i],
  [/benchcagr|benchmarkcagr/, /vs \S+ [-+]?[\d.,]+%|CAGR/i],
  [/cagr/, /CAGR/i],
  [/sharpe/, /Sharpe/i],
  [/trades/, /trades/i],
  [/exposure/, /exposure/i],
  [/excess|difference|diff|edge|vs/, /difference/i],
  [/totalreturn/, /total return/i],
];

function namedLeaves(all: Leaf[], field: string, prose: boolean): Leaf[] {
  const f = field.trim();
  if (!f) return [];
  if (prose) {
    const segs = f.split(/[.[\]]/).filter(Boolean).map(norm);
    const last = segs[segs.length - 1] ?? "";
    const word = PROSE_WORDS.find(([k]) => k.test(last))?.[1];
    if (!word) return [];
    let hits = all.filter((l) => word.test(l.context ?? ""));
    const scope = segs.find((s) => /^(oos|outofsample|is|insample|whole|full|main)$/.test(s));
    if (scope) {
      const re = /^(oos|outofsample)$/.test(scope) ? /out[- ]of[- ]sample|\boos\b/i : /^(is|insample)$/.test(scope) ? /\bin[- ]sample\b/i : /whole test|HEADLINE/i;
      const scoped = hits.filter((l) => re.test(String(l.parent)));
      if (scoped.length) hits = scoped;
    }
    return hits;
  }
  // "rows.3.value" and "rows[3].value" name the same leaf; without an index, any row's.
  const indexed = norm(f.replace(/\.(\d+)(?=\.|$)/g, "[$1]"));
  const byIndex = all.filter((l) => norm(l.path) === indexed);
  if (byIndex.length) return byIndex;
  const want = norm(f.replace(/\[\d+\]|\.\d+(?=\.|$)/g, ""));
  const exact = all.filter((l) => norm(l.path.replace(/\[\d+\]/g, "")) === want || l.path === f);
  if (exact.length) return exact;
  const tail = norm(f.split(/[.[\]]/).filter(Boolean).pop() ?? "");
  return all.filter((l) => norm(l.path.replace(/\[\d+\]/g, "")).endsWith(want) || (tail && norm(l.key) === tail));
}

function excerptOf(l: Leaf, data: unknown, at = -1): string {
  // Document text: the passage around the figure (a press release's numbers sit thousands of characters in).
  if (typeof l.value === "string" && isDocText(l.value) && at >= 0) {
    const s = Math.max(0, at - 260);
    const e = Math.min(l.value.length, at + 320);
    return `${s > 0 ? "…" : ""}${l.value.slice(s, e).trim()}${e < l.value.length ? "…" : ""}`;
  }
  if (typeof data === "string") return String(l.parent ?? l.value).slice(0, 600);
  const p = l.parent && typeof l.parent === "object" ? l.parent : { [l.key || "value"]: l.value };
  const json = JSON.stringify(p, null, 1).replace(/\n\s*/g, " ");
  return json.length > 600 ? `${json.slice(0, 599)}…` : json;
}

function urlNear(l: Leaf): string | undefined {
  const p = obj(l.parent);
  for (const [k, v] of Object.entries(p)) if (/url|link|href/i.test(k) && typeof v === "string" && /^https:\/\//.test(v)) return v.slice(0, 400);
  return undefined;
}

/* ------------------------------------------------------------------ markup */

export const SRC_LINK = /\[([^\]\n]{1,80})\]\(src:([A-Za-z0-9_-]{1,24})(?:\s+"([^"\n]{0,120})")?\)/g;

/**
 * The source of one value in a result (fieldSource) and the document to open for it: a link next to the value
 * (a filing, an article) only when it is that source's own document, so a return computed from Yahoo closes never
 * opens the 8-K it sits beside.
 */
function sourceAt(entry: SourceEntry, l: Leaf): { source: SourceBlock; url?: string } {
  const source = fieldSource(entry.data, l.path, entry.source);
  const near = urlNear(l);
  const kind = sourceKind(entry.name, source).kind;
  const url = source.url ?? (near && (!SEC_URL.test(near) || kind === "sec") ? near : undefined);
  return { source, ...(url ? { url } : {}) };
}

/** A bare shown figure read in a declared unit ("(36)" in a table "in millions" is 36 million, to the million). */
const inUnit = (s: Shown, unit: number): Shown => ({ ...s, values: s.values.map((x) => ({ v: x.v * unit, tol: x.tol * unit, d: x.d })), scale: unit, bare: false });

/**
 * Checks one citation against its source. `unit`: the unit the reply declares for it (replyUnitAt); a figure
 * written without a unit and without one declared matches only a source figure written the same way. `negOk`:
 * whether the reply's wording lets an unsigned figure stand for a negative one (negWording); unset, it may.
 */
export function verifyCitation(c: { label: string; ref: string; field?: string; unit?: number; negOk?: boolean }, entry: SourceEntry | undefined): CiteCheck {
  const base: CiteCheck = { ref: c.ref, ...(c.field ? { field: c.field } : {}), label: c.label, status: "unresolved" };
  if (!entry) return { ...base, note: c.ref === "audit" ? "No audit of a strategy test in this reply." : `No tool result ${c.ref} in this reply.` };
  const withSource: CiteCheck = { ...base, tool: entry.name, ...(entry.cmd ? { cmd: entry.cmd } : {}), source: entry.source };
  if (!entry.ok) return { ...withSource, status: "mismatch", note: "That tool call failed, so it holds no figures." };
  const parsed = parseShown(c.label);
  const scaled = parsed && parsed.bare && c.unit && c.unit > 1 ? inUnit(parsed, c.unit) : parsed;
  const shown = scaled && c.negOk !== undefined ? { ...scaled, negOk: c.negOk } : scaled;
  const all = leaves(entry.data);
  const prose = typeof entry.data === "string";
  // A date ("2026-11-09" reads as numbers too) or a word: matched as text in its field first, else shown with its source, not checked.
  if (!shown || /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(c.label)) {
    const date = /\d{4}-\d{2}-\d{2}/.exec(c.label)?.[0];
    const has = (l: Leaf) => !!date && String(l.value).includes(date);
    const hit = (c.field ? namedLeaves(all, c.field, prose) : []).find(has) ?? all.find(has);
    if (!hit) return { ...withSource, status: "unchecked", note: "Not a number, so it was not checked." };
    const { source, url } = sourceAt(entry, hit);
    return { ...withSource, source, status: "verified", path: hit.path, value: hit.value, excerpt: excerptOf(hit, entry.data), ...(url ? { url } : {}) };
  }
  const named = c.field ? namedLeaves(all, c.field, prose) : [];
  const done = (l: Leaf, m: { at: number; text?: string }, note?: string): CiteCheck => {
    const { source, url } = sourceAt(entry, l);
    // In document text the value is the figure as the text writes it, not the whole document.
    const value = m.text ?? l.value;
    return { ...withSource, source, status: "verified", path: l.path, value, excerpt: excerptOf(l, entry.data, m.at), ...(url ? { url } : {}), ...(note ? { note } : {}) };
  };
  const found = (list: Leaf[]): { l: Leaf; m: { at: number; text?: string } } | undefined => {
    for (const l of list) {
      const m = matchIn(l, shown);
      if (m) return { l, m };
    }
    return undefined;
  };
  const hit = found(named);
  if (hit) return done(hit.l, hit.m);
  // Anywhere in the result only for a figure precise enough not to match by chance ("%2" could be many values).
  const digits = (/[\d.,]+/.exec(c.label)?.[0] ?? "").replace(/[.,]/g, "").replace(/^0+/, "").length;
  // An identifier field (`id: 812`) is no match for a figure that does not name it.
  const any = digits >= 2 ? found(all.filter((l) => !l.ident)) : undefined;
  if (digits < 2 && !named.length) return { ...withSource, status: "unchecked", note: "Too few digits to check without its exact field." };
  if (any) return done(any.l, any.m, c.field ? (named.length ? `The cited field "${c.field}" holds another value; this figure is at ${any.l.path}.` : `No field "${c.field}"; this figure is at ${any.l.path}.`) : undefined);
  // Only part of the result was kept (a long one in session storage): what is missing could be in the rest.
  if (storedCut(entry.data)) return { ...withSource, status: "unchecked", note: `Could not check: only part of this tool result was kept, and ${c.label} is not in that part.` };
  const near = named[0];
  // A document text is not a value to show: say the figure is not in it.
  if (near && typeof near.value === "string" && isDocText(near.value)) {
    return { ...withSource, source: sourceAt(entry, near).source, status: "mismatch", path: near.path, note: `${c.label} is not in ${near.path} (${near.value.length.toLocaleString("en-US")} characters checked).` };
  }
  return {
    ...withSource,
    ...(near ? { source: sourceAt(entry, near).source } : {}),
    status: "mismatch",
    ...(near ? { path: near.path, value: near.value, excerpt: excerptOf(near, entry.data) } : {}),
    note: near ? `The source has ${String(near.value)} at ${near.path}, not ${c.label}.` : `${c.label} is not in this tool result.`,
  };
}

/** Code, links and term markup blanked out (same length), so their numbers are not scanned. */
function blankMarkup(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return text
    .replace(/```[\s\S]*?(```|$)/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(new RegExp(SRC_LINK.source, "g"), blank)
    .replace(/\[[^\]\n]{1,120}\]\(term:[^)\n]*\)/g, blank)
    .replace(/\]\(https?:\/\/[^)\s]*\)/g, blank)
    .replace(/https?:\/\/\S+/g, blank);
}

const DATE_LIKE = /^\d{1,2}[./]\d{1,2}[./]\d{2,4}$|^\d{4}[./]\d{1,2}([./]\d{1,2})?$/;

/** Data-like numbers outside citations, code and links: with a %, currency, scale or multiple, decimals, or grouped thousands. Not dates, years or plain counts. */
export function dataNumbers(text: string): { text: string; start: number; end: number }[] {
  const scan = blankMarkup(text);
  const re = new RegExp(NUMBER_RE.source, NUMBER_RE.flags);
  const out: { text: string; start: number; end: number }[] = [];
  for (let m = re.exec(scan); m; m = re.exec(scan)) {
    const t = tokenAt(m);
    if (!t) continue;
    const digits = m[5] ?? "";
    if (DATE_LIKE.test(digits)) continue;
    const before = scan.slice(Math.max(0, t.start - 6), t.start);
    // "Item 2.02", "v1.2", "Form 10-K" are names, not figures.
    if (/item\s*$/i.test(before) || /\bv$/i.test(before)) continue;
    // A thousand separator followed by a time ("15:45") or a plain year range is not data.
    if (!t.decorated && !t.separators) continue;
    if (!t.decorated && /^\d{1,2}[.,]\d{2}$/.test(digits) && /:\s*$/.test(before)) continue;
    out.push({ text: text.slice(t.start, t.end), start: t.start, end: t.end });
  }
  return out;
}
