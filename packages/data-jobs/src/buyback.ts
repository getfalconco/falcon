/**
 * New and larger share buybacks, read by rules from 8-K documents that SEC's text search finds.
 *
 * A document counts when one sentence says that a program is new, was approved or was raised, and nothing in it says
 * that this is old news: an earlier date, "previously", "remaining", what was bought under a program. The same
 * company with the same amount again within months is a retelling. Everything looks back from the filing only.
 */

import fs from "node:fs";
import { addDays, newYork } from "./calendar.ts";
import { get, Stop, why } from "./sec-list.ts";

export type Told = { kind: 0 | 1; /** Dollars, null when not stated or stated in shares. */ amount: number | null; /** Part of the company's shares, when that is how the size is given. */ part: number | null; /** Number of shares, the same. */ shares: number | null; quote: string };

/* ------------------------------------------------------------------ text */

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", ldquo: '"', rdquo: '"', lsquo: "'", rsquo: "'", ndash: "-", mdash: "-" };
const ABBREVIATION = /(?:^|[\s("])(?:inc|corp|co|ltd|no|nos|mr|mrs|ms|dr|jr|sr|vs|st|approx|sec|u\.s|(?:[a-z]\.)+[a-z]|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|[a-z])\.["')]*$/i;

/** A document's sentences in order; a heading or a table row is one too. Pure. */
export function sentences(html: string): string[] {
  const blocks = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<ix:header\b[\s\S]*?<\/ix:header>/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/<\/?(?:p|div|tr|li|h[1-6]|table|ul|ol|br|hr|center)\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:td|th)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]{1,5});/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d{1,6});/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .split("\n")
    .map((b) => b.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return blocks.flatMap((block) => {
    const out: string[] = [];
    let from = 0;
    for (const m of block.matchAll(/[.!?;]["')]*\s+(?=["'(]?[A-Z0-9$•])/g)) {
      const end = m.index + m[0].trimEnd().length;
      if (ABBREVIATION.test(block.slice(Math.max(from, end - 12), end))) continue;
      out.push(block.slice(from, end).trim());
      from = m.index + m[0].length;
    }
    out.push(block.slice(from).trim());
    return out.filter(Boolean);
  });
}

/* ------------------------------------------------------------------ the rule */

const BACK = "(?:re-?purchases?|buy-?backs?|buy backs?)";
const PROGRAM = `(?:(?:common |ordinary |class [a-c] |preferred )?(?:share|stock|unit|ads|equity|securities)s? )?${BACK}(?: of (?:its |our )?(?:common |ordinary )?(?:shares?|stock))? (?:program(?:me)?|plan|authorization|mandate)s?`;
const WORDS = "(?:[^.;]{0,160}?)";
const NEW: readonly RegExp[] = [
  new RegExp(`\\bnew\\b[^.;]{0,80}?\\b${PROGRAM}\\b`, "i"),
  new RegExp(`\\b(?:authoriz|approv|adopt|establish|initiat|launch|announc|implement|institut)(?:ed|es|ing|e|s)?\\b${WORDS}\\b(?:an?|the company's first|its first|first[- ]ever|\\$[\\d.,]+ (?:million|billion)) [^.;]{0,60}?${PROGRAM}\\b`, "i"),
  new RegExp(`\\b(?:authoriz|approv)(?:ed|es|ing)?\\b${WORDS}\\b(?:the ${BACK} of|to ${BACK.replace("s?", "")}|to buy back)\\b${WORDS}\\b(?:up to|shares|stock|\\$)`, "i"),
  new RegExp(`\\bannounc(?:es|ed|ing)\\b[^.;]{0,80}?\\b(?:(?:share|stock|unit) ${BACK}|${BACK} (?:program|plan|authorization))`, "i"),
];
const MORE: readonly RegExp[] = [
  new RegExp(`\\b(?:increas|expan|upsiz|rais|enlarg|boost)\\w*\\b[^.;]{0,120}?\\b${PROGRAM}\\b`, "i"),
  new RegExp(`\\b${PROGRAM}\\b[^.;]{0,80}?\\b(?:(?:was|were|has been|been|is) (?:increased|expanded|upsized|raised)|(?:increased?|expanded|upsized|raised) (?:by|to|from) (?:an additional )?(?:up to )?\\$)`, "i"),
  new RegExp(`\\b(?:authoriz|approv|announc)\\w*\\b${WORDS}\\b(?:additional|incremental)\\b[^.;]{0,100}?\\b${BACK}\\b`, "i"),
  new RegExp(`\\b(?:authoriz|approv)\\w*\\b${WORDS}\\bincrease\\b[^.;]{0,120}?\\b${BACK}\\b`, "i"),
];

/** Not a buyback of shares, not decided, or a duty of every year. */
const OTHER = /\b(?:notes|convertible (?:debt|senior)|tranche|series of|commencement of|continu(?:ation of|e[sd]? (?:its|the|to)|ing (?:its|the|to))|block (?:share|stock|trade)|debentures|bonds|mortgage|receivables|repurchase agreements?|loans?|tender offer|trust account|warrants? repurchase)\b|\b(?:annual(?:ly)?|yearly) (?:general meeting|(?:share |stock )?(?:repurchase|buy-?back))|\b(?:may|might|could|would|intends? to|plans? to|expects? to|will) (?:\w+ ){0,3}?(?:authorize|approve|adopt|establish|announce|seek|consider|implement|initiate|increase|expand)\b|\b(?:if|unless|once|subject to) (?:\w+ ){0,4}(?:approv|authoriz)|\b(?:shareholders?|stockholders?) (?:\w+ ){0,3}(?:approved|authorized|to approve)|\bexcise tax\b/i;
/** The news is older than the filing, or it is about shares bought and money left. */
const OLD = /\b(?:previous(?:ly)?|prior|earlier|existing|current|ongoing|already|remain(?:s|ed|ing|der)?|since|outstanding authorization|no longer|terminat\w+|expired|suspend\w*|complet(?:ed|ion|es)|exhausted)\b|\b(?:repurchased|bought back|purchased|acquired|retired|returned|spent) (?:\w+ ){0,3}?(?:a total of |approximately |about |an aggregate of |over |nearly |more than )?(?:\$? ?[\d.,]+|shares)|\bunder (?:the|its|our|this|that|a) (?:\S+ ){0,8}?(?:program|plan|authorization)|\b(?:last|prior|previous) (?:year|quarter|month)|\b(?:during|in|for) (?:the )?(?:first|second|third|fourth|full|fiscal|quarter|year|three|six|nine|twelve)\b/i;
/** Words that make it news in spite of an old program beside it. */
/** More time is not a new program, unless it also got larger. */
const LONGER = /\b(?:program|plan) extension\b|\bexten(?:ds|ded|sion of) (?:its|the|our)\b/i;
/** The end of a program, unless the sentence also tells of a new one. */
const DONE = /\b(?:complet(?:ed|es|ion of)|exhausted|terminat(?:ed|es|ion of)) (?:its|the|our)\b/i;
/** Buying at once under a program that is there, unless the sentence also tells of a new one. */
const AT_ONCE = /\baccelerated (?:share|stock) (?:repurchase|buy-?back)/i;
const NEWS = /\b(?:replac(?:es|ed|ing)|supersed\w+|in addition to|on top of|upon (?:the )?(?:completion|expiration)|today|(?:increas|expan|upsiz|rais)\w*|additional|incremental)\b/i;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const FULL = new RegExp(`\\b(${MONTHS.join("|")}) (\\d{1,2})(?:st|nd|rd|th)?(?:,? ((?:19|20)\\d\\d))?\\b`, "gi");
const MONTH = new RegExp(`\\b(?:in|since|from|of|early|late|mid-?) ?(${MONTHS.join("|")})(?:,? (?:of )?((?:19|20)\\d\\d))?\\b(?! \\d)`, "gi");
const FRESH_DAYS = 10;

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const named = (s: string) => [...s.matchAll(FULL)].map((m) => [m[3] ? Number(m[3]) : null, MONTHS.indexOf(m[1]!.toLowerCase()), Number(m[2])] as const);
/** True when the sentence names a day of the ten before the filing, or its own. */
const fresh = (s: string, day: string) => named(s).some(([y, m, d]) => [Number(day.slice(0, 4)), Number(day.slice(0, 4)) - 1].some((year) => (y ?? year) === year && iso(year, m, d) >= addDays(day, -FRESH_DAYS) && iso(year, m, d) <= day));

/** True when the sentence dates the decision before the days around the filing. A date of these days says that the older one is about something else; dates to come, such as an end, do not count. Pure. */
export function dated(s: string, day: string): boolean {
  const year = Number(day.slice(0, 4));
  const from = addDays(day, -FRESH_DAYS);
  const old = (y: number | null, m: number, d: number) => {
    // Without a year: the last time that day was, unless it is close ahead.
    const at = y ? iso(y, m, d) : [iso(year, m, d), iso(year - 1, m, d)].find((x) => x <= addDays(day, 45))!;
    return at < from;
  };
  if (fresh(s, day)) return false;
  if (named(s).some(([y, m, d]) => old(y, m, d))) return true;
  for (const m of s.matchAll(MONTH)) if (old(m[2] ? Number(m[2]) : null, MONTHS.indexOf(m[1]!.toLowerCase()), 28)) return true;
  return [...s.matchAll(/\b(?:19|20)\d\d\b/g)].some((m) => Number(m[0]) < Number(from.slice(0, 4)));
}

const dollars = (n: string, unit: string | undefined) => Number(n.replace(/,/g, "")) * (/^b/i.test(unit ?? "") ? 1e9 : /^m/i.test(unit ?? "") ? 1e6 : 1);
const MONEY = "(?:US)?\\$ ?([\\d.,]*\\d) ?(million|billion|mm|bn|m|b)?\\b";
/** The size a sentence gives: what is added for a larger program, the whole for a new one. Pure. */
export function sizeIn(s: string, kind: 0 | 1): Pick<Told, "amount" | "part" | "shares"> {
  const first = (patterns: readonly string[]) => {
    for (const p of patterns) {
      const m = new RegExp(p.replace("$$", MONEY), "i").exec(s);
      if (m) {
        const v = dollars(m[1]!, m[2]);
        if (v >= 100_000) return v;
      }
    }
    return null;
  };
  const both = kind === 1 ? new RegExp(`from (?:up to |a total of |an aggregate of )?${MONEY}.{0,60}?\\bto (?:up to |a total of |an aggregate of )?${MONEY}`, "i").exec(s) : null;
  if (both) {
    const more = dollars(both[3]!, both[4]) - dollars(both[1]!, both[2] ?? both[4]);
    if (more >= 100_000) return { amount: more, part: null, shares: null };
  }
  const amount = kind === 1 ? first(["(?:additional|incremental|further)(?: \\w+){0,3} $$", "(?:increas\\w*|expan\\w+|upsiz\\w+)(?: \\S+){0,10}? by (?:an additional |up to |approximately |about )*$$", "increase of (?:up to )?$$", "$$ (?:increase|expansion|upsize)", "\\+ ?$$"]) : first(["(?:up to|not to exceed) (?:an aggregate (?:of )?|a total of |an additional |approximately )?$$", `$$ (?:\\S+ ){0,4}?(?:shares?|stock|units?|common|${BACK}|program|of (?:its|our|the))\\b`, `\\b(?:${BACK}|program|authorization)(?: \\S+){0,12}? $$`]);
  const part = /\b(\d{1,2}(?:\.\d+)?) ?(?:%|percent)(?: \([^)]*\))? of (?:\S+ ){0,6}?(?:shares|stock|units|share capital|float|outstanding)/i.exec(s);
  const shares = /\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)? million) (?:\S+ ){0,5}?(?:shares|units|ADSs?)\b/i.exec(s);
  if (amount !== null) return { amount, part: null, shares: null };
  return { amount, part: part ? Number(part[1]) / 100 : null, shares: !part && shares ? Number(shares[1]!.replace(/,| million/gi, "")) * (/million/i.test(shares[1]!) ? 1e6 : 1) : null };
}

/** What a document filed on `day` says about a new or larger program, or null. `lines`: from linesAbout. Pure. */
export function buybackIn(lines: readonly string[], day: string): Told | null {
  const said: Told[] = [];
  for (const s of lines) {
    if (OTHER.test(s) || (DONE.test(s) && !/\b(?:new|additional|another|authoriz\w+|approv\w+|increas\w+)\b/i.test(s)) || (LONGER.test(s) && !/\b(?:increas|expan|upsiz)/i.test(s)) || (AT_ONCE.test(s) && !/\bnew\b|\bincluding\b|\b(?:authoriz|approv)\w+/i.test(s))) continue;
    const more = MORE.some((r) => r.test(s));
    if (!more && !NEW.some((r) => r.test(s))) continue;
    if (dated(s, day) || (OLD.test(s) && !NEWS.test(s) && !(fresh(s, day) && !/\bpreviously (?:announced|disclosed|reported)\b/i.test(s)))) continue;
    if (/\b(?:repurchased|bought back|purchased|returned) (?:\S+ ){0,4}?(?:\$? ?[\d.,]+)/i.test(s)) continue;
    const kind = (more && !/\bnew\b[^.;]{0,80}?\b(?:re-?purchase|buy-?back)/i.test(s)) || /\b(?:up to )?an additional (?:\$|\d)/i.test(s) ? 1 : 0;
    if (/\b(?:set|scheduled|due) to expire\b|\bpursuant to (?:the company's|its|our) (?:\S+ ){0,5}?(?:program|plan)\b/i.test(s)) continue;
    said.push({ kind, ...sizeIn(s, kind), quote: s });
  }
  // The sentence with a size tells more than the headline above it.
  return said.find((t) => t.amount !== null) ?? said.find((t) => t.part !== null || t.shares !== null) ?? said[0] ?? null;
}

/* ------------------------------------------------------------------ over all filings */

export type Buyback = Told & { cik: number; day: string; at: string; accession: string; form: string; /** The company's value and its shares on the day before, null when not known. */ worth: number | null; outstanding: number | null };
/** Smaller programs are left out, as the event catcher does it. */
export const SMALL = 0.03;
const SAME_AMOUNT_DAYS = 270;
const AGAIN_DAYS = 75;

/** By time: leaves out retellings and programs known to be small. Looks back only. Pure. */
export function settle(found: readonly Buyback[]): { rows: Buyback[]; out: Record<string, number> } {
  const out: Record<string, number> = {};
  const skip = (why: string) => void (out[why] = (out[why] ?? 0) + 1);
  const told = new Map<number, Buyback[]>();
  const rows: Buyback[] = [];
  for (const b of [...found].sort((x, y) => x.at.localeCompare(y.at) || x.accession.localeCompare(y.accession))) {
    const before = told.get(b.cik) ?? [];
    told.set(b.cik, [...before, b]);
    const again = before.some((x) => (b.amount !== null && x.amount === b.amount && x.day >= addDays(b.day, -SAME_AMOUNT_DAYS)) || ((b.amount === null || x.amount === null) && x.day >= addDays(b.day, -AGAIN_DAYS)) || x.day >= addDays(b.day, -5));
    const part = b.part ?? (b.amount !== null && b.worth ? b.amount / b.worth : b.shares !== null && b.outstanding ? b.shares / b.outstanding : null);
    if (again) skip("told before");
    else if (part !== null && part < SMALL) skip("under 3%");
    else rows.push(b);
  }
  return { rows, out };
}

/* ------------------------------------------------------------------ from SEC */

/** Phrases for SEC's text search. It finds whole phrases only, so each way to say it is there; the rule above decides. */
const SEARCHES: readonly (readonly string[])[] = [
  ["new share repurchase", "new stock repurchase", "new repurchase program", "new repurchase authorization", "new share buyback", "new stock buyback", "new common stock repurchase", "new unit repurchase"],
  ["authorized the repurchase of", "approved the repurchase of", "authorized a share repurchase", "approved a share repurchase", "authorized a stock repurchase", "approved a stock repurchase", "authorized a repurchase", "approved a repurchase", "authorized the company to repurchase", "authorizing the company to repurchase", "authorizing the repurchase of"],
  ["announces share repurchase", "announces stock repurchase", "announces new share", "share buyback program", "stock buyback program", "announces share buyback", "repurchase program under which", "adopted a share repurchase", "adopted a stock repurchase", "approved a new share", "approved a new stock"],
  ["increase its share repurchase", "increase in the share repurchase", "increase to its share repurchase", "increased its share repurchase", "increase in its share repurchase", "increase to the share repurchase", "increase the share repurchase", "increased the share repurchase", "increase of its share repurchase", "additional share repurchase authorization", "increase in share repurchase authorization", "increased share repurchase authorization", "increase in its stock repurchase", "increase to its stock repurchase", "expansion of its share repurchase", "expanded share repurchase"],
];
/** Programs from these months before the first session are read only to know a retelling. */
const SEARCH_FROM = "2023-10-02";
/** `lines`: the sentences that name a buyback, all that the rule reads. */
export type Doc = { id: string; cik: number; day: string; lines: string[] };
type Hit = { _id: string; _source: { ciks: string[]; form: string; file_date: string } };

const linesOf = (file: string): string[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

/** A filing can come into the search some days late: the last days are searched again. */
const LATE_DAYS = 4;
/** What the search found: every company's, so that one which joins later has its past too. */
type Found = { id: string; ciks: number[]; day: string };

async function search(from: string, to: string): Promise<Found[]> {
  const found = new Map<string, Found>();
  for (const phrases of SEARCHES) {
    for (let start = 0, total = 1; start < total; start += 100) {
      const query = new URLSearchParams({ q: phrases.map((p) => `"${p}"`).join(" OR "), forms: "8-K", dateRange: "custom", startdt: from, enddt: to, from: String(start) });
      const text = await get(`https://efts.sec.gov/LATEST/search-index?${query}`);
      const { hits, timed_out } = JSON.parse(text ?? "{}") as { hits?: { total: { value: number }; hits: Hit[] }; timed_out?: boolean };
      if (!hits || timed_out) throw new Error(`SEC's search gave no whole answer for ${from}`);
      total = hits.total.value;
      for (const h of hits.hits) if (h._source.form === "8-K") found.set(h._id, { id: h._id, ciks: h._source.ciks.map(Number), day: h._source.file_date });
      if (!hits.hits.length) break;
    }
  }
  return [...found.values()];
}

/** Searches the weeks not searched yet and reads each document found once. `through`: the last day that is whole; before `to` when `problem` stopped it. */
export async function readBuybackDocs(ciks: ReadonlySet<number>, dir: string, to: string, log: (line: string) => void): Promise<{ docs: Doc[]; through: string; problem: string | null }> {
  const [file, foundFile, stateFile] = [`${dir}/buyback-docs.ndjson`, `${dir}/buyback-found.ndjson`, `${dir}/buyback-state.json`];
  const lines = new Map(linesOf(file).map((l) => JSON.parse(l) as Doc).map((d) => [d.id, d.lines]));
  const found = new Map(linesOf(foundFile).map((l) => JSON.parse(l) as Found).map((f) => [f.id, f]));
  let through = fs.existsSync(stateFile) ? (JSON.parse(fs.readFileSync(stateFile, "utf8")) as { through: string }).through : addDays(SEARCH_FROM, -1);
  let problem: string | null = null;
  try {
    for (let from = addDays(through, 1 - LATE_DAYS); through < to; from = addDays(through, 1)) {
      const week = addDays(from, 6);
      const until = week < to ? week : to;
      for (const f of await search(from, until)) {
        if (!found.has(f.id)) fs.appendFileSync(foundFile, `${JSON.stringify(f)}\n`);
        found.set(f.id, f);
      }
      through = until;
      fs.writeFileSync(stateFile, JSON.stringify({ through }));
    }
  } catch (err) {
    problem = why(err);
  }
  const wanted = [...found.values()].flatMap((f) => (f.ciks.some((c) => ciks.has(c)) ? [{ id: f.id, cik: f.ciks.find((c) => ciks.has(c))!, day: f.day }] : []));
  const queue = wanted.filter((d) => !lines.has(d.id));
  if (queue.length) log(`Buybacks: ${queue.length} documents to read`);
  const worker = async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      const [accession, name] = d.id.split(":");
      try {
        const html = await get(`https://www.sec.gov/Archives/edgar/data/${d.cik}/${accession!.replaceAll("-", "")}/${name}`, 4_000_000);
        // One of the last days may only be late; an older one was taken back.
        if (html === null && d.day > addDays(to, -7)) throw new Error(`${d.id} is not there yet`);
        lines.set(d.id, linesAbout(html ?? ""));
        fs.appendFileSync(file, `${JSON.stringify({ ...d, lines: lines.get(d.id)! } satisfies Doc)}\n`);
      } catch (err) {
        problem ??= why(err);
        if (err instanceof Stop) queue.length = 0;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  // The first day with a document that is not here ends what is complete.
  const open = wanted.filter((d) => !lines.has(d.id)).map((d) => d.day).sort()[0];
  if (open && open <= through) through = addDays(open, -1);
  log(`Buybacks: ${lines.size} documents up to ${through}`);
  return { docs: wanted.flatMap((d) => (lines.has(d.id) ? [{ ...d, lines: lines.get(d.id)! }] : [])), through, problem };
}

export const linesAbout = (html: string): string[] => sentences(html).filter((s) => s.length <= 1200 && new RegExp(BACK, "i").test(s));

/* ------------------------------------------------------------------ how big a company was */

/** Shares outstanding, by company: [the day they were counted, how many, days until everybody could know]. */
export type Shares = ReadonlyMap<number, ReadonlyArray<readonly [string, number, number]>>;
const COUNTS = [["dei", "EntityCommonStockSharesOutstanding", 30], ["us-gaap", "CommonStockSharesOutstanding", 100]] as const;
const MONTH_DAYS = 31;

/** SEC gives one file per quarter with every company's number. A quarter is read again while it can still change; without `ask` only the files that are there count. */
export async function readShares(dir: string, today: string, ask = true): Promise<Shares> {
  fs.mkdirSync(dir, { recursive: true });
  const all = new Map<number, Array<readonly [string, number, number]>>();
  for (let year = 2023; year <= Number(today.slice(0, 4)); year++) {
    for (let quarter = 1; quarter <= 4; quarter++) {
      const end = `${year}-${String(quarter * 3).padStart(2, "0")}-30`;
      if (addDays(end, -3 * MONTH_DAYS) > today) continue;
      for (const [family, name, known] of COUNTS) {
        const file = `${dir}/${family}-${year}q${quarter}.json`;
        if (!ask && !fs.existsSync(file)) continue;
        if (ask && (!fs.existsSync(file) || addDays(newYork(fs.statSync(file).mtimeMs).date, -200) < end)) {
          const text = await get(`https://data.sec.gov/api/xbrl/frames/${family}/${name}/shares/CY${year}Q${quarter}I.json`).catch((err) => {
            // The counts of the day before do as well.
            if (fs.existsSync(file)) return undefined;
            throw err;
          });
          if (text !== undefined) fs.writeFileSync(file, JSON.stringify(text === null ? [] : (JSON.parse(text) as { data: Array<{ cik: number; end: string; val: number }> }).data.map((d) => [d.cik, d.end, d.val])));
        }
        for (const [cik, counted, n] of JSON.parse(fs.readFileSync(file, "utf8")) as Array<[number, string, number]>) if (n > 0) all.set(cik, [...(all.get(cik) ?? []), [counted, n, known]]);
      }
    }
  }
  return all;
}

/** The newest count that was public on `day`, in the shares of that day; null when it is over a year old. `splitsAfter`: new shares per old one between two days. Pure. */
export function outstandingOn(shares: Shares, cik: number, day: string, splitsAfter: (from: string, to: string) => number): number | null {
  const known = (shares.get(cik) ?? []).filter(([counted, , wait]) => counted <= addDays(day, -wait) && counted >= addDays(day, -400));
  const last = known.reduce<readonly [string, number, number] | null>((m, x) => (!m || x[0] > m[0] ? x : m), null);
  return last ? last[1] * splitsAfter(last[0], day) : null;
}
