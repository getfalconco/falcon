"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowUp, Briefcase, CalendarClock, CalendarDays, ChartLine, Clock, Ellipsis, FlaskConical, History, Landmark, MoonStar, Newspaper, Paperclip, X } from "lucide-react";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser } from "@/lib/account/profile-client";
import { calendarUrl, type CalendarResponse } from "@/lib/calendar/client";
import { dayPart, greetingName } from "@/lib/workspace/greeting";
import { storiesFor, type Brief, type Metric, type Part } from "@/lib/today/brief";
import { portfolioLine } from "@/lib/today/brief-portfolio";
import { addDays, buildSuggestions, nyDate, type CalendarItem, type NewsStory, type SuggestionIcon } from "@/lib/workspace/today-suggestions";
import { useWorkspace } from "../context";
import { ASSISTANT_NAME } from "../lab/FalconMark";
import { askFalconAI, showFalconChats } from "../lab/app-bridge";
import { IMAGE_TYPES, MAX_IMAGES } from "../lab/images";
import { ICON_STROKE } from "../Sidebar";
import { TodayGlobe } from "./TodayGlobe";

/**
 * The top of the Today page: a greeting by the member's local time, a
 * composer that opens a new Falcon AI chat and sends what was typed (with any
 * images), suggestion chips built from the market calendar, the portfolio
 * and high impact news (lib/workspace/today-suggestions.ts), and the Daily
 * summary: the shared brief (/api/today/brief, lib/today/brief.ts) with the
 * reader's own portfolio line built here (lib/today/brief-portfolio.ts).
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const ICON_BTN = `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fore-4 transition-colors hover:bg-line/[0.06] hover:text-fore disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
const CHIP = `inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-line/[0.05] px-3 text-fs-13 font-medium text-fore-3 transition-colors hover:bg-line/[0.09] hover:text-fore ${FOCUS}`;
const MAX_INPUT = 200;
/** The composer: pure white (the elevated surface in dark) with a hairline border and a soft neutral shadow, so it
 * lifts off the off-white Today page. */
const COMPOSER_SURFACE =
  "border border-line/[0.08] bg-surface shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:bg-raised dark:shadow-[0_2px_8px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.3)]";
/** Chips shown before "More". */
const VISIBLE = 2;
/**
 * The greeting's waving hand: Apple's emoji artwork on every system (the
 * member's choice), public/emoji/1f44b.png = img/apple/64/1f44b.png from
 * emoji-datasource-apple@16.0.0
 * (https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/1f44b.png),
 * the 64px source drawn at the heading's size.
 */
const WAVE_SRC = "/emoji/1f44b.png";

const CHIP_ICON: Record<SuggestionIcon, typeof History> = {
  earnings: CalendarDays,
  portfolio: Briefcase,
  reporting: CalendarClock,
  news: Newspaper,
  macro: Landmark,
  market: ChartLine,
  strategy: FlaskConical,
};

export function TodayHome({ signedIn }: { signedIn: boolean }) {
  const data = useTodayData();
  return (
    // Proportions of the Today reference: the block 11.5% of the page's width in from the left, 10.5% of the window
    // down (64 to 128px, so the cards under the summary fit at 1440x900), text up to 760px with a narrower composer; above any decoration on the page. The page is a
    // warm off-white (a lifted dark surface in dark) so the white composer stands out. On each mount the blocks come in
    // one after another and the globe fades in (.today-in / .today-page in globals.css).
    <div className="today-page min-h-0 flex-1 overflow-y-auto bg-[#FAFAF9] pb-10 pr-8 pt-[clamp(64px,10.5vh,128px)] dark:bg-surface-3">
      <TodayGlobe />
      <div className="relative z-10 ml-[11.5%] max-w-[760px]">
        <div className="today-in">
          <Greeting signedIn={signedIn} />
          <p className="mt-1.5 text-fs-15 leading-fs-22 text-quiet">Your markets, summarized and ready to explore.</p>
        </div>
        <div className="today-in" style={{ "--today-delay": "70ms" } as CSSProperties}>
          <Composer />
        </div>
        <div className="today-in" style={{ "--today-delay": "140ms" } as CSSProperties}>
          <Suggestions data={data} />
        </div>
        <div className="today-in" style={{ "--today-delay": "210ms" } as CSSProperties}>
          <Summary data={data} />
        </div>
        <div className="today-in" style={{ "--today-delay": "280ms" } as CSSProperties}>
          <TodayCards />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ greeting */

/** The hour in the viewer's time zone (New York when the browser gives none), re-read each minute. */
function useGreetingHour(): number {
  const read = () => {
    let zone = "America/New_York";
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone;
    } catch {
      // keep New York
    }
    const h = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date());
    return Number(h) % 24;
  };
  const [hour, setHour] = useState(read);
  useEffect(() => {
    const t = setInterval(() => setHour(read()), 60_000);
    return () => clearInterval(t);
  }, []);
  return hour;
}

function Greeting({ signedIn }: { signedIn: boolean }) {
  const hour = useGreetingHour();
  const user = useAuthUser(signedIn);
  const profile = user ? readProfile(user.user_metadata) : null;
  const name = profile ? greetingName(profile.preferredName, profile.fullName) : null;
  // Wait for the account before greeting by name, so the line does not change under the reader.
  const loading = signedIn && user === undefined;
  return (
    <h2 className={`text-fs-24 font-semibold leading-fs-32 tracking-[-0.01em] text-fore transition-opacity duration-150 ${loading ? "opacity-0" : "opacity-100"}`}>
      Good {dayPart(hour).toLowerCase()}
      {name ? `, ${name}` : ""}
      {/* eslint-disable-next-line @next/next/no-img-element -- a 7 KB static emoji; next/image adds nothing here */}
      <img
        src={WAVE_SRC}
        width={64}
        height={64}
        alt=""
        aria-hidden
        draggable={false}
        className="ml-[0.2em] inline-block h-[1.1em] w-[1.1em] select-none align-[-0.2em]"
      />
    </h2>
  );
}

/* ------------------------------------------------------------ composer */

type Attached = { id: string; file: File; preview: string };

/**
 * Unsent drafts by workspace scope, kept while the app is open: the Today
 * pane remounts when the screen splits or goes back to one pane. Their image
 * previews stay alive with them and go on remove or send.
 */
const drafts = new Map<string, { text: string; files: Attached[] }>();

function Composer() {
  const { userId } = useWorkspace();
  const [text, setText] = useState(() => drafts.get(userId)?.text ?? "");
  const [files, setFiles] = useState<Attached[]>(() => drafts.get(userId)?.files ?? []);
  useEffect(() => {
    if (text || files.length) drafts.set(userId, { text, files });
    else drafts.delete(userId);
  }, [files, text, userId]);
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const noticeId = useId();
  const canSend = !!text.trim() || files.length > 0;

  // Grow with the text, then scroll inside; past one line the pill becomes a rounded box.
  const [multiline, setMultiline] = useState(false);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT)}px`;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    setMultiline(el.scrollHeight > line * 1.5 + 8);
  }, [text]);
  const filesRef = useRef(files);
  filesRef.current = files;

  const addFiles = (list: File[]) => {
    const images = list.filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      if (list.length) setNotice("Only images can be attached for now.");
      return;
    }
    const ok = images.filter((f) => IMAGE_TYPES.includes(f.type));
    const room = MAX_IMAGES - filesRef.current.length;
    const take = ok.slice(0, Math.max(0, room));
    setNotice(ok.length > room ? `Up to ${MAX_IMAGES} images per message.` : ok.length < images.length ? "Only PNG, JPEG, WebP or GIF images can be attached." : "");
    setFiles((f) => [...f, ...take.map((file) => ({ id: `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}`, file, preview: URL.createObjectURL(file) }))]);
    inputRef.current?.focus();
  };

  const remove = (id: string) => {
    setFiles((list) => {
      const f = list.find((x) => x.id === id);
      if (f) URL.revokeObjectURL(f.preview);
      return list.filter((x) => x.id !== id);
    });
    setNotice("");
    inputRef.current?.focus();
  };

  const submit = () => {
    if (!canSend) return;
    askFalconAI(text.trim(), { send: true, files: files.map((f) => f.file) });
    files.forEach((f) => URL.revokeObjectURL(f.preview));
    setFiles([]);
    setText("");
    setNotice("");
  };

  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="mt-6 max-w-[740px]"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div
        className={`${COMPOSER_SURFACE} ${multiline || files.length ? "rounded-[24px]" : "rounded-full"} transition-colors hover:border-line/[0.14] focus-within:border-line/[0.16]`}
        onClick={(e) => {
          if (e.target === e.currentTarget) inputRef.current?.focus();
        }}
      >
        {files.length ? (
          <ul className="flex flex-wrap gap-2 px-4 pt-3.5" aria-label="Attached images">
            {files.map((f, i) => (
              <li key={f.id} className="relative h-14 w-14 shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                <img src={f.preview} alt={`Attached image ${i + 1}`} className="h-14 w-14 rounded-lg border border-line/[0.1] object-cover" />
                <button
                  type="button"
                  aria-label={`Remove image ${i + 1}`}
                  title="Remove"
                  onClick={() => remove(f.id)}
                  className={`absolute -right-1.5 -top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line/[0.12] bg-surface text-fore-3 shadow-sm transition-colors hover:text-fore ${FOCUS}`}
                >
                  <X width={12} height={12} strokeWidth={ICON_STROKE} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-end gap-0.5 py-[5px] pl-5 pr-[5px]">
          <textarea
            ref={inputRef}
            value={text}
            rows={1}
            maxLength={2000}
            aria-label={`Ask ${ASSISTANT_NAME}`}
            aria-describedby={notice ? noticeId : undefined}
            aria-keyshortcuts="Enter Shift+Enter"
            placeholder={`Ask ${ASSISTANT_NAME} anything...`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            onPaste={(e) => {
              const list = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
              if (!list.length) return;
              e.preventDefault();
              addFiles(list);
            }}
            className="mr-1 block min-h-[36px] flex-1 resize-none self-center bg-transparent py-1.5 text-fs-15 leading-fs-24 text-fore outline-none placeholder:text-faint-2"
          />
          <button type="button" aria-label={`${ASSISTANT_NAME} chats`} title="Chat history" onClick={showFalconChats} className={ICON_BTN}>
            <History width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <button type="button" aria-label="Attach images" title="Attach images" disabled={files.length >= MAX_IMAGES} onClick={() => fileRef.current?.click()} className={ICON_BTN}>
            <Paperclip width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="submit"
            aria-label={`Send to ${ASSISTANT_NAME}`}
            title="Send (Enter)"
            disabled={!canSend}
            className={`ml-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default ${
              canSend ? "bg-fore text-surface hover:opacity-85" : "bg-line/[0.08] text-faint"
            } ${FOCUS}`}
          >
            <ArrowUp width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        </div>
      </div>
      {notice ? (
        <p id={noticeId} role="status" className="mt-2 px-1 text-fs-12.5 text-quiet">
          {notice}
        </p>
      ) : null}
    </form>
  );
}

/* ------------------------------------------------------------- the data */

const WINDOW_DAYS = 6;
const TIMEOUT_MS = 8000;
/** High and mid impact stories asked for at once (about a day of them; counts past it read "at least"). */
const NEWS_LIMIT = 500;

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as T;
}

type NewsResponse = { items: { datetime: string; related: string[]; classification: { impact?: string; affected?: { ticker: string }[] } | null }[] };

/** What the chips and the summary are built from; null for a source that did not answer. */
type TodayData = {
  today: string;
  windowEnd: string;
  nowMs: number;
  events: CalendarItem[] | null;
  news: NewsStory[] | null;
  newsTruncated: boolean;
  portfolio: string[];
};

/** The calendar (earnings and macro, today and the next six days) and high and mid impact news, fetched once for the chips and the summary. */
function useTodayData(): TodayData | null {
  const { portfolio, portfolioLoaded } = useWorkspace();
  const tickers = useMemo(() => portfolio.map((p) => p.ticker), [portfolio]);
  const key = tickers.join(",");
  const [out, setOut] = useState<TodayData | null>(null);

  useEffect(() => {
    if (!portfolioLoaded) return;
    let live = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const nowMs = Date.now();
    const today = nyDate(nowMs);
    const windowEnd = addDays(today, WINDOW_DAYS);
    const list = key ? key.split(",") : [];
    Promise.allSettled([
      getJson<CalendarResponse>(calendarUrl({ from: today, to: windowEnd, types: ["earnings", "macro"], tickers: list }), ctl.signal),
      getJson<NewsResponse>(`/api/news?impact=high,mid&kind=news&limit=${NEWS_LIMIT}`, ctl.signal),
    ]).then(([cal, news]) => {
      clearTimeout(timer);
      if (!live) return;
      const items = news.status === "fulfilled" && Array.isArray(news.value.items) ? news.value.items : null;
      const stories: NewsStory[] | null = items
        ? items.map((n) => ({
            datetime: n.datetime,
            impact: n.classification?.impact === "mid" ? "mid" : "high",
            tickers: n.classification?.affected?.length ? n.classification.affected.map((a) => a.ticker) : n.related ?? [],
          }))
        : null;
      const oldest = items?.[items.length - 1];
      setOut({
        today,
        windowEnd,
        nowMs,
        events: cal.status === "fulfilled" && Array.isArray(cal.value.events) ? cal.value.events : null,
        news: stories,
        newsTruncated: !!items && items.length >= NEWS_LIMIT && !!oldest && Date.parse(oldest.datetime) >= nowMs - 86_400_000,
        portfolio: list,
      });
    });
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [key, portfolioLoaded]);

  return out;
}

/* ---------------------------------------------------------- suggestions */

function Suggestions({ data }: { data: TodayData | null }) {
  const items = useMemo(() => (data ? buildSuggestions(data) : null), [data]);
  const [more, setMore] = useState(false);
  const listId = useId();
  if (!items) {
    // Holds the row's height while the data loads, so nothing jumps.
    return <div className="mt-[18px] h-8" aria-hidden />;
  }
  const shown = more ? items : items.slice(0, VISIBLE);
  const hasMore = items.length > VISIBLE;
  return (
    <div className="mt-[18px] flex flex-wrap gap-2" role="group" aria-label="Suggested questions" id={listId}>
      {shown.map((s) => {
        const I = CHIP_ICON[s.icon];
        return (
          <button key={s.id} type="button" className={CHIP} title={s.prompt} onClick={() => askFalconAI(s.prompt, { send: true })}>
            <I width={14} height={14} strokeWidth={ICON_STROKE} className="shrink-0 text-fore-4" aria-hidden />
            <span className="truncate">{s.label}</span>
          </button>
        );
      })}
      {hasMore ? (
        <button type="button" className={CHIP} aria-expanded={more} aria-controls={listId} onClick={() => setMore((m) => !m)}>
          <Ellipsis width={14} height={14} strokeWidth={ICON_STROKE} className="shrink-0 text-fore-4" aria-hidden />
          {more ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------- daily summary */

/** The shared brief, fetched once per visit (the CDN keeps it a minute; the job rewrites it only on a change). */
function useBrief(): Brief | null | "error" {
  const [brief, setBrief] = useState<Brief | null | "error">(null);
  useEffect(() => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60_000);
    // A local server can replay a past instant (?briefAt=ISO on the page; the route ignores it in production).
    const at = process.env.NODE_ENV === "development" ? new URLSearchParams(window.location.search).get("briefAt") : null;
    getJson<{ brief?: Brief }>(at ? `/api/today/brief?at=${encodeURIComponent(at)}` : "/api/today/brief", ctl.signal)
      .then((r) => setBrief(r.brief ?? "error"))
      .catch(() => {
        setBrief("error");
      })
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, []);
  return brief;
}

/**
 * The admin's analysis page for a story, or null when this viewer may not
 * open it. Members never get a link (there is no member analysis view yet, and
 * it would send them to the admin sign-in). The admin is reachable from the
 * member app only on a local server (localhost:3000/admin); on
 * app.getfalcon.co its API answers 404, so no link shows there either.
 */
function useAnalysisLink(): ((storyId: string) => string) | null {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    const { hostname } = window.location;
    if (hostname !== "localhost" && hostname !== "127.0.0.1") return;
    const ctl = new AbortController();
    fetch("/api/admin/session", { cache: "no-store", signal: ctl.signal })
      .then((r) => setAdmin(r.ok))
      .catch(() => {});
    return () => ctl.abort();
  }, []);
  return admin ? (storyId) => `/admin/news?story=${encodeURIComponent(storyId)}` : null;
}

function renderParts(parts: readonly Part[]) {
  return parts.map((p, i) =>
    p.bold ? (
      <span key={i} className="font-medium text-fore">
        {p.text}
      </span>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

const BRIEF_TEXT = "text-fs-14 leading-fs-22 text-fore-4";
const BRIEF_SUB = "text-fs-13 font-semibold uppercase tracking-[0.04em] text-fore-4";

/**
 * The Daily summary under the chips: the market line, the top stories (the
 * reader's holdings and watchlist first), the next session's calendar, and a
 * line on the reader's own portfolio (code only, built here from their list).
 * A skeleton of the same size holds the place while the brief loads and
 * crossfades to the text; nothing when the brief cannot be read.
 */
function Summary({ data }: { data: TodayData | null }) {
  const brief = useBrief();
  const analysisLink = useAnalysisLink();
  const ready = !!brief && brief !== "error";
  // The skeleton stays mounted for the crossfade, then goes.
  const [skeleton, setSkeleton] = useState(true);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!brief) return;
    const raf = requestAnimationFrame(() => setShown(true));
    const timer = setTimeout(() => setSkeleton(false), SUMMARY_FADE_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [brief]);
  const { holdings } = useWorkspace();
  const headingId = useId();
  const mine = useMemo(() => new Set(data?.portfolio ?? []), [data]);
  const stories = useMemo(() => (brief && brief !== "error" ? storiesFor(brief.stories, mine) : []), [brief, mine]);
  const portfolio = useMemo(() => {
    if (!data || !brief || brief === "error" || !data.portfolio.length) return null;
    return portfolioLine({
      today: data.today,
      tickers: data.portfolio,
      positions: (holdings.data?.positions ?? []).map((p) => ({ ticker: p.ticker, kind: p.kind, value: p.value, currency: p.currency })),
      events: (data.events ?? []).map((e) => ({ type: e.type, ticker: e.ticker ?? null, date: e.date, details: (e.details ?? {}) as Record<string, unknown> })),
      tickerStories: brief.tickerStories,
    });
  }, [data, brief, holdings.data]);
  if (brief === "error" && !skeleton) return null;
  return (
    <div className="mt-6 grid [&>*]:[grid-area:1/1]">
      {skeleton ? <SummarySkeleton hidden={shown} /> : null}
      {ready ? <SummaryBody brief={brief} stories={stories} portfolio={portfolio} headingId={headingId} shown={shown} analysisLink={analysisLink} /> : null}
    </div>
  );
}

const SUMMARY_FADE_MS = 300;
const FADE = "transition-opacity duration-300 ease-out motion-reduce:transition-none [html[data-f-motion=reduced]_&]:transition-none";
/**
 * The skeleton's lines, laid out like a typical summary so the section keeps
 * its height when the text comes in: the market line (two lines), three
 * stories of two lines each, the calendar heading, one calendar line and the
 * row of key numbers.
 */
const SKELETON_MARKET = ["100%", "58%"];
const SKELETON_STORIES = [
  ["100%", "72%"],
  ["100%", "64%"],
  ["100%", "80%"],
];
const SKELETON_METRICS = [56, 64, 52, 60, 56];

/** The summary's place while it loads: its heading and lines at the real sizes, pulsing softly (still under reduced motion). */
function SummarySkeleton({ hidden }: { hidden: boolean }) {
  const pulse = "animate-pulse motion-reduce:animate-none [html[data-f-motion=reduced]_&]:animate-none";
  const line = (w: string, k: number | string) => (
    <div key={k} className="flex h-[22px] items-center">
      <div className={`h-3 rounded bg-line/[0.06] ${pulse}`} style={{ width: w }} />
    </div>
  );
  return (
    <div aria-hidden className={`pointer-events-none ${FADE} ${hidden ? "opacity-0" : "opacity-100"}`}>
      <div className="flex h-[22px] items-center gap-3">
        <div className={`h-4 w-32 rounded bg-line/[0.08] ${pulse}`} />
        <div className={`h-3 w-40 rounded bg-line/[0.05] ${pulse}`} />
      </div>
      <div className="mt-2">{SKELETON_MARKET.map(line)}</div>
      <div className="mt-2 space-y-1">
        {SKELETON_STORIES.map((ws, i) => (
          <div key={i}>{ws.map(line)}</div>
        ))}
      </div>
      <div className="mt-3 flex h-5 items-center">
        <div className={`h-3 w-28 rounded bg-line/[0.05] ${pulse}`} />
      </div>
      <div className="mt-1.5">{line("76%", "next")}</div>
      <div className="mt-4 flex overflow-hidden">
        {SKELETON_METRICS.map((w, i) => (
          <div key={i} className={`flex flex-col pr-3.5 ${i ? "border-l border-line/[0.1] pl-3.5" : ""}`}>
            <div className="flex h-6 items-center">
              <div className={`h-[18px] rounded bg-line/[0.07] ${pulse}`} style={{ width: w }} />
            </div>
            <div className="mt-0.5 flex h-[17px] items-center">
              <div className={`h-2.5 rounded bg-line/[0.05] ${pulse}`} style={{ width: w + 56 }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 h-px bg-line/[0.08]" />
      <div className="mt-2.5 flex h-[17px] items-center">
        <div className={`h-2.5 w-36 rounded bg-line/[0.05] ${pulse}`} />
      </div>
    </div>
  );
}

function SummaryBody({
  brief,
  stories,
  portfolio,
  headingId,
  shown,
  analysisLink,
}: {
  brief: Brief;
  stories: ReturnType<typeof storiesFor>;
  portfolio: Part[] | null;
  headingId: string;
  shown: boolean;
  analysisLink: ((storyId: string) => string) | null;
}) {
  return (
    <section aria-labelledby={headingId} className={`${FADE} ${shown ? "opacity-100" : "opacity-0"}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-fs-15 font-semibold leading-fs-22 text-fore">
          Daily summary
        </h3>
        <span className="text-fs-13 text-quiet">{brief.editionLabel}</span>
      </div>
      {brief.market ? <p className={`mt-2 ${BRIEF_TEXT}`}>{renderParts(brief.market)}</p> : null}
      {brief.quiet || !stories.length ? (
        <p className={`mt-2 ${BRIEF_TEXT}`}>{brief.quietText}</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {stories.map((s) => (
            <li key={s.storyId} className={BRIEF_TEXT}>
              {renderParts(s.parts)}{" "}
              {analysisLink ? (
                <a href={analysisLink(s.storyId)} target="_blank" rel="noopener noreferrer" className={`whitespace-nowrap text-fs-13 font-medium text-fore-3 underline decoration-line/30 underline-offset-2 hover:text-fore ${FOCUS}`}>
                  Analysis
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <h4 className={`mt-3 ${BRIEF_SUB}`}>{brief.nextHeading}</h4>
      <div className="mt-1.5 space-y-1">
        {brief.next.map((line, i) => (
          <p key={i} className={BRIEF_TEXT}>
            {renderParts(line)}
          </p>
        ))}
      </div>
      {portfolio ? (
        <>
          <h4 className={`mt-3 ${BRIEF_SUB}`}>Your portfolio</h4>
          <p className={`mt-1.5 ${BRIEF_TEXT}`}>{renderParts(portfolio)}</p>
        </>
      ) : null}
      {brief.metrics?.length ? <MetricsRow metrics={brief.metrics} analysisLink={analysisLink} /> : null}
      <div className="mt-3 h-px bg-line/[0.08]" />
      <p className="mt-2.5 flex items-center gap-1.5 text-fs-12 leading-fs-17 text-quiet">
        <Clock width={13} height={13} strokeWidth={ICON_STROKE} className="shrink-0" aria-hidden />
        <time dateTime={brief.generatedAt}>{brief.updatedLabel}</time>
      </p>
    </section>
  );
}

/** Every item has its rule on the left; the list is pulled left by its padding and clipped, so the item that starts a
 * line (the first, or the first after a wrap) shows none and lines up with the text above. */
const METRIC_ITEM = "flex min-w-0 flex-col border-l border-line/[0.1] px-3.5";
const METRIC_VALUE = "text-fs-18 font-semibold leading-fs-24 tabular-nums";
const METRIC_LABEL = "mt-0.5 whitespace-nowrap text-fs-12 leading-fs-17 text-quiet";
const METRIC_TONE: Record<Metric["tone"], string> = { up: "text-up", down: "text-down", level: "text-fore" };

/**
 * The summary's key numbers in one row (lib/today/brief.ts buildMetrics): a
 * value over a one-line label, thin rules between, wrapping on narrow widths.
 * A story's number opens its analysis for an admin and the stock page for a
 * member; an earnings number opens the stock page; a macro one the calendar.
 */
function MetricsRow({ metrics, analysisLink }: { metrics: Metric[]; analysisLink: ((storyId: string) => string) | null }) {
  const { openTicker, openTab } = useWorkspace();
  const hover = `flex flex-col rounded-sm text-left transition-opacity hover:opacity-80 ${FOCUS}`;
  return (
    <div className="mt-4 overflow-hidden">
      <ul className="-ml-3.5 flex flex-wrap gap-y-3" aria-label="Key numbers">
        {metrics.map((m) => {
          const body = (
            <>
              <span className={`${METRIC_VALUE} ${METRIC_TONE[m.tone]}`}>{m.value}</span>
              <span className={METRIC_LABEL}>{m.label}</span>
            </>
          );
          const link = m.link;
          return (
            <li key={m.id} className={METRIC_ITEM}>
              {link?.kind === "story" && analysisLink ? (
                <a href={analysisLink(link.storyId)} target="_blank" rel="noopener noreferrer" className={hover} title="Open the analysis">
                  {body}
                </a>
              ) : link?.kind === "story" || link?.kind === "ticker" ? (
                <button type="button" className={hover} onClick={() => openTicker(link.ticker)} title={`Open ${link.ticker}`}>
                  {body}
                </button>
              ) : link?.kind === "calendar" ? (
                <button type="button" className={hover} onClick={() => openTab("calendar")} title="Open the calendar">
                  {body}
                </button>
              ) : (
                <div className="flex flex-col">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- cards */

/** The cards' surface: the composer's (white, raised in dark, hairline border, soft shadow) at a card radius. */
const CARD = `${COMPOSER_SURFACE} min-h-[112px] rounded-[10px] p-3.5`;

/**
 * Three cards under the summary. The first names a coming feature (an
 * overnight summary); the other two hold places for later ones. None does
 * anything yet, so none looks clickable.
 */
function TodayCards() {
  return (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className={CARD}>
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]">
          <MoonStar width={15} height={15} strokeWidth={2} aria-hidden />
        </div>
        <h4 className="mt-2 text-fs-14 font-semibold leading-fs-20 text-fore">Overnight summary</h4>
        <p className="mt-0.5 text-fs-13 leading-fs-18 text-quiet">Daily snapshot of the markets while you were away.</p>
      </div>
      <div className={CARD} aria-hidden />
      <div className={CARD} aria-hidden />
    </div>
  );
}
