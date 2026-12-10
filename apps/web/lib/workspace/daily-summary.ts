/**
 * The Today page's Daily summary: a few sentences written from templates
 * over the data the page already has (the market calendar, classified news
 * of the last 24 hours, the member's portfolio and its quotes), then one
 * recommendation drawn from the same data. Nothing is invented: a sentence
 * whose data is missing is left out, and with nothing to say the summary is
 * null (the section hides). Pure: no fetch, no clock.
 */

import { dayLabel, uniqueTickers, type CalendarItem, type NewsStory } from "./today-suggestions";

/** A run of text; `bold` ones carry the key numbers and names. */
export type Part = { text: string; bold?: boolean };

export type DailySummary = { paragraph: Part[]; recommendation: Part[] };

/** The member's sized holdings in their main currency (holdings totals). */
export type HoldingsTotal = { currency: string; value: number; dayChange: number | null; positions: number };

export type SummaryInput = {
  /** Today in New York, YYYY-MM-DD. */
  today: string;
  windowEnd: string;
  nowMs: number;
  /** Earnings and macro events from today to windowEnd; null when the calendar did not answer. */
  events: CalendarItem[] | null;
  /** High and mid impact stories, newest first; null when the news did not answer. */
  news: NewsStory[] | null;
  /** True when the news list was cut at its limit while still inside the last 24 hours (counts are then lower bounds). */
  newsTruncated?: boolean;
  /** The member's portfolio tickers. */
  portfolio: string[];
  /** Sized holdings, or null without sizes. */
  holdings: HoldingsTotal | null;
  /** Moves since the previous close of the portfolio's tickers, in percent. */
  moves: Record<string, number>;
};

const DAY_MS = 86_400_000;

const b = (text: string): Part => ({ text, bold: true });
const t = (text: string): Part => ({ text });

/** "a", "a and b", "a, b and c" as parts. */
function andParts(items: Part[][]): Part[] {
  const out: Part[] = [];
  items.forEach((p, i) => {
    if (i > 0) out.push(t(i === items.length - 1 ? " and " : ", "));
    out.push(...p);
  });
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function money(value: number, currency: string): string {
  const abs = Math.abs(value);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: abs >= 100 ? 0 : 2, minimumFractionDigits: abs >= 100 ? 0 : 2 }).format(abs);
  } catch {
    return `${abs.toFixed(abs >= 100 ? 0 : 2)} ${currency}`;
  }
}

const pct = (v: number) => `${Math.abs(v).toFixed(1)}%`;

/** "up 1.2%", "down 0.4%", "flat". */
function moveWords(changePct: number): string {
  if (Math.abs(changePct) < 0.05) return "flat";
  return `${changePct > 0 ? "up" : "down"} ${pct(changePct)}`;
}

/** Tickers by how many stories name them, most first. */
function topTickers(stories: NewsStory[], n: number): string[] {
  const counts = new Map<string, number>();
  for (const s of stories) for (const tk of new Set(s.tickers)) counts.set(tk, (counts.get(tk) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0]))
    .slice(0, n)
    .map(([tk]) => tk);
}

/** The options-implied move of an earnings event, as a fraction, when the calendar has one. */
function expected(e: CalendarItem): number | null {
  const em = e.details.expectedMove as { expected?: unknown } | undefined;
  return typeof em?.expected === "number" && Number.isFinite(em.expected) ? em.expected : null;
}

const timeOf = (e: CalendarItem): "before" | "after" | null => {
  const tm = e.details.time;
  return tm === "before_open" ? "before" : tm === "after_close" ? "after" : null;
};

/** The summary, or null when there is nothing to say. Pure. */
export function buildDailySummary(input: SummaryInput): DailySummary | null {
  const { today, windowEnd, nowMs, events, news, newsTruncated = false, portfolio, holdings, moves } = input;
  const mine = new Set(portfolio);
  const sentences: Part[][] = [];

  // Earnings on the calendar today.
  const earnings = events ? uniqueTickers(events.filter((e) => e.type === "earnings" && e.date >= today && e.date <= windowEnd)) : null;
  const todays = earnings?.filter((e) => e.date === today) ?? [];
  if (earnings) {
    if (todays.length) {
      const before = todays.filter((e) => timeOf(e) === "before").length;
      const after = todays.filter((e) => timeOf(e) === "after").length;
      const named = [...todays].sort((a, c) => Number(mine.has(c.ticker!)) - Number(mine.has(a.ticker!)) || (expected(c) ?? -1) - (expected(a) ?? -1)).slice(0, 3);
      const s: Part[] = [b(plural(todays.length, "company", "companies")), t(" on Falcon's calendar "), t(todays.length === 1 ? "reports" : "report"), t(" earnings today")];
      const split: Part[][] = [];
      if (before) split.push([b(`${before} before the open`)]);
      if (after) split.push([b(`${after} after the close`)]);
      if (split.length && todays.length > 1) s.push(t(", "), ...andParts(split));
      if (todays.length > named.length) s.push(t(", including "), ...andParts(named.map((e) => [b(e.ticker!)])));
      else if (todays.length > 1) s.push(t(": "), ...andParts(named.map((e) => [b(e.ticker!)])));
      else s.push(t(": "), b(named[0]!.ticker!), ...(split.length ? [t(timeOf(named[0]!) === "before" ? " before the open" : " after the close")] : []));
      s.push(t("."));
      sentences.push(s);
      const widest = todays.filter((e) => expected(e) !== null).sort((a, c) => expected(c)! - expected(a)!)[0];
      if (widest) sentences.push([t("Options price the largest move in "), b(widest.ticker!), t(", about "), b(pct(expected(widest)! * 100)), t(" either way.")]);
    } else if (earnings.length) {
      const next = earnings[0]!;
      sentences.push([t("No company on Falcon's calendar reports earnings today; next up is "), b(next.ticker!), t(" on "), b(dayLabel(next.date)), t(".")]);
    }
  }

  // Classified news of the last 24 hours.
  const since = nowMs - DAY_MS;
  const recent = news ? news.filter((n) => Date.parse(n.datetime) >= since) : null;
  if (recent) {
    const high = recent.filter((n) => n.impact !== "mid");
    const mid = recent.filter((n) => n.impact === "mid");
    const count = (n: number, label: string) => b(`${newsTruncated ? "at least " : ""}${n} ${label}`);
    if (recent.length) {
      const top = topTickers(high.length ? high : recent, 3);
      const counts: Part[][] = [];
      if (high.length) counts.push([count(high.length, "high impact")]);
      if (mid.length) counts.push([count(mid.length, "mid impact")]);
      const s: Part[] = [t("Since yesterday Falcon flagged "), ...andParts(counts), t(` ${recent.length === 1 ? "story" : "stories"}`)];
      if (top.length) s.push(t("; "), ...andParts(top.map((tk) => [b(tk)])), t(` ${top.length === 1 ? "comes" : "come"} up most`));
      s.push(t("."));
      sentences.push(s);
    } else sentences.push([t("Falcon flagged no high or mid impact stories since yesterday.")]);
  }

  // Macro releases from today through the window.
  const macro = events ? events.filter((e) => e.type === "macro" && e.date >= today && e.date <= windowEnd) : null;
  const isOut = (e: CalendarItem) => !e.allDay && Date.parse(e.end) <= nowMs;
  const upcomingToday = macro?.filter((e) => e.date === today && !isOut(e)) ?? [];
  if (macro) {
    const outToday = macro.filter((e) => e.date === today && isOut(e));
    const later = macro.filter((e) => e.date > today);
    if (outToday.length) sentences.push([t("The "), ...andParts(outToday.map((e) => [b(e.title)])), t(` came out today${outToday.length === 1 && outToday[0]!.timeLabel ? ` at ${outToday[0]!.timeLabel}` : ""}.`)]);
    if (upcomingToday.length) sentences.push([t("The "), ...andParts(upcomingToday.map((e) => [b(e.title)])), t(` ${upcomingToday.length === 1 ? "is" : "are"} due today`), ...(upcomingToday.length === 1 && upcomingToday[0]!.timeLabel ? [t(" at "), b(upcomingToday[0]!.timeLabel)] : []), t(".")]);
    if (later.length) sentences.push([t("Coming up: "), ...andParts(later.slice(0, 3).map((e) => [b(e.title), t(" on "), b(dayLabel(e.date))])), t(".")]);
    if (!macro.length) sentences.push([t("No macro releases are scheduled through "), b(dayLabel(windowEnd)), t(".")]);
  }

  // The member's portfolio.
  const theirNews = recent ? recent.filter((n) => n.impact !== "mid" && n.tickers.some((tk) => mine.has(tk))) : [];
  const theirEarnings = earnings?.filter((e) => mine.has(e.ticker!)) ?? [];
  if (portfolio.length) {
    if (holdings && holdings.value > 0) {
      const s: Part[] = [t("Your "), b(plural(holdings.positions, "position", "positions")), t(` ${holdings.positions === 1 ? "is" : "are"} worth `), b(money(holdings.value, holdings.currency))];
      if (holdings.dayChange !== null) {
        const before = holdings.value - holdings.dayChange;
        const p = before > 0 ? (holdings.dayChange / before) * 100 : null;
        if (Math.abs(holdings.dayChange) < 0.005) s.push(t(", "), b("flat"), t(" since the previous close"));
        else s.push(t(", "), b(`${holdings.dayChange > 0 ? "up" : "down"} ${money(holdings.dayChange, holdings.currency)}${p !== null ? ` (${pct(p)})` : ""}`), t(" since the previous close"));
      }
      s.push(t("."));
      sentences.push(s);
    } else {
      sentences.push([t("Your portfolio lists "), b(plural(portfolio.length, "ticker", "tickers")), t(".")]);
    }
    const moved = portfolio.filter((tk) => typeof moves[tk] === "number" && Number.isFinite(moves[tk])).sort((a, c) => Math.abs(moves[c]!) - Math.abs(moves[a]!))[0];
    if (moved && Math.abs(moves[moved]!) >= 0.05) sentences.push([t("The biggest move is "), b(moved), t(", "), b(moveWords(moves[moved]!)), t(".")]);
    if (theirEarnings.length) {
      sentences.push([...andParts(theirEarnings.slice(0, 3).map((e) => [b(e.ticker!), ...(e.date === today ? [t(" "), b("today")] : [t(" on "), b(dayLabel(e.date))])])), t(theirEarnings.length === 1 ? " reports earnings." : " report earnings.")]);
    }
    if (theirNews.length) {
      const named = topTickers(theirNews, 6).filter((tk) => mine.has(tk)).slice(0, 3);
      sentences.push([b(plural(theirNews.length, "high impact story", "high impact stories")), t(` since yesterday ${theirNews.length === 1 ? "names" : "name"} your holdings`), ...(named.length ? [t(", led by "), ...andParts(named.map((tk) => [b(tk)]))] : []), t(".")]);
    }
  }

  if (!sentences.length) return null;
  const paragraph = sentences.flatMap((s, i) => (i ? [t(" "), ...s] : s));
  return { paragraph, recommendation: recommend({ todays, theirEarnings, theirNews, upcomingToday, recent, mine, today }) };
}

/** One concrete next step from the same data, most pressing first. */
function recommend({
  todays,
  theirEarnings,
  theirNews,
  upcomingToday,
  recent,
  mine,
  today,
}: {
  todays: CalendarItem[];
  theirEarnings: CalendarItem[];
  theirNews: NewsStory[];
  upcomingToday: CalendarItem[];
  recent: NewsStory[] | null;
  mine: Set<string>;
  today: string;
}): Part[] {
  const ownToday = theirEarnings.find((e) => e.date === today);
  if (ownToday) {
    const when = timeOf(ownToday);
    if (when === "before") return [t("Recommend reviewing "), b(ownToday.ticker!), t("'s earnings report from "), b("before the open"), t(".")];
    return [t("Recommend reviewing "), b(ownToday.ticker!), t(" ahead of its earnings "), b(when === "after" ? "after the close" : "today"), t(".")];
  }
  if (theirNews.length) return [t("Recommend checking the "), b(plural(theirNews.length, "high impact story", "high impact stories")), t(" on your holdings.")];
  const ownNext = theirEarnings[0];
  if (ownNext) return [t("Recommend preparing for "), b(ownNext.ticker!), t(" earnings on "), b(dayLabel(ownNext.date)), t(".")];
  const macro = upcomingToday[0];
  if (macro) return [t("Recommend watching the "), b(macro.title), ...(macro.timeLabel ? [t(" at "), b(macro.timeLabel)] : []), t(".")];
  const high = recent?.filter((n) => n.impact !== "mid") ?? [];
  const top = topTickers(high, 1)[0];
  if (top) return [t("Recommend starting with the high impact news on "), b(top), t(".")];
  const report = todays.find((e) => !mine.has(e.ticker!));
  if (report) return [t("Recommend looking at today's earnings from "), b(report.ticker!), t(".")];
  return [t("Nothing stands out so far today.")];
}
