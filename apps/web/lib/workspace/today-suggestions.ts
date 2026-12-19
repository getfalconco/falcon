/**
 * The Today page's suggestion chips under the Falcon AI composer: prompts
 * built from what Falcon has right now (the market calendar's earnings and
 * macro events, the member's portfolio, high impact news), then generic ones
 * that are always true. A chip only names data it was given; when a source
 * did not answer (null) its chip falls back to a generic prompt that names
 * nothing.
 *
 * With a portfolio the chips are the portfolio's: the Daily summary's own
 * chips first when it has them (lib/today/portfolio-summary.ts summaryChips:
 * a holding's earnings in the next 7 days from the summary's calendar, what
 * moved the biggest notable holding, the portfolio against its benchmark),
 * else earnings of held names only and "What moved my portfolio". A ticker
 * the member does not hold is never named in an earnings chip.
 * Pure: no fetch, no clock (the caller passes `today` and `nowMs`).
 */

export type SuggestionIcon = "earnings" | "portfolio" | "reporting" | "news" | "macro" | "market" | "strategy";

export type Suggestion = {
  id: string;
  icon: SuggestionIcon;
  /** The chip's text. */
  label: string;
  /** What Falcon AI is asked when the chip is clicked. */
  prompt: string;
  /** True when the chip was built from live data (calendar, portfolio, news). */
  live: boolean;
};

/** The calendar fields used here (lib/calendar/client.ts MarketEvent). */
export type CalendarItem = {
  type: string;
  ticker: string | null;
  title: string;
  /** New York date, YYYY-MM-DD. */
  date: string;
  /** ISO end instant when timed, else the date. */
  end: string;
  allDay: boolean;
  timeLabel: string | null;
  details: Record<string, unknown>;
};

/** A classified story: its time, impact and the tickers it names (affected first). */
export type NewsStory = { datetime: string; tickers: string[]; impact?: "high" | "mid" };

export type SuggestionInput = {
  /** Today in New York, YYYY-MM-DD. */
  today: string;
  /** The last day of the calendar window asked for (YYYY-MM-DD). */
  windowEnd: string;
  nowMs: number;
  /** Earnings and macro events from `today` to `windowEnd`; null when the calendar did not answer. */
  events: CalendarItem[] | null;
  /** The member's portfolio tickers. */
  portfolio: string[];
  /** High (and mid) impact stories, newest first; null when the news did not answer. Only high ones make a chip. */
  news: NewsStory[] | null;
  /** The Daily summary's chips for the same portfolio (only held tickers); null or empty while it has none. */
  portfolioChips?: { id: string; kind: string; label: string; prompt: string }[] | null;
};

const DAY_MS = 86_400_000;

/** YYYY-MM-DD in New York for an instant. Pure. */
export function nyDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** A YYYY-MM-DD date `days` later. Pure. */
export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** "Mon Dec 14" for a YYYY-MM-DD date. Pure. */
export function dayLabel(ymd: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${ymd}T12:00:00Z`)).replace(",", "");
}

/** "ORCL, MU, NKE" with "+2" past `max`. Pure. */
function shortList(tickers: string[], max = 3): string {
  const head = tickers.slice(0, max).join(", ");
  return tickers.length > max ? `${head} +${tickers.length - max}` : head;
}

/** "before the open", "after the close", or the event's time label. */
export function timing(e: CalendarItem): string | null {
  const when = e.details.when;
  return typeof when === "string" && when ? when : e.timeLabel;
}

export function uniqueTickers(events: CalendarItem[]): CalendarItem[] {
  const seen = new Set<string>();
  return events.filter((e) => e.ticker && !seen.has(e.ticker) && seen.add(e.ticker));
}

/** The suggestions in order: live ones first, then the generic ones. Pure. */
export function buildSuggestions(input: SuggestionInput): Suggestion[] {
  const { today, windowEnd, nowMs, events, portfolio, news } = input;
  const out: Suggestion[] = [];
  const own = input.portfolioChips?.length ? input.portfolioChips : null;
  const mine = new Set(portfolio);
  const all = events ? uniqueTickers(events.filter((e) => e.type === "earnings" && e.date >= today && e.date <= windowEnd)) : null;
  // A member with holdings sees earnings of their own names only.
  const earnings = all && mine.size ? all.filter((e) => mine.has(e.ticker!)) : all;

  if (own) {
    for (const c of own) out.push({ id: `own-${c.id}`, icon: c.kind === "earnings" ? "reporting" : "portfolio", label: c.label, prompt: c.prompt, live: true });
  } else if (mine.size) {
    // The portfolio's own chips while the summary has none: held names reporting in the window, then what moved.
    if (earnings?.length) {
      const named = earnings.map((e) => `${e.ticker} (${e.date === today ? "today" : dayLabel(e.date)}${timing(e) ? `, ${timing(e)}` : ""})`);
      out.push({
        id: "reporting",
        icon: "reporting",
        label: `My earnings ahead: ${shortList(earnings.map((e) => e.ticker!))}`,
        prompt: `Holdings of mine reporting earnings soon: ${named.join(", ")}. What is priced in, and how have they moved after past reports?`,
        live: true,
      });
    }
  } else if (earnings) {
    const todays = earnings.filter((e) => e.date === today);
    if (todays.length) {
      const list = todays;
      const named = list.slice(0, 12).map((e) => (timing(e) ? `${e.ticker} (${timing(e)})` : e.ticker!));
      out.push({
        id: "earnings-today",
        icon: "earnings",
        label: `Earnings today: ${shortList(list.map((e) => e.ticker!))}`,
        prompt: `Earnings today: ${named.join(", ")}. What should I watch in each report, and how big a move are options pricing in?`,
        live: true,
      });
    } else if (earnings.length) {
      const named = earnings.slice(0, 12).map((e) => `${e.ticker} (${dayLabel(e.date)}${timing(e) ? `, ${timing(e)}` : ""})`);
      out.push({
        id: "earnings-ahead",
        icon: "earnings",
        label: `Upcoming earnings: ${shortList(earnings.map((e) => e.ticker!))}`,
        prompt: `Upcoming earnings through ${dayLabel(windowEnd)}: ${named.join(", ")}. Which of these matter most, and how big a move are options pricing in?`,
        live: true,
      });
    }
  } else {
    out.push({
      id: "earnings-generic",
      icon: "earnings",
      label: "Earnings this week",
      prompt: "Which notable companies report earnings this week, and how big a move are options pricing in for each?",
      live: false,
    });
  }

  if (portfolio.length && !own) {
    out.push({
      id: "portfolio",
      icon: "portfolio",
      label: "What moved my portfolio",
      prompt: `What moved in my portfolio since the last close? Rank my holdings (${portfolio.slice(0, 40).join(", ")}) by their move and explain the biggest ones.`,
      live: true,
    });
  }

  if (news === null) {
    out.push({
      id: "news-generic",
      icon: "news",
      label: "Today's biggest stories",
      prompt: "What are the most important market news stories today, and which stocks do they affect most?",
      live: false,
    });
  } else {
    const since = nowMs - DAY_MS;
    const recent = news.filter((n) => n.impact !== "mid" && Date.parse(n.datetime) >= since);
    if (recent.length) {
      const counts = new Map<string, number>();
      for (const n of recent) for (const t of new Set(n.tickers)) counts.set(t, (counts.get(t) ?? 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t]) => t);
      out.push({
        id: "news",
        icon: "news",
        label: "High impact news since yesterday",
        prompt: `Go through the high impact news of the last 24 hours${top.length ? ` (most of it on ${top.join(", ")})` : ""}. What happened, and which stocks does it affect most?`,
        live: true,
      });
    }
  }


  // Macro events from today on (a release earlier today still counts: it is today's news).
  if (events) {
    const macro = events.filter((e) => e.type === "macro" && e.date >= today && e.date <= windowEnd);
    if (macro.length) {
      const named = macro.slice(0, 10).map((e) => `${e.title} (${e.date === today ? "today" : dayLabel(e.date)}${e.timeLabel ? `, ${e.timeLabel}` : ""}${!e.allDay && Date.parse(e.end) <= nowMs ? ", already out" : ""})`);
      out.push({
        id: "macro",
        icon: "macro",
        label: "Macro events this week",
        prompt: `Macro events from today through ${dayLabel(windowEnd)}: ${named.join("; ")}. For any already out, how did it compare with expectations? For the rest, what is expected and which sectors are most exposed?`,
        live: true,
      });
    }
  } else {
    out.push({
      id: "macro-generic",
      icon: "macro",
      label: "Macro events this week",
      prompt: "Which macro releases are coming up this week (inflation, jobs, the Fed), and which sectors are most exposed to them?",
      live: false,
    });
  }

  out.push(
    {
      id: "market",
      icon: "market",
      label: "Summarize the market",
      prompt: "Give me a quick read on the US market today: the indexes, the strongest and weakest sectors, and the biggest movers, with the news behind them.",
      live: false,
    },
    {
      id: "strategy",
      icon: "strategy",
      label: "Backtest a strategy",
      prompt: "I want to backtest a trading strategy. Ask me for the rules, then test it and show me the results.",
      live: false,
    },
  );
  return out;
}
