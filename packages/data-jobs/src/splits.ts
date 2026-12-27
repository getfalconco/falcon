/**
 * Splits, checked against what the company itself told SEC. Prices alone cannot tell a split from a crash or from
 * another company's share, so a jump at the open only makes a suspect. It counts as a split when a filing around that
 * day names a ratio that fits the jump, and as unclear when none does. No ratio is ever guessed.
 */

import fs from "node:fs";
import { addDays } from "./calendar.ts";
import { get, Stop, why } from "./sec-list.ts";

export type Bar = { date: string; open: number; close: number; volume: number; split: number | null };
/**
 * `before`, `last`: the trading day before and its close. `gap`: open against that close. `dollars`: traded that day
 * against the median of the 20 trading days before. `shares`: against the trading day before.
 */
export type Suspect = { cik: number; date: string; before: string; last: number; gap: number; dollars: number; shares: number; recorded: number | null };
export type Proof = { accession: string; form: string; at: string; quote: string };
export type Check = Suspect & { /** New shares per old one, as the filing says it. */ ratio: number | null; proof: Proof | null };

const USUAL = [1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50];

/**
 * The days to ask about: every recorded split, every jump over twice or under half, and smaller ones close to a usual
 * ratio with ordinary trade. `filed` says that a filing which can name a split is close to the day: then every jump of
 * a quarter counts, as a share can be sold hard on the day of its 1-for-2. Pure.
 */
export function suspectsIn(cik: number, bars: readonly Bar[], filed: (date: string) => boolean = () => false): Suspect[] {
  const out: Suspect[] = [];
  for (let i = 1; i < bars.length; i++) {
    const [last, now] = [bars[i - 1]!, bars[i]!];
    const gap = now.open / last.close;
    const size = Math.abs(Math.log(gap));
    if (!now.split && size < Math.log(1.25)) continue;
    const before = bars.slice(Math.max(0, i - 20), i).map((b) => b.close * b.volume).sort((a, b) => a - b);
    const dollars = (now.close * now.volume) / before[before.length >> 1]!;
    if (now.split || size > Math.log(2) - 0.06 || (dollars <= 3 && USUAL.some((k) => Math.abs(size - Math.log(k)) < 0.06)) || filed(now.date))
      out.push({ cik, date: now.date, before: last.date, last: last.close, gap, dollars, shares: now.volume / last.volume, recorded: now.split });
  }
  return out;
}

/** Nobody splits a cheap share into cheaper ones: what looks like it was a fall, or something else. */
const doubtful = (ratio: number, last: number): boolean => ratio > 1 && last < (ratio === 2 ? 5 : 20);

/**
 * What a day counts as: a split with its ratio, "break" when the price cannot be compared with the ones before and
 * nobody knows the ratio, or null for a real move.
 *
 * Without a filing: news that moves a price past twice or under half brings many times the usual trade, a split with
 * an odd ratio, a spin-off or another company's share does not. Over seven times the last close it is no news,
 * whatever was traded: shares are often sold hard after a reverse split. Pure.
 */
export function verdict(c: Suspect & { ratio: number | null }): number | "break" | null {
  if (c.ratio) return c.ratio;
  if (c.recorded) return doubtful(c.recorded, c.last) ? "break" : c.recorded;
  const most = c.gap > 4 ? 30 : c.gap > 2 ? 10 : c.gap < 0.5 ? 3 : 0;
  return (most && (c.gap > 7 || (c.gap > 2 && c.shares < 0.5) || away(c.date, c.before) > 15 || c.dollars <= most)) || away(c.date, c.before) > 60 ? "break" : null;
}

/* ------------------------------------------------------------------ reading a filing */

const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const VALUE = new Map([...ONES.map((w, i) => [w, i + 1] as const), ...TENS.map((w, i) => [w, (i + 2) * 10] as const)]);
const WORD = [...VALUE.keys()].sort((a, b) => b.length - a.length).join("|");
/** "two hundred and twenty", "twenty-five", "ten thousand". A hyphen joins only tens and ones, not "one-for-ten". */
const SPELLED = new RegExp(`\\b(?:${WORD})(?:(?: and |[ -])(?:hundred|thousand|${WORD})(?![a-z]))*\\b`, "g");
const digits = (words: string): string => {
  let [sum, part] = [0, 0];
  for (const w of words.split(/[ -]/)) {
    if (w === "hundred") part *= 100;
    else if (w === "thousand") [sum, part] = [sum + part * 1000, 0];
    else part += VALUE.get(w) ?? 0;
  }
  return String(sum + part);
};

/** A filing's words in small letters, with numbers as digits. Pure. */
export function plain(html: string): string {
  const s = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]{1,2000}>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&#8209;|&#8208;|&#8211;|&#8212;|&ndash;|&mdash;|[\u2010-\u2014\u2212]/gi, "-")
    .replace(/&amp;/gi, "&")
    .replace(/&#?\w{1,8};/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
  // "twenty (20)" and "one-for-twenty (1:20)": the figure in brackets repeats the word.
  // "effective at 12:01 a.m." is not 12 for 1.
  return s.replace(/\b\d{1,2} ?: ?\d\d(?: ?: ?\d\d)?(?= ?(?:[ap]\.? ?m\b|\(?(?:new york|eastern|est|edt|et|utc|gmt)\b))|\b\d{1,2}:0\d\b/g, " time ").replace(SPELLED, digits).replace(/\b(\d+)\s*\(\s*\1\s*\)/g, "$1");
}

const N = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?)";
const RATIOS = [
  // 1-for-20, 20 for 1, 1:20, 1-to-20
  new RegExp(`\\b${N} ?-? ?(?:new |post-split |post-consolidation )?(?:shares? |ordinary shares? |adss? )?(?:for|to|:) ?-?(?: ?each| ?every)? ?${N}\\b`, "g"),
  // every 20 shares ... combined into 1
  new RegExp(`\\b(?:every|each) ${N} .{0,220}?(?:into|for|to|become|becoming|represent|as) (?:approximately )?${N}\\b`, "g"),
];
const EXTRA = new RegExp(`\\b${N} additional (?:ordinary |common )?shares? .{0,60}?(?:each|every)\\b`, "g");
/** How many shares one ADS stands for. */
const ADS = new RegExp(`\\b1 ads,? ?(?:to|:|=|representing|represents|will represent|equals|being|for) ?${N}\\b`, "g");
/** The ratio change of an ADS "from 10:1 to 2,160:1". */
const FROM_TO = new RegExp(`\\bfrom (?:1 ?: ?)?${N}(?: ?: ?1)? to (?:1 ?: ?)?${N}(?: ?: ?1)?\\b`, "g");
const ABOUT = /split|consolidation of|share consolidation|stock dividend|share dividend|stock bonus|bonus share|sub-?division|ads ratio|ratio change|adjust the ratio/;
/** What a shareholders' meeting allowed the board to choose from is not what was done. */
const RANGE = /\bnor (?:more|less|greater)|not be (?:less|more|greater) than|\brang(?:e|ing)|between|(?:not|no) (?:less|more|fewer|greater) than|\bup to\b|at least|minimum|maximum/;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "effected on May 18, 2026" right after a ratio, or "on May 18, 2026, the company effected a" before it; the day it was approved says nothing. */
const DAY = `(${MONTHS.join("|")})(?: (\\d{1,2}),?)? (20\\d\\d)`;
const AFTER = new RegExp(`^(?:(?!approv|authori[sz]|announc|declar|meeting|resol|determin).){0,90}?\\b(?:on|in|effective|effected|as of|completed)(?: as of| on| in)? ${DAY}`);
const BEFORE = new RegExp(`.*\\b(?:on|in) ${DAY},? .{0,60}?\\b(?:effected|carried out|completed)\\b.{0,90}$`);
/** "reflect the September 29, 2026 1-for-10 reverse split". */
const NAMED = new RegExp(`\\b(?:the|its|our) ${DAY},? $`);
/** The text says that this split was at another time: annual figures and warrants retell the old ones. */
const another = (before: string, after: string, date: string): boolean =>
  [AFTER.exec(after), BEFORE.exec(before), NAMED.exec(before)].some((m) => m && Math.abs(away(`${m[3]}-${String(MONTHS.indexOf(m[1]!) + 1).padStart(2, "0")}-${(m[2] ?? "15").padStart(2, "0")}`, date)) > 45);

function spelled(date: string): string[] {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return [`${MONTHS[m - 1]} ${d}, ${y}`, `${MONTHS[m - 1]} ${d} ${y}`, `${d} ${MONTHS[m - 1]} ${y}`, date, `${m}/${d}/${y}`];
}

type Factor = { /** Old shares per new one, or new per old. */ k: number; /** The way the price goes. */ way: "up" | "down"; /** Where the text names it. */ at: number[] };

/** The factors the text names in connection with a split around `date`: 20 and "up" for 1-for-20. Pure. */
export function factorsIn(text: string, date: string): Factor[] {
  const out = new Map<string, Factor>();
  const add = (k: number, way: Factor["way"], at: number, length: number) => {
    if (!(k >= 1.2 && k <= 200_000)) return;
    if (!ABOUT.test(text.slice(at, at + length).replace(/combined into/, "split")) && !ABOUT.test(text.slice(Math.max(0, at - 250), at + length + 250))) return;
    if (RANGE.test(text.slice(Math.max(0, at - 70), at + length + 50))) return;
    if (another(text.slice(Math.max(0, at - 170), at), text.slice(at + length, at + length + 120), date)) return;
    const rounded = Math.round(k * 1000) / 1000;
    const seen = out.get(way + rounded);
    if (seen) seen.at.push(at);
    else out.set(way + rounded, { k: rounded, way, at: [at] });
  };
  const num = (s: string) => Number(s.replaceAll(",", ""));
  RATIOS.forEach((re, i) => {
    for (const m of text.matchAll(re)) {
      const [a, b] = [num(m[1]!), num(m[2]!)];
      if (!(a > 0 && b > 0) || (Math.min(a, b) > 5 && !Number.isInteger(Math.max(a, b) / Math.min(a, b)))) continue;
      const around = text.slice(Math.max(0, m.index! - 120), m.index! + m[0].length + 120);
      const reverse = /reverse|consolidat/.test(around) && !/^\)? ?\(?forward/.test(text.slice(m.index! + m[0].length));
      // "every 20 shares into 1" and "1 for 20" are reverse splits; "20 for 1" only where the text says so.
      const way = i === 1 ? (a > b ? "up" : "down") : reverse || (a < b && !/forward|sub-?division|dividend|bonus/.test(around)) ? "up" : "down";
      if (i === 1 && !/shares?|ads/.test(m[0])) continue;
      add(Math.max(a, b) / Math.min(a, b), way, m.index!, m[0].length);
    }
  });
  for (const m of text.matchAll(EXTRA)) add(num(m[1]!) + 1, "down", m.index!, m[0].length);
  const ads = [...new Map([...text.matchAll(ADS)].map((m) => [num(m[1]!), m.index!]))];
  // From 10 to 2,160 shares an ADS is worth 216 times as much. Which of two came first is not always clear.
  if (ads.length > 1 && ads.length < 5)
    for (const [x, at] of ads) for (const [y] of ads) if (y > x) for (const way of ["up", "down"] as const) add(y / x, way, at, 40);
  for (const m of text.matchAll(FROM_TO)) {
    const [a, b] = [num(m[1]!), num(m[2]!)];
    if (m[0].includes(":") && a > 0 && b > 0 && /\bads/.test(text.slice(Math.max(0, m.index! - 250), m.index! + 250))) add(Math.max(a, b) / Math.min(a, b), b > a ? "up" : "down", m.index!, m[0].length);
  }
  return [...out.values()];
}

/**
 * The ratio a filing gives for the jump, or null. Without the day in the text it has to fit closely. Where the jump
 * could as well be news, a fall or a rise with much trade, the day has to be named close to the ratio. Pure.
 */
export function ratioFor(text: string, s: Pick<Suspect, "date" | "before" | "gap" | "dollars">): { ratio: number; quote: string; /** Put together from two ratios in the text. */ two?: true } | null {
  const days = [...spelled(s.date), ...spelled(s.before)];
  const dated = days.some((d) => text.includes(d));
  const news = s.gap < 1 ? s.dollars > 2 : s.gap < 5 && s.dollars > 10;
  const size = Math.abs(Math.log(s.gap));
  const up = s.gap > 1;
  const off = (f: Factor) => Math.log(f.k) - size;
  const all = factorsIn(text, s.date);
  const fits = all.filter((f) => {
    if (f.way !== (up ? "up" : "down")) return false;
    if (news && !f.at.some((at) => days.some((d) => text.slice(Math.max(0, at - 700), at + 900).includes(d)))) return false;
    // Shares are often sold hard on the day of a reverse split, and run up on the day of a forward one: the price then moves by less than the ratio.
    return dated ? off(f) > -0.35 && off(f) < 0.6 : Math.abs(off(f)) < 0.12;
  });
  if (!fits.length) {
    // A 1-for-10 and a 5-for-1 right after it, to pay out the smallest holders: 1 for 2 in all.
    for (const a of dated ? all.filter((f) => f.way === "up") : [])
      for (const b of all.filter((f) => f.way === "down"))
        if (a.k !== b.k && Math.abs(Math.log(a.k / b.k) - Math.log(s.gap)) < 0.12) return { two: true, ratio: b.k / a.k, quote: `${b.k} for 1 after 1 for ${a.k}: ${text.slice(Math.max(0, a.at[0]! - 90), a.at[0]! + 110).trim()}` };
    return null;
  }
  const { k, at: [at] } = fits.sort((a, b) => b.at.length - a.at.length || Math.abs(off(a)) - Math.abs(off(b)))[0]!;
  return { ratio: up ? 1 / k : k, quote: text.slice(Math.max(0, at! - 90), at! + 110).trim() };
}

/* ------------------------------------------------------------------ asking SEC */

type Listed = { accessionNumber: string[]; filingDate: string[]; acceptanceDateTime: string[]; form: string[]; items: string[] };
const away = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
const DOCUMENT_BYTES = 1_500_000;

/** Looks for each suspect of one company in its filings from 45 days before to 8 days after. */
export async function checkCompany(cik: number, suspects: readonly Suspect[]): Promise<Check[]> {
  const text = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
  const lists: Listed[] = [];
  if (text !== null) {
    const { filings } = JSON.parse(text) as { filings: { recent: Listed; files?: Array<{ name: string; filingFrom: string; filingTo: string }> } };
    lists.push(filings.recent);
    for (const f of filings.files ?? []) {
      if (!suspects.some((s) => away(f.filingTo, s.date) >= -45 && away(f.filingFrom, s.date) <= 8)) continue;
      const more = await get(`https://data.sec.gov/submissions/${f.name}`);
      if (more) lists.push(JSON.parse(more) as Listed);
    }
  }
  const all = lists.flatMap((l) => l.form.map((form, i) => ({ form, date: l.filingDate[i]!, at: l.acceptanceDateTime[i]!, accession: l.accessionNumber[i]!, items: l.items[i] ?? "" })));
  const texts = new Map<string, string>();
  const out: Check[] = [];
  for (const s of suspects) {
    const near = all.filter((f) => /^(8-K|6-K)/.test(f.form) && away(f.date, s.date) >= -45 && away(f.date, s.date) <= 8);
    const sure = (f: (typeof near)[number]) => (/5\.03|3\.03/.test(f.items) ? 0 : 1);
    near.sort((a, b) => sure(a) - sure(b) || Math.abs(away(a.date, s.date)) - Math.abs(away(b.date, s.date)));
    // News that brought thirty times the usual dollars: only a filing on the articles or on holders' rights is worth reading.
    const asked = !s.recorded && s.dollars > 30 && Math.abs(Math.log(s.gap)) < Math.log(7) ? near.filter((f) => f.form.startsWith("6-K") || !sure(f)).slice(0, 4) : near.slice(0, 9);
    let found: Check = { ...s, ratio: null, proof: null };
    for (const f of asked) {
      let t = texts.get(f.accession);
      if (t === undefined) {
        // One document SEC does not deliver is like one that says nothing: the next one is asked.
        const html = await get(`https://www.sec.gov/Archives/edgar/data/${cik}/${f.accession.replaceAll("-", "")}/${f.accession}.txt`, DOCUMENT_BYTES).catch((err) => {
          if (err instanceof Stop) throw err;
          return null;
        });
        t = plain(html ?? "");
        texts.set(f.accession, t);
      }
      const r = ratioFor(t, s);
      if (r) {
        // Two ratios in a table of old warrants can fit by chance: one that a filing names itself goes first.
        if (!r.two || !found.ratio) found = { ...s, ratio: r.ratio, proof: { accession: f.accession, form: f.form, at: f.at, quote: r.quote } };
        if (!r.two) break;
      }
    }
    out.push(found);
  }
  // One split is one day: of two days close together that lead to the same filing, the one that fits less was something else.
  const miss = (c: Check) => Math.abs(Math.abs(Math.log(c.ratio!)) - Math.abs(Math.log(c.gap)));
  return out.map((c) => (c.ratio && out.some((o) => o !== c && o.proof?.accession === c.proof!.accession && miss(o) < miss(c)) ? { ...c, ratio: null, proof: null } : c));
}

/** A filing up to so many days after the jump can still explain it. */
const LATE_DAYS = 8;
/** `asked`: the last day SEC was asked. Answers from before this field were given on 27 December 2026. */
type Asked = Check & { asked?: string };

/**
 * Checks what `file` does not have yet, and returns all of it. A stopped run goes on where it was. A jump is asked
 * about every day until no later filing can explain it, and again when its prices or its recorded split changed. What
 * SEC did not answer counts as not explained, is not kept, and is told in `problem`.
 */
export async function checkSplits(suspects: readonly Suspect[], file: string, today: string, log: (line: string) => void): Promise<{ checks: Check[]; problem: string | null }> {
  const known = new Map<string, Asked>();
  const key = (s: Suspect) => `${s.cik} ${s.date}`;
  for (const l of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : []) {
    try {
      const c = JSON.parse(l) as Asked;
      known.set(key(c), c);
    } catch {
      continue;
    }
  }
  const byCik = new Map<number, Suspect[]>();
  const settled = (s: Suspect) => {
    const c = known.get(key(s));
    return !!c && c.recorded === s.recorded && Math.abs(c.gap / s.gap - 1) < 1e-6 && (c.asked ?? "2026-12-27") > addDays(s.date, LATE_DAYS);
  };
  const open = new Set(suspects.filter((s) => !settled(s)).map((s) => s.cik));
  // All of a company's jumps around the open ones go together: one filing is the proof of one day only.
  for (const s of suspects) if (open.has(s.cik) && (!settled(s) || suspects.some((o) => o.cik === s.cik && !settled(o) && Math.abs(away(o.date, s.date)) <= 53))) byCik.set(s.cik, [...(byCik.get(s.cik) ?? []), s]);
  log(`Splits: ${suspects.length} jumps, ${byCik.size} companies to ask about at SEC`);
  const queue = [...byCik];
  let done = 0;
  let problem: string | null = null;
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      let checks: Asked[];
      try {
        checks = (await checkCompany(next[0], next[1])).map((c) => ({ ...c, asked: today }));
      } catch (err) {
        problem ??= why(err);
        if (err instanceof Stop) queue.length = 0;
        continue;
      }
      for (const c of checks) known.set(key(c), c);
      fs.appendFileSync(file, `\n${checks.map((c) => JSON.stringify(c)).join("\n")}\n`);
      if (++done % 100 === 0) log(`Splits: ${done} companies asked`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { checks: suspects.map((s) => ({ ratio: null, proof: null, ...known.get(key(s)), ...s })), problem };
}
