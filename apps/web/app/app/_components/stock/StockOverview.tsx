"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { ArrowDown02Icon, ArrowLeft01Icon, ArrowRight01Icon, ArrowUp02Icon, ArrowUpRight01Icon, FilterHorizontalIcon, Linkedin01Icon, NewTwitterIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { shownByDefault, type NewsListItem, type NewsRelation } from "@/lib/stock/news";
import type { StockDescription } from "@/lib/stock/description-server";
import type { CompanyProfile } from "@/lib/stock/profile";
import { PublisherBadge } from "./PublisherBadge";
import { useWorkspace } from "../context";
import { NewsProcessCard, type ProcessTarget } from "../database/NewsProcessCard";

/**
 * The stock page section under the price chart (TickerTab.tsx StockMain):
 * a tab bar (Overview, Metrics, AI Research Assistant; Notes on the right),
 * and on Overview two columns:
 *
 *   Info   website and X / LinkedIn links and a facts list (sector,
 *          industry, exchange, headquarters, fiscal year end) from
 *          GET /api/stock/[symbol]/profile (Wikidata and SEC EDGAR), and the
 *          opening of the latest 10-K or 20-F business section, verbatim,
 *          from GET /api/stock/[symbol]/description (hidden when there is none)
 *   News   recent stories for the ticker (GET /api/stock/[symbol]/news, the
 *          chart's shaping: corrected times, no clickbait or repeats) with a
 *          filter (All, High impact, Filings) and paging; "Analysis" on a
 *          mid impact or processed story opens its analysis
 *          (NewsProcessCard, member mode: POST /api/news/process/open, which
 *          starts a mid story never processed, once for everyone)
 *
 * Metrics and AI Research Assistant have no body yet.
 */

const TABS = ["Overview", "Metrics", "AI Research Assistant"] as const;
type Tab = (typeof TABS)[number];

type Filter = "all" | "high" | "filings";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "high", label: "High impact" },
  { id: "filings", label: "Filings" },
];
const PAGE = 4;
/** Stories the default News view shows when none is high or mid impact. */
const FALLBACK_COUNT = 3;
/** Bumped when the profile shape changes, so a day-old browser copy without the new fields is not reused. */
const PROFILE_VERSION = 2;

/** The accent the chart uses for the price line: the workspace iris (--f-iris, the banner's progress bar). */
const ACCENT_TEXT = "text-iris";
const ICON_BTN =
  "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors outline-none hover:bg-line/[0.05] focus-visible:ring-2 focus-visible:ring-line/20 disabled:pointer-events-none disabled:opacity-35";

function Hi({ icon, px, className }: { icon: IconSvgElement; px: number; className?: string }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={2} color="currentColor" className={className} style={{ width: px, height: px }} aria-hidden />;
}

/** One cached GET per URL for this page visit; undefined while loading, null on failure. */
const cache = new Map<string, unknown>();
function useJson<T>(url: string): T | null | undefined {
  const [data, setData] = useState<T | null | undefined>(() => cache.get(url) as T | undefined);
  useEffect(() => {
    if (cache.has(url)) {
      setData(cache.get(url) as T);
      return;
    }
    setData(undefined);
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as T) : null;
        if (body) cache.set(url, body);
        if (!controller.signal.aborted) setData(body);
      })
      .catch(() => {
        if (!controller.signal.aborted) setData(null);
      });
    return () => controller.abort();
  }, [url]);
  return data;
}

export function StockOverview({ ticker }: { ticker: string }) {
  const [tab, setTab] = useState<Tab>("Overview");
  return (
    <section aria-label={`${ticker} details`} className="px-7 pb-8">
      <div className="flex items-end justify-between gap-4 border-b border-line/[0.08]">
        <div role="tablist" aria-label="Sections" className="flex min-w-0 items-end gap-6 overflow-x-auto [scrollbar-width:none]">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === tab}
              onClick={() => setTab(t)}
              className={`relative shrink-0 whitespace-nowrap pb-3 text-fs-14 leading-fs-20 outline-none transition-colors focus-visible:text-fore ${t === tab ? "text-fore" : "text-quiet hover:text-fore"}`}
            >
              {t}
              {t === tab ? <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-iris" /> : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          // TODO: the member's notes on this company; nothing yet.
          onClick={() => undefined}
          className="mb-2.5 flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-fs-14 leading-fs-20 text-quiet outline-none transition-colors hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
        >
          <span aria-hidden className="h-2 w-2 rounded-full bg-iris" />
          Notes
        </button>
      </div>
      {tab === "Overview" ? (
        <div role="tabpanel" aria-label="Overview" className="grid grid-cols-1 gap-x-10 gap-y-8 pt-5 xl:grid-cols-2">
          <Info ticker={ticker} />
          <News ticker={ticker} />
        </div>
      ) : (
        <div role="tabpanel" aria-label={tab} className="min-h-[120px]" />
      )}
    </section>
  );
}

function Info({ ticker }: { ticker: string }) {
  const profile = useJson<CompanyProfile>(`/api/stock/${encodeURIComponent(ticker)}/profile?v=${PROFILE_VERSION}`);
  const p = profile ?? null;
  const description = useJson<StockDescription>(`/api/stock/${encodeURIComponent(ticker)}/description`);
  return (
    <div className="min-w-0">
      <div className="flex h-8 items-center justify-between gap-3">
        <h3 className="text-fs-18 font-medium leading-fs-24 text-fore">Info</h3>
        <div className="flex min-w-0 items-center gap-1">
          {p?.x ? (
            <a href={p.x} target="_blank" rel="noopener noreferrer" aria-label={`${ticker} on X`} title="X" className={`${ICON_BTN} ${ACCENT_TEXT}`}>
              <Hi icon={NewTwitterIcon} px={16} />
            </a>
          ) : null}
          {p?.linkedin ? (
            <a href={p.linkedin} target="_blank" rel="noopener noreferrer" aria-label={`${ticker} on LinkedIn`} title="LinkedIn" className={`${ICON_BTN} ${ACCENT_TEXT}`}>
              <Hi icon={Linkedin01Icon} px={16} />
            </a>
          ) : null}
          {p?.website && p.domain ? (
            <a
              href={p.website}
              target="_blank"
              rel="noopener noreferrer"
              className={`ml-3 flex min-w-0 items-center gap-1 rounded text-fs-14 leading-fs-20 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-line/20 ${ACCENT_TEXT}`}
            >
              <span className="truncate">{p.domain}</span>
              <Hi icon={ArrowUpRight01Icon} px={15} className="shrink-0" />
            </a>
          ) : null}
        </div>
      </div>
      {description?.text ? <Description d={description} /> : null}
      <Facts profile={p} loading={profile === undefined} />
    </div>
  );
}

/** Stored facts only (SEC EDGAR): label and value rows, the ones known. The website is the link on the heading row. */
function Facts({ profile, loading }: { profile: CompanyProfile | null; loading: boolean }) {
  const f = profile?.facts;
  const rows: Array<[string, ReactNode]> = [];
  if (f?.sector) rows.push(["Sector", f.sector]);
  if (f?.industry) rows.push(["Industry", f.industry]);
  if (f?.exchange) rows.push(["Exchange", f.exchange]);
  if (f?.headquarters) rows.push(["Headquarters", f.headquarters]);
  if (f?.fiscalYearEnd) rows.push(["Fiscal year end", f.fiscalYearEnd]);
  if (loading) return <div aria-busy className="mt-3 h-[176px]" />;
  if (!rows.length) return <p className="mt-3 text-fs-14 leading-fs-20 text-faint">No company details on file.</p>;
  return (
    <dl className="mt-3">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[128px_minmax(0,1fr)] gap-3 border-b border-line/[0.06] py-2 last:border-b-0">
          <dt className="text-fs-14 leading-fs-20 text-faint">{label}</dt>
          <dd className="min-w-0 break-words text-fs-14 leading-fs-20 text-fore-3">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Feb 2026" from "2026-02-25". */
function monthYear(date: string | null): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(date ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

/**
 * The 10-K's own words clamped to four lines with a fade (the paragraph or
 * More expands it), and a source line linking to the filing.
 */
function Description({ d }: { d: StockDescription }) {
  const text = d.text ?? "";
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 2);
  }, [text]);
  const fade = !open && overflows ? { WebkitMaskImage: "linear-gradient(to bottom, #000 45%, transparent)", maskImage: "linear-gradient(to bottom, #000 45%, transparent)" } : undefined;
  const filed = monthYear(d.filedAt);
  return (
    <div className="mt-3">
      <p
        ref={ref}
        onClick={() => overflows && setOpen((o) => !o)}
        className={`text-fs-14 leading-fs-22 text-quiet ${open ? "" : "line-clamp-4"} ${overflows ? "cursor-pointer" : ""}`}
        style={fade}
      >
        {text}
      </p>
      <div className="mt-1 flex items-baseline gap-3">
        {overflows ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-fs-13 leading-fs-20 text-fore-3 outline-none hover:text-fore focus-visible:underline">
            {open ? "Less" : "More"}
          </button>
        ) : null}
        {d.url && d.form ? (
          <a href={d.url} target="_blank" rel="noopener noreferrer" className="truncate rounded text-fs-12 leading-fs-16 text-faint outline-none hover:text-quiet hover:underline focus-visible:ring-2 focus-visible:ring-line/20">
            From the company&apos;s {d.form}
            {filed ? `, filed ${filed}` : ""}
          </a>
        ) : null}
      </div>
    </div>
  );
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

/**
 * Admins on a local server open a processed story's analysis view
 * (/admin/news?story=news:123, the popup the Today feed links to); everyone
 * else gets null and the publisher's article. On app.getfalcon.co the admin
 * API answers 404, so no analysis link shows there.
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

/** A story the member can open the analysis of: processed already, or mid impact (processed on open). */
const canOpenAnalysis = (n: NewsListItem) => n.processed || n.impact === "mid";

/** "news:123" or "filing:45" to the card's target. */
function targetOf(n: NewsListItem): ProcessTarget | null {
  const m = /^(news|filing):(\d+)$/.exec(n.id);
  return m ? { kind: m[1] as "news" | "filing", id: Number(m[2]), headline: n.headline } : null;
}

const RELATION_LABEL: Record<NewsRelation, string> = { primary: "", competitor: "Competitor", supplier: "Supplier", customer: "Customer" };
const PILL = "inline-flex h-[18px] items-center rounded px-1.5 text-fs-11 font-medium leading-none";

/** Impact, this ticker's relation and, for the story's own company only, what the news says for it (a summary, not a forecast); nothing for what is not known. */
function StoryLabels({ n, ticker }: { n: NewsListItem; ticker: string }) {
  return (
    <>
      {n.impact === "high" ? <span className={`${PILL} bg-fore/[0.08] text-fore-3`}>High</span> : null}
      {n.impact === "mid" ? <span className={`${PILL} bg-line/[0.06] text-quiet`}>Mid</span> : null}
      {n.relation ? <span className={`${PILL} bg-line/[0.06] text-quiet`}>{n.relation === "primary" ? `About ${ticker}` : RELATION_LABEL[n.relation]}</span> : null}
      {n.direction === "positive" ? (
        <span className="inline-flex text-up" title={`The news reads positive for ${ticker}. A summary of the story, not a forecast.`} aria-label={`The news reads positive for ${ticker}`}>
          <Hi icon={ArrowUp02Icon} px={13} />
        </span>
      ) : null}
      {n.direction === "negative" ? (
        <span className="inline-flex text-down" title={`The news reads negative for ${ticker}. A summary of the story, not a forecast.`} aria-label={`The news reads negative for ${ticker}`}>
          <Hi icon={ArrowDown02Icon} px={13} />
        </span>
      ) : null}
    </>
  );
}

/**
 * Recent stories, high then mid impact first (the server's order). On All,
 * low impact and unclassified stories wait behind "Show all news" (with no
 * high or mid story, the three newest show instead); High impact and Filings
 * show their whole list. Four per page.
 */
function News({ ticker }: { ticker: string }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const analysisLink = useAnalysisLink();
  const { openTicker } = useWorkspace();
  const [analysis, setAnalysis] = useState<ProcessTarget | null>(null);
  const data = useJson<{ items: NewsListItem[] }>(`/api/stock/${encodeURIComponent(ticker)}/news?filter=${filter}`);
  const all = data?.items ?? [];
  const gated = filter === "all";
  const ranked = all.filter(shownByDefault);
  // With no high or mid story, the default view shows the three newest anyway.
  const fallback = ranked.length ? ranked : [...all].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, FALLBACK_COUNT);
  const items = gated && !showAll ? fallback : all;
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = items.slice(current * PAGE, current * PAGE + PAGE);
  const hidden = all.length - fallback.length;

  useEffect(() => {
    setPage(0);
    setShowAll(false);
  }, [filter, ticker]);

  return (
    <div className="min-w-0">
      <div className="flex h-8 items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-fs-18 font-medium leading-fs-24 text-fore">News</h3>
          <FilterMenu value={filter} onChange={setFilter} />
        </div>
        <div className="flex items-center gap-0.5 text-quiet">
          <button type="button" aria-label="Newer stories" disabled={current === 0} onClick={() => setPage(current - 1)} className={`${ICON_BTN} hover:text-fore`}>
            <Hi icon={ArrowLeft01Icon} px={16} />
          </button>
          <button type="button" aria-label="Older stories" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className={`${ICON_BTN} hover:text-fore`}>
            <Hi icon={ArrowRight01Icon} px={16} />
          </button>
        </div>
      </div>
      <ul className={`mt-2 transition-opacity ${data === undefined ? "min-h-[176px] opacity-50" : shown.length ? "min-h-[176px]" : ""}`} aria-busy={data === undefined}>
        {shown.map((n) => {
          const href = n.processed && analysisLink ? analysisLink(n.id) : n.url;
          const target = canOpenAnalysis(n) ? targetOf(n) : null;
          return (
            <li key={n.id} className="relative">
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={`-mx-2 flex items-start gap-3 rounded-lg px-2 py-2 outline-none transition-colors hover:bg-line/[0.04] focus-visible:ring-2 focus-visible:ring-line/20 ${target ? "pr-16" : ""}`}
              >
                <PublisherBadge item={n} size={22} className="mt-px" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-fs-14 leading-fs-20 text-fore-3">{n.headline}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-fs-12 leading-fs-16 text-faint">
                    <span>
                      {n.source || "News"}, {ago(n.at)}
                    </span>
                    <StoryLabels n={n} ticker={ticker} />
                  </span>
                </span>
              </a>
              {target ? (
                <button
                  type="button"
                  onClick={() => setAnalysis(target)}
                  className="absolute bottom-2 right-0 rounded text-fs-12 leading-fs-16 text-quiet outline-none hover:text-fore focus-visible:underline"
                >
                  Analysis
                </button>
              ) : null}
            </li>
          );
        })}
        {data !== undefined && !all.length ? <li className="py-2 text-fs-14 leading-fs-20 text-faint">{filter === "filings" ? "No recent filings." : "No recent news."}</li> : null}
      </ul>
      {gated && data !== undefined && (hidden > 0 || showAll) ? (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => {
            setShowAll((v) => !v);
            setPage(0);
          }}
          className="mt-2 rounded text-fs-13 leading-fs-20 text-fore-3 outline-none hover:text-fore focus-visible:underline"
        >
          {showAll ? "Show fewer" : "Show all news"}
        </button>
      ) : null}
      <NewsProcessCard member target={analysis} start={false} onClose={() => setAnalysis(null)} onStatus={() => undefined} openTicker={openTicker} />
    </div>
  );
}

function FilterMenu({ value, onChange }: { value: Filter; onChange: (f: Filter) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const active = value !== "all";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Filter news"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${ICON_BTN} ${active ? ACCENT_TEXT : "text-quiet hover:text-fore"}`}
      >
        <Hi icon={FilterHorizontalIcon} px={16} />
      </button>
      {open ? (
        <div role="menu" className="absolute left-0 top-8 z-30 w-[160px] rounded-lg border border-line/10 bg-raised p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="menuitemradio"
              aria-checked={f.id === value}
              onClick={() => {
                onChange(f.id);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-fs-13 leading-fs-18 text-fore-3 outline-none hover:bg-line/[0.05] focus-visible:bg-line/[0.05]"
            >
              {f.label}
              {f.id === value ? <Hi icon={Tick02Icon} px={15} className="text-fore" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
