/**
 * What the landing page's scroll story shows, read from public/hero/story.json
 * (written by scripts/hero-story.ts). Every number on screen is formatted
 * here from that file; nothing is typed in by hand. Pure, server-safe.
 */

import type storyJson from "@/public/hero/story.json";

export type StoryJson = typeof storyJson;

export type StoryView = {
  ticker: string;
  name: string;
  /** Closes of the window, oldest first; `eventIndex` is the last close before the release. */
  closes: number[];
  eventIndex: number;
  step2Label: string;
  quote: { before: string; key: string; after: string; url: string };
  summary: string;
  test: {
    n: number;
    nLabel: string;
    hitRate: number;
    hitLabel: string;
    lo: number;
    hi: number;
    loLabel: string;
    hiLabel: string;
    /** Past outcomes signed in the tested direction (positive: moved the same way). */
    outcomes: number[];
    thisEvent: number;
    rangeLabel: string;
  };
  options: { implied: number; model: number; impliedLabel: string; modelLabel: string; snapshotLabel: string };
  testedOnLabel: string;
  portfolio: { ticker: string; weight: number; weightLabel: string }[];
  weightLabel: string;
  note: { time: string; dayLabel: string; headline: string };
  sources: { figure: string; source: string }[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-03" as "Dec 3". */
function dayLabel(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${d}`;
}

/** A fraction as a whole percent: 0.4603 -> "46%". */
const pct0 = (x: number) => `${Math.round(x * 100)}%`;
/** A fraction as a percent with one decimal, no sign: 0.0979 -> "9.8". */
const pct1 = (x: number) => (x * 100).toFixed(1);

/** New York clock time of an ISO instant ("15:45"). */
function nyClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

export function storyView(s: StoryJson): StoryView {
  const { sentence, key } = s.event.quote;
  const at = sentence.indexOf(key);
  const implied = pct1(s.options.impliedMove);
  const model = pct1(s.options.model.expectedMove);
  const own = s.portfolio.holdings.find((h) => h.ticker === s.company.ticker)!;
  const closes = s.prices.closes.map((c) => c.close);
  const pre = s.prices.closes.slice(0, s.prices.eventIndex + 1);
  return {
    ticker: s.company.ticker,
    name: s.company.name,
    closes,
    eventIndex: s.prices.eventIndex,
    step2Label: `${dayLabel(s.event.reportDate)}, ${s.event.filing.acceptedNy} ET, ${s.company.name} files its ${s.event.filing.form}.`,
    quote: { before: sentence.slice(0, at), key, after: sentence.slice(at + key.length), url: s.event.filing.releaseUrl },
    summary: s.event.summary,
    test: {
      n: s.test.n,
      nLabel: s.test.n.toLocaleString("en-US"),
      hitRate: s.test.hitRate,
      hitLabel: pct0(s.test.hitRate),
      lo: s.test.wilsonLo,
      hi: s.test.wilsonHi,
      loLabel: pct0(s.test.wilsonLo),
      hiLabel: pct0(s.test.wilsonHi),
      outcomes: s.test.outcomes.map((o) => o.signed),
      thisEvent: s.test.thisEvent.signed,
      rangeLabel: `${dayLabel(s.test.firstDate)} to ${dayLabel(s.test.lastDate)}`,
    },
    options: {
      implied: s.options.impliedMove,
      model: s.options.model.expectedMove,
      impliedLabel: implied,
      modelLabel: model,
      snapshotLabel: `${dayLabel(s.options.snapshotSession)}, ${nyClock(s.options.snapshotAt)} ET`,
    },
    testedOnLabel: s.options.testedOn.reports.toLocaleString("en-US"),
    portfolio: s.portfolio.holdings.map((h) => ({ ticker: h.ticker, weight: h.weight, weightLabel: `${pct1(h.weight)}%` })),
    weightLabel: pct1(own.weight),
    note: {
      time: s.note.local,
      dayLabel: dayLabel(s.note.day),
      headline: s.event.noteHeadline.replace("{implied}", `${implied}%`).replace("{model}", `${model}%`),
    },
    sources: [
      { figure: key, source: `${s.event.filing.form} on SEC EDGAR, ${dayLabel(s.event.reportDate)}, ${s.event.filing.acceptedNy} ET` },
      { figure: `${pre.length} daily closes`, source: `Price data, ${dayLabel(pre[0]!.date)} to ${dayLabel(pre[pre.length - 1]!.date)}` },
      { figure: `${s.test.n.toLocaleString("en-US")} past events`, source: `Earnings history, ${dayLabel(s.test.firstDate)} to ${dayLabel(s.test.lastDate)}` },
      { figure: `${implied}% and ${model}%`, source: `Options data, ${dayLabel(s.options.snapshotSession)}, ${nyClock(s.options.snapshotAt)} ET` },
    ],
  };
}
