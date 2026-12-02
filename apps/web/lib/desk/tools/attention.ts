/**
 * `attention(subject?, days?, group?, limit?)`: daily English Wikipedia
 * readers (Wikimedia pageviews, people only) for the 594 subjects of
 * Database > Attention (S&P 500 companies plus curated private companies,
 * themes, crypto, assets, macro and geopolitical topics), read through the
 * same server code as GET /api/attention (lib/attention/server.ts: the stored
 * table, then the local cache, then Wikimedia live for 60 subjects).
 *
 * The multiple (lib/attention/math.ts): readers that day / the median of the
 * 90 days before it, capped at 8x. With a subject (a ticker, a company name
 * or a topic, matched loosely: matchSubject): its latest day, the 7-day and
 * 30-day context, its peaks and a daily series of readers and the multiple,
 * plus a `chart` for show_chart (readers against the 90-day median). Without
 * one: the latest day's most-above-normal list.
 *
 * Attention is readership, not sentiment or direction.
 */

import { BASELINE_DAYS, CAP, HIGH, MIN_BASELINE, daySummary, fromTenths, median, type AttentionSubject } from "@/lib/attention/math";
import { loadAttention } from "@/lib/attention/server";
import { GROUPS } from "../../../../../packages/engine/src/attention/curated.ts";
import { allSubjects, type Subject } from "../../../../../packages/engine/src/attention/subjects.ts";
import { foldName } from "./places";
import { ToolError, round, type DeskToolContext } from "./util";

export const ATTENTION_TOOL_NAME = "attention";
export const ATTENTION_DAYS_DEFAULT = 90;
export const ATTENTION_DAYS_MIN = 14;
export const ATTENTION_DAYS_MAX = 180;
export const ATTENTION_LIST_DEFAULT = 10;
export const ATTENTION_LIST_MAX = 25;
export const ATTENTION_GROUPS = GROUPS.map((g) => g.id);

const WIKIMEDIA_URL = "https://wikimedia.org/api/rest_v1/#/Pageviews%20data";
export const COMPUTED_LABEL = "Computed by Falcon from Wikimedia pageviews: readers / median of the 90 days before, capped at 8x";
const AVG_LABEL = "Computed by Falcon from Wikimedia pageviews (averages over the days named)";
export const MEANING =
  "Attention counts people reading the English Wikipedia article. It says how many looked, not what they think or which way the price goes: a spike can come from good news, bad news, a product launch, a scandal or a film. It is not sentiment and not a signal to trade.";
const METHOD = `multiple: readers that day / the median daily readers of the ${BASELINE_DAYS} days before it (that day left out), capped at ${CAP}x; none until ${MIN_BASELINE} earlier days exist. normal: that median. "High" days: ${HIGH}x or more. Readers are English Wikipedia pageviews by people (Wikimedia's user agent type), all access methods, for the article named.`;

/* ------------------------------------------------------------------ matching */

/** Company-name words that are not the name ("Inc", "Corp", "Holdings"), and question words. */
const NOISE = /^(the|inc|incorporated|corp|corporation|co|company|companies|group|holdings?|plc|ltd|limited|sa|nv|ag|class|a|b|c|stock|stocks|shares?|hisse\w*|sirket\w*|ilgi|attention|interest)$/;

/** Hand aliases by subject id: common and Turkish names the labels and titles miss. */
export const SUBJECT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  GOOGL: ["Google", "Alphabet"],
  META: ["Facebook", "Meta"],
  "BRK-B": ["Berkshire"],
  "w:Artificial_intelligence": ["AI", "Yapay zeka", "Yapay zekâ"],
  "w:Gold_as_an_investment": ["Altın", "Gold price"],
  "w:Silver_as_an_investment": ["Gümüş"],
  "w:Price_of_oil": ["Oil", "Petrol", "Crude oil", "Ham petrol"],
  "w:Inflation": ["Enflasyon"],
  "w:Recession": ["Resesyon", "Durgunluk"],
  "w:Federal_Reserve": ["Fed", "FOMC"],
  "w:Federal_funds_rate": ["Fed funds", "Faiz kararı"],
  "w:Interest_rate": ["Faiz", "Interest rates"],
  "w:Tariff": ["Tariffs", "Gümrük vergisi"],
  "w:Unemployment": ["İşsizlik"],
  "w:Cryptocurrency": ["Kripto", "Crypto"],
  "w:Bitcoin": ["BTC"],
  "w:Ethereum": ["ETH", "Ether"],
  "w:Strait_of_Hormuz": ["Hürmüz", "Hormuz"],
  "w:Suez_Canal": ["Süveyş"],
  "w:Quantum_computing": ["Kuantum", "Quantum"],
  "w:Nuclear_power": ["Nükleer enerji", "Nuclear"],
  "w:Electric_vehicle": ["EV", "Elektrikli araç"],
  "w:Meme_stock": ["Meme stocks"],
};

/** Folded words with the company-suffix and question noise left out (all words when nothing is left). */
export function subjectWords(s: string): string[] {
  const all = foldName(s.replace(/_/g, " ").replace(/\([^)]*\)/g, " ")).split(" ").filter(Boolean);
  const core = all.filter((w) => !NOISE.test(w));
  return core.length ? core : all;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well `query` names `alias`: 0 (not at all) to 100 (the same words). Pure. */
export function aliasScore(query: string, alias: string): number {
  const q = subjectWords(query);
  const a = subjectWords(alias);
  if (!q.length || !a.length) return 0;
  const qs = q.join(" ");
  const as = a.join(" ");
  if (qs === as) return 100;
  const close = (x: string, y: string) => x === y || (Math.min(x.length, y.length) >= 5 && editDistance(x, y) <= (Math.max(x.length, y.length) >= 8 ? 2 : 1));
  // Every alias word in the query ("nvidia ya ilgi" names "nvidia"); short aliases only as whole words.
  if (as.length >= 3 && a.every((w) => q.some((x) => close(x, w)))) return a.every((w) => q.includes(w)) ? 85 : 75;
  // The query starts the alias ("berk" -> "berkshire hathaway").
  if (qs.length >= 4 && as.startsWith(qs)) return 70;
  if (q.every((w) => w.length >= 4 && a.some((x) => close(x, w)))) return 60;
  if (qs.length >= 5 && editDistance(qs, as) <= 2) return 55;
  return 0;
}

export type SubjectMatch = { subject: Subject; score: number; via: string };

/**
 * The subjects `query` names, best first: a ticker of a company (exact, any of
 * its listed classes: GOOG and GOOGL), then its label, its Wikipedia title or
 * a hand alias, matched loosely in English and Turkish ("Nvidia'ya", "Altın").
 * A ticker in capitals wins over a name; "Ford" the word still finds Ford Motor. Pure.
 */
export function matchSubject(query: string, subjects: readonly Subject[] = allSubjects(), min = 55): SubjectMatch[] {
  const raw = query.trim().replace(/^\$/, "");
  if (!raw) return [];
  const first = raw.replace(/['’`].*$/u, "").trim();
  const asTicker = /^[A-Za-z]{1,5}([.\-/][A-Za-z])?$/.test(first) ? first.toUpperCase().replace(/[./]/g, "-") : null;
  const capitals = asTicker !== null && first === first.toUpperCase();
  const out: SubjectMatch[] = [];
  for (const s of subjects) {
    let best: SubjectMatch | null = null;
    if (asTicker && s.tickers.includes(asTicker)) best = { subject: s, score: capitals ? 101 : 92, via: `ticker ${asTicker}` };
    for (const alias of [s.label, s.title, ...(SUBJECT_ALIASES[s.id] ?? [])]) {
      const score = aliasScore(raw, alias);
      if (score >= min && (!best || score > best.score)) best = { subject: s, score, via: alias.replace(/_/g, " ") };
    }
    if (best) out.push(best);
  }
  return out.sort((x, y) => y.score - x.score);
}

/* ------------------------------------------------------------------ shaping */

const DAY_MS = 86_400_000;
const dayAt = (start: string, i: number) => new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);
const readersAt = (s: AttentionSubject, i: number): number | null => (s.v[i] === undefined || s.v[i]! < 0 ? null : s.v[i]!);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** The median of the BASELINE_DAYS days before day `i` (the multiple's denominator), null with too little history. Pure. */
export function normalAt(s: AttentionSubject, i: number): number | null {
  const before: number[] = [];
  for (let k = Math.max(0, i - BASELINE_DAYS); k < i; k++) {
    const v = readersAt(s, k);
    if (v !== null) before.push(v);
  }
  return before.length >= MIN_BASELINE ? Math.max(1, median(before)!) : null;
}

/** Readers and multiples over days [from, to] of the subject's window. Pure. */
function span(s: AttentionSubject, start: string, from: number, to: number) {
  const readers: number[] = [];
  const mults: { i: number; m: number }[] = [];
  for (let i = Math.max(0, from); i <= to; i++) {
    const v = readersAt(s, i);
    if (v !== null) readers.push(v);
    const m = fromTenths(s.m[i]);
    if (m !== null) mults.push({ i, m });
  }
  const top = mults.reduce<{ i: number; m: number } | null>((b, x) => (!b || x.m >= b.m ? x : b), null);
  return {
    from: dayAt(start, Math.max(0, from)),
    to: dayAt(start, to),
    avgReaders: round(mean(readers), 0),
    avgMultiple: round(mean(mults.map((x) => x.m)), 1),
    highDays: mults.filter((x) => x.m >= HIGH).length,
    maxMultiple: top ? top.m : null,
    maxMultipleDate: top ? dayAt(start, top.i) : null,
  };
}

/** The highest multiples of days [from, to], at least `gap` days apart and at HIGH or more, highest first. Pure. */
export function peaksOf(s: AttentionSubject, start: string, from: number, to: number, n = 3, gap = 7): { date: string; multiple: number; readers: number | null; capped?: true }[] {
  const days: { i: number; m: number }[] = [];
  for (let i = Math.max(0, from); i <= to; i++) {
    const m = fromTenths(s.m[i]);
    if (m !== null && m >= HIGH) days.push({ i, m });
  }
  // At the same multiple (the cap, mostly) the day with more readers first, then the later day.
  days.sort((a, b) => b.m - a.m || (readersAt(s, b.i) ?? 0) - (readersAt(s, a.i) ?? 0) || b.i - a.i);
  const picked: { i: number; m: number }[] = [];
  for (const d of days) {
    if (picked.length >= n) break;
    if (picked.every((p) => Math.abs(p.i - d.i) >= gap)) picked.push(d);
  }
  return picked.map((p) => ({ date: dayAt(start, p.i), multiple: p.m, readers: readersAt(s, p.i), ...(p.m >= CAP ? { capped: true as const } : {}) }));
}

type Window = { start: string; end: string; source: string; notes: string[] };

/** One subject's result over its last `days` days. Pure. */
export function attentionSubjectResult(s: AttentionSubject, sub: Pick<Subject, "tickers">, w: Window, days: number, matched: { query: string; via: string; alsoClose?: string[] }) {
  const last = s.v.length - 1;
  if (last < 0) throw new ToolError(`No readership data for ${s.label}.`);
  const from = Math.max(0, last - days + 1);
  const latestMult = fromTenths(s.m[last]);
  const article = `https://en.wikipedia.org/wiki/${encodeURIComponent(s.title)}`;
  const series: [string, number | null, number | null][] = [];
  const normal: [string, number | null][] = [];
  const readers: [string, number | null][] = [];
  for (let i = from; i <= last; i++) {
    const d = dayAt(w.start, i);
    const v = readersAt(s, i);
    series.push([d, v, fromTenths(s.m[i])]);
    readers.push([d, v]);
    const n = normalAt(s, i);
    normal.push([d, n === null ? null : Math.round(n)]);
  }
  const notes = [...w.notes];
  if (latestMult !== null && latestMult >= CAP) notes.push(`The latest multiple is at the ${CAP}x cap: readers were ${CAP} times the normal or more.`);
  return {
    source: { label: `Wikimedia pageviews, English Wikipedia "${s.title.replace(/_/g, " ")}", people only, through ${w.end}`, url: article, as_of: w.end },
    subject: { label: s.label, ticker: s.ticker?.replace("-", ".") ?? null, ...(sub.tickers.length > 1 ? { tickers: sub.tickers.map((t) => t.replace("-", ".")) } : {}), group: s.group, kind: s.kind, article },
    matched,
    latest: { date: dayAt(w.start, last), readers: readersAt(s, last), multiple: latestMult, normal: normal[normal.length - 1]![1] },
    last7: span(s, w.start, last - 6, last),
    last30: span(s, w.start, last - 29, last),
    window: {
      from: dayAt(w.start, from),
      to: dayAt(w.start, last),
      days: last - from + 1,
      totalReaders: series.reduce((a, r) => a + (r[1] ?? 0), 0),
      mostReaders: series.reduce<{ date: string; readers: number } | null>((b, r) => (r[1] !== null && (!b || r[1] > b.readers) ? { date: r[0], readers: r[1] } : b), null),
    },
    peaks: peaksOf(s, w.start, from, last),
    sources: [
      { covers: ["latest.multiple", "latest.normal", "peaks.multiple"], label: COMPUTED_LABEL, as_of: w.end },
      { covers: ["last7", "last30", "window.totalReaders"], label: AVG_LABEL, as_of: w.end },
    ],
    meaning: MEANING,
    method: METHOD,
    seriesColumns: ["date", "readers", "multiple"],
    series,
    chart: {
      kind: "line",
      title: `${s.label}: English Wikipedia readers per day`.slice(0, 120),
      subtitle: `Readers against the ${BASELINE_DAYS}-day median (normal), last ${series.length} days`,
      source: `Wikimedia pageviews (people only), through ${w.end}`,
      axes: { y: { label: "Readers per day" } },
      series: [
        { name: "Readers", points: readers },
        { name: `${BASELINE_DAYS}-day median`, points: normal },
      ],
    },
    note: "Answer with the cited figures first (latest, last7, last30, peaks). Draw `chart` (pass it to show_chart unchanged) only when the member asks for a chart, and only after those figures: once a chart is shown its numbers are not repeated.",
    ...(notes.length ? { notes } : {}),
  };
}

/** The day's most-above-normal list. Pure. */
export function attentionListResult(subjects: readonly AttentionSubject[], w: Window & { listed: number }, limit: number, group: string | null) {
  const index = (subjects[0]?.v.length ?? 0) - 1;
  if (index < 0) throw new ToolError("No readership data right now.");
  const day = dayAt(w.start, index);
  const summary = daySummary(subjects, index, day, limit);
  const byId = new Map(subjects.map((s) => [s.id, s]));
  return {
    source: { label: `Wikimedia pageviews, English Wikipedia, people only, ${day}`, url: WIKIMEDIA_URL, as_of: day },
    day,
    ...(group ? { group } : {}),
    counted: summary.counted,
    highCount: summary.high,
    readersAll: summary.readers,
    summary: summary.text,
    top: summary.top.map((r) => {
      const s = byId.get(r.id);
      const last7 = s ? span(s, w.start, index - 6, index) : null;
      return {
        label: r.label,
        ticker: s?.ticker?.replace("-", ".") ?? null,
        group: r.group,
        readers: r.readers,
        multiple: r.multiple,
        ...(r.multiple >= CAP ? { capped: true } : {}),
        avgMultiple7d: last7?.avgMultiple ?? null,
      };
    }),
    sources: [{ covers: ["top.multiple", "top.avgMultiple7d", "highCount"], label: COMPUTED_LABEL, as_of: day }],
    meaning: MEANING,
    method: METHOD,
    subjects: `${subjects.length} of ${w.listed} subjects had data (S&P 500 companies plus curated private companies, themes, crypto, assets, macro and geopolitical topics).`,
    ...(w.notes.length ? { notes: w.notes } : {}),
  };
}

/* ------------------------------------------------------------------ the tool */

function waitFor<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError"));
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export type AttentionInput = { subject?: unknown; days?: number; group?: unknown; limit?: number };

export async function attentionTool(input: AttentionInput, ctx: DeskToolContext, signal: AbortSignal) {
  const nowMs = ctx.now?.() ?? Date.now();
  const query = typeof input.subject === "string" ? input.subject.trim().slice(0, 80) : "";

  if (query) {
    const days = input.days === undefined ? ATTENTION_DAYS_DEFAULT : Math.round(input.days);
    if (!Number.isFinite(days) || days < ATTENTION_DAYS_MIN || days > ATTENTION_DAYS_MAX) throw new ToolError(`days must be ${ATTENTION_DAYS_MIN} to ${ATTENTION_DAYS_MAX}.`);
    const matches = matchSubject(query);
    const hit = matches[0];
    if (!hit) {
      throw new ToolError(
        `"${query}" is not one of Falcon's ${allSubjects().length} attention subjects (S&P 500 companies by ticker or name, plus curated private companies, themes, crypto, assets, macro and geopolitical topics). Say it is not tracked; call attention without a subject for the day's list.`,
      );
    }
    // The 400-day window: the 90-day median behind each day of the series needs the days before it.
    const res = await waitFor(loadAttention({ window: 400, group: null, day: null, nowMs }), signal);
    const s = res.subjects.find((x) => x.id === hit.subject.id);
    if (!s) throw new ToolError(`No readership data for ${hit.subject.label} right now${res.source === "live" ? " (Wikimedia is read live for the largest subjects only)" : ""}.`);
    const others = matches.slice(1, 4).filter((m) => m.score >= hit.score - 10).map((m) => m.subject.label);
    return attentionSubjectResult(s, hit.subject, { start: res.start, end: res.end, source: res.source, notes: res.notes }, days, { query, via: hit.via, ...(others.length ? { alsoClose: others } : {}) });
  }

  const group = typeof input.group === "string" && input.group.trim() ? input.group.trim() : null;
  if (group && !(ATTENTION_GROUPS as string[]).includes(group)) throw new ToolError(`group must be one of ${ATTENTION_GROUPS.join(", ")}.`);
  const limit = input.limit === undefined ? ATTENTION_LIST_DEFAULT : Math.round(input.limit);
  if (!Number.isFinite(limit) || limit < 1 || limit > ATTENTION_LIST_MAX) throw new ToolError(`limit must be 1 to ${ATTENTION_LIST_MAX}.`);
  const res = await waitFor(loadAttention({ window: 90, group, day: null, nowMs }), signal);
  return attentionListResult(res.subjects, { start: res.start, end: res.end, source: res.source, notes: res.notes, listed: res.listed }, limit, group);
}
