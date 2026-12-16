"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { SESSION_ENDED, authHeaders } from "@/lib/workspace/api-auth";
import type { ClaimRepeat } from "@/lib/news/process/repeats";
import type { AffectedCompany, Claim, Fact, LinkHistory, MarketMove, ProcessResult, ProcessView, ScoredLinkStats } from "@/lib/news/process/types";
import { MARKET_CLOSED_TEXT, briefLines, marketClosedSinceNews } from "@/lib/news/process/summary";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/table-20-utils/badge";
import { Button } from "@/components/ui/table-20-utils/button";
import { BlurOverlay } from "../shell/BlurOverlay";
import { MONO } from "../parts";

/**
 * The News table's processed-story card (the admin's Database > News): starts the
 * processing of a story (POST /api/news/process) or opens the stored result
 * (opening a mid impact story never processed starts it on demand: GET with
 * open=1), polls every 3 seconds while it runs, and shows the analysis
 * (lib/news/process/types.ts ProcessResult): three lines on top (what is
 * new, the surprise, who is affected and whether it is priced in), then
 * sources read, facts and surprise, affected companies with their measured
 * link history, the market so far, claims and hypotheses (with their
 * outcome once scored) and what to watch; the measurement methods sit
 * behind one "How we measure" toggle at the end. A follow-up of an older
 * event shows the link to the original instead, with "View processed
 * information" for it when it has a result and "Process the original"
 * otherwise. Tickers open the ticker page in the member app (openTicker).
 *
 * `member`: the stock page's News list for a signed-in member. Every call
 * goes to POST /api/news/process/open with the member's token (opening
 * starts a mid impact story never processed; polls only read), and with no
 * token (the preview) nothing is sent. Members see no cost and no retry.
 */

const POLL_MS = 3_000;

export type ProcessTarget = { kind: "news" | "filing"; id: number; headline: string };

/** The member's card: no token (the preview) sends nothing. */
export const MEMBER_SIGN_IN_TEXT = "Sign in to open the analysis.";

const MemberMode = createContext(false);

/** POST /api/news/process/open: `peek` only reads (polls, the follow-up's original). */
async function memberCall(target: ProcessTarget, peek: boolean): Promise<ProcessView> {
  const auth = await authHeaders();
  if (!auth.Authorization) throw new Error(MEMBER_SIGN_IN_TEXT);
  const res = await fetch("/api/news/process/open", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ kind: target.kind, id: target.id, ...(peek ? { peek: true } : {}) }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as (ProcessView & { error?: string }) | null;
  if (res.status === 401) throw new Error(SESSION_ENDED);
  if (!res.ok || !body || body.error) throw new Error(body?.error ?? `Request failed (HTTP ${res.status})`);
  return body;
}

/** The admin's GET/POST, or the member's open (a GET without `open` is a poll: it only reads). */
function callAs(member: boolean, method: "GET" | "POST", target: ProcessTarget, open = false): Promise<ProcessView> {
  return member ? memberCall(target, method === "GET" && !open) : call(method, target, open);
}

async function call(method: "GET" | "POST", target: ProcessTarget, open = false): Promise<ProcessView> {
  // The admin session cookie goes along (same origin); the route is admin only.
  const headers = { "Content-Type": "application/json" };
  const res =
    method === "POST"
      ? await fetch("/api/news/process", { method, headers, body: JSON.stringify({ kind: target.kind, id: target.id }), cache: "no-store" })
      : await fetch(`/api/news/process?kind=${target.kind}&id=${target.id}${open ? "&open=1" : ""}`, { headers, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as (ProcessView & { error?: string }) | null;
  if (res.status === 401) throw new Error(SESSION_ENDED);
  if (!res.ok || !body || body.error) throw new Error(body?.error ?? `Request failed (HTTP ${res.status})`);
  return body;
}

const pct = (x: number | null | undefined, digits = 1) => {
  if (typeof x !== "number" || !Number.isFinite(x)) return "n/a";
  const v = x * 100;
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(digits)}%`;
};
const tone = (x: number | null | undefined) => (typeof x !== "number" ? "text-muted-foreground" : x > 0 ? "text-up" : x < 0 ? "text-down" : "text-muted-foreground");
const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
const et = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? `${ET.format(Date.parse(iso))} ET` : "");

export function historyText(h: LinkHistory | null): string {
  if (!h || h.status !== "measured" || h.hitRate === null) return "unmeasured";
  return `${h.n} events, ${Math.round(h.hitRate * 100)}%`;
}

/** A graph link's scored record (Falcon's own past claims on it), or null when it has none. */
export function scoredText(s: ScoredLinkStats | null | undefined): string | null {
  if (!s || !s.n) return null;
  if (s.status !== "measured" || s.hitRate === null) return `scored ${s.n} of 10`;
  return `scored ${s.n}, ${Math.round(s.hitRate * 100)}% (low ${Math.round((s.wilsonLower ?? 0) * 100)}%)`;
}

export function NewsProcessCard({
  target: outerTarget,
  start: outerStart,
  onClose,
  onStatus,
  openTicker,
  member = false,
}: {
  target: ProcessTarget | null;
  /** POST first (the "Process" item); otherwise only read. */
  start: boolean;
  onClose: () => void;
  onStatus: (key: string, view: ProcessView) => void;
  openTicker: (ticker: string) => void;
  /** A member opening the story from the stock page (POST /api/news/process/open). */
  member?: boolean;
}) {
  // The card can switch to a follow-up's original event (view it or process it).
  const [inner, setInner] = useState<{ target: ProcessTarget; start: boolean } | null>(null);
  useEffect(() => setInner(null), [outerTarget]);
  const target = inner?.target ?? outerTarget;
  const start = inner?.start ?? outerStart;
  const [view, setView] = useState<ProcessView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const key = target ? `${target.kind}:${target.id}` : "";
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  const run = useCallback(
    async (method: "GET" | "POST", open = false) => {
      if (!target) return;
      try {
        const v = await callAs(member, method, target, open);
        setView(v);
        setError(null);
        onStatusRef.current(`${target.kind}:${target.id}`, v);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not reach Falcon");
      }
    },
    [member, target],
  );

  useEffect(() => {
    setView(null);
    setError(null);
    setStartedAt(Date.now());
    // Opening a mid impact story that was never processed starts it (on demand; GET with open=1).
    if (target) void run(start ? "POST" : "GET", !start);
  }, [key, run, start, target]);

  const active = view?.status === "pending" || view?.status === "running";
  useEffect(() => {
    if (!active) return;
    const poll = setInterval(() => void run("GET"), POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [active, run]);

  const elapsed = Math.max(0, Math.round((now - (view?.createdAt ? Math.min(Date.parse(view.createdAt), startedAt) : startedAt)) / 1000));

  return (
    <MemberMode.Provider value={member}>
    <BlurOverlay open={target !== null} onClose={onClose} label="Processed news">
      <div className="w-[min(920px,calc(100vw-32px))] rounded-xl border border-line/10 bg-background text-sm shadow-xl">
        <div className="flex items-start gap-3 border-b border-line/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Processed news</div>
            <div className="mt-0.5 font-semibold text-foreground">{view?.result?.story.headline ?? target?.headline}</div>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close" data-autofocus>
            <X aria-hidden />
          </Button>
        </div>
        <div className="max-h-[78vh] overflow-y-auto px-5 py-4">
          {error ? <p className="text-down">{error}</p> : null}
          {!view && !error ? <p className="text-muted-foreground">Loading...</p> : null}
          {view && active ? (
            <p className="text-muted-foreground">
              Processing... {elapsed}s. Reading the sources, checking the numbers and measuring the links usually takes 40 to 90 seconds. You can close this card; the run continues and the result is kept.
            </p>
          ) : null}
          {view?.status === "none" ? <p className="text-muted-foreground">{member ? "This story has no analysis yet." : "This story has not been processed yet."}</p> : null}
          {view?.status === "failed" && member ? <p className="text-muted-foreground">The analysis of this story could not be made.</p> : null}
          {view?.status === "failed" && !member ? (
            <div className="space-y-2">
              <p className="text-down">Processing failed: {view.error ?? "unknown error"}</p>
              <Button variant="outline" size="sm" onClick={() => void run("POST")}>
                Try again
              </Button>
            </div>
          ) : null}
          {view?.status === "done" && view.result ? (
            <Result
              r={view.result}
              openTicker={(t) => {
                onClose();
                openTicker(t);
              }}
              openStory={(t, startIt) => setInner({ target: t, start: startIt })}
            />
          ) : null}
        </div>
      </div>
    </BlurOverlay>
    </MemberMode.Provider>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2 font-semibold text-foreground">
        {n}. {title}
      </h3>
      {children}
    </section>
  );
}

/** The measurement methods, once, behind one toggle. */
function HowWeMeasure({ r }: { r: ProcessResult }) {
  const items: [string, string | undefined][] = [
    ["When the event happened", r.method.origin],
    ["Facts", r.method.facts],
    ["Related companies and their history", r.method.links],
    ["Market so far", r.method.market],
    ["Claims and hypotheses", r.method.claims],
    ["What to watch", r.method.watch ?? r.watch.note],
  ];
  return (
    <details className="mb-4 rounded-lg border border-line/10 p-3 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none font-medium text-foreground">How we measure</summary>
      <dl className="mt-2 space-y-2">
        {items
          .filter((x): x is [string, string] => !!x[1])
          .map(([k, v]) => (
            <div key={k}>
              <dt className="font-medium">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
    </details>
  );
}

function tickerLabel(a: Pick<AffectedCompany, "ticker" | "formerName">): string | undefined {
  return a.formerName ? `formerly ${a.formerName}` : undefined;
}

function Ticker({ t, openTicker }: { t: string; openTicker: (t: string) => void }) {
  return (
    <button type="button" onClick={() => openTicker(t)} className="rounded outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring" style={{ fontFamily: MONO }} title={`Open ${t}`}>
      {t}
    </button>
  );
}

const th = "px-2 py-1.5 text-left text-xs font-medium text-muted-foreground";
const td = "px-2 py-1.5 align-top";

const FACT_BADGE: Record<Fact["status"], { text: string; cls: string }> = {
  verified: { text: "Verified", cls: "border-transparent bg-up/15 text-up" },
  quote_not_found: { text: "Number found, quote not exact", cls: "border-transparent bg-warn/15 text-warn" },
  number_not_found: { text: "Not found in source", cls: "border-transparent bg-down/15 text-down" },
  unchecked: { text: "Not checked", cls: "text-muted-foreground" },
};
/** A text fact (an approval, a counterparty) is checked by its quote only. */
const factBadge = (f: Fact) => (f.kind === "text" && f.status === "quote_not_found" ? { text: "Quote not found in source", cls: FACT_BADGE.number_not_found.cls } : FACT_BADGE[f.status]);

const VERDICT: Record<string, string> = { above: "Above expectations", in_line: "In line with expectations", below: "Below expectations", mixed: "Mixed against expectations", no_expectation: "No expectations to compare with" };
const LINK_NAME: Record<AffectedCompany["link"], string> = { primary: "Primary", graph: "Graph link", related: "Related", candidate: "Candidate link" };
const SOURCE_ROLE: Record<string, string> = { primary: "primary source", same_day_filing: "same-day filing", results_release: "results release", prior_guidance: "prior outlook", press_release: "company press release", original_event: "original event" };
const DIRECTION_TEXT: Record<string, string> = { positive: "Positive", negative: "Negative", mixed: "Mixed", unclear: "Unclear" };

function Watch({ r, openTicker }: { r: ProcessResult; openTicker: (t: string) => void }) {
  return (
    <>
    {r.watch.catalysts.length ? (
      <ul className="space-y-1">
        {r.watch.catalysts.map((c, i) => (
          <li key={i} className="flex gap-2">
            <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{c.date}</span>
            <span>
              {c.ticker ? <Ticker t={c.ticker} openTicker={openTicker} /> : null}
              {c.ticker ? " " : ""}
              {c.ticker && c.title.startsWith(`${c.ticker} `) ? c.title.slice(c.ticker.length + 1) : c.title}
              {c.timeLabel && !c.title.includes(`(${c.timeLabel})`) ? <span className="text-muted-foreground"> ({c.timeLabel})</span> : null}
            </span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-muted-foreground">No catalysts in Falcon&apos;s calendar for the next 30 days.</p>
    )}
    {r.watch.notes.length ? (
      <div className="mt-3">
        <div className="text-xs font-medium text-muted-foreground">From the sources</div>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {r.watch.notes.map((n, i) => (
            <li key={i} title={n.quote}>
              {n.text}
              <span className="text-xs text-muted-foreground"> ({n.source}{n.found ? "" : ", quote not found"})</span>
            </li>
          ))}
        </ul>
      </div>
    ) : null}
    </>
  );
}

function Market({ r, openTicker }: { r: ProcessResult; openTicker: (t: string) => void }) {
  if (marketClosedSinceNews(r.market)) {
    return (
      <p>
        {MARKET_CLOSED_TEXT} <span className="text-xs text-muted-foreground">(as of {et(r.processedAt)})</span>
      </p>
    );
  }
  return (
    <>
    <p className="mb-2 text-xs text-muted-foreground">As of {et(r.market.asOf)}.</p>
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b border-line/10">
          <th className={th}>Ticker</th>
          <th className={th}>Since</th>
          <th className={th}>Stock</th>
          <th className={th}>Sector ETF</th>
          <th className={th}>vs sector</th>
          <th className={th}>Basis</th>
        </tr>
      </thead>
      <tbody>
        {r.market.moves.map((m: MarketMove) => (
          <tr key={m.ticker} className="border-b border-line/5 tabular-nums">
            <td className={td}>
              <Ticker t={m.ticker} openTicker={openTicker} />
            </td>
            <td className={td}>{m.refDate ? `${m.refDate} close` : "n/a"}</td>
            <td className={cn(td, tone(m.stockReturn))}>{pct(m.stockReturn)}</td>
            <td className={cn(td, tone(m.etfReturn))}>
              {m.etf} {pct(m.etfReturn)}
            </td>
            <td className={cn(td, "font-medium", tone(m.abnormalReturn))}>{m.status === "ok" ? pct(m.abnormalReturn) : m.status.replace(/_/g, " ")}</td>
            <td className={cn(td, "text-xs text-muted-foreground")}>{m.basis === "intraday" ? `intraday, ${et(m.priceTime)}` : m.basis === "close" ? `close, ${et(m.priceTime)}` : "n/a"}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </>
  );
}

function Sources({ r }: { r: ProcessResult }) {
  return (
    <ul className="space-y-1.5">
      {r.sources.map((s) => (
        <li key={s.id} className="grid grid-cols-[28px_1fr] items-baseline">
          <span className="text-xs text-muted-foreground" style={{ fontFamily: MONO }}>
            {s.id}
          </span>
          <span>
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline">
            {s.title}
            <ExternalLink className="size-3" aria-hidden />
          </a>
          <span className="ml-2 text-xs text-muted-foreground">
            {SOURCE_ROLE[s.role] ?? s.role}
            {s.form ? `, ${s.form}` : ""}
            {s.status === "full_text" ? `, ${s.chars.toLocaleString("en-US")} characters${s.truncated ? " (cut)" : ""}` : s.status === "summary_only" ? `, summary only (${s.reason ?? "page not readable"})` : `, not read (${s.reason ?? "unavailable"})`}
          </span>
          {s.documents?.length ? (
            <span className="block text-xs text-muted-foreground">
              Read:{" "}
              {s.documents.map((d, i) => (
                <a key={d.url} href={d.url} target="_blank" rel="noopener noreferrer" className="mr-2 underline-offset-2 hover:underline">
                  {d.type || `document ${i + 1}`}
                </a>
              ))}
            </span>
          ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Processed({ r }: { r: ProcessResult }) {
  if (useContext(MemberMode)) return <p className="mb-5 text-xs text-muted-foreground">Processed {et(r.processedAt)}. Story published {et(r.story.publishedAt)}.</p>;
  return (
    <p className="mb-5 text-xs text-muted-foreground">
      {r.trigger === "auto" ? "Processed automatically" : "Processed"} {et(r.processedAt)} with {r.model}, {r.usage.costUsd < 0.01 ? "under $0.01" : `$${r.usage.costUsd.toFixed(2)}`}. Story published {et(r.story.publishedAt)}.
    </p>
  );
}

const ET_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium" });

/** A follow-up of an older event: the link to it, the move since it, and the original's processed result or the offer to process it. */
function FollowUpView({ r, openTicker, openStory }: { r: ProcessResult; openTicker: (t: string) => void; openStory: (t: ProcessTarget, start: boolean) => void }) {
  const f = r.followUp!;
  const [original, setOriginal] = useState<ProcessView | null>(null);
  const refKind = f.ref?.kind;
  const refId = f.ref?.id;
  const headline = f.title ?? f.event;
  const member = useContext(MemberMode);
  useEffect(() => {
    if (!refKind || !refId) return;
    let off = false;
    void callAs(member, "GET", { kind: refKind, id: refId, headline })
      .then((v) => {
        if (!off) setOriginal(v);
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [member, refKind, refId, headline]);
  const target = refKind && refId ? { kind: refKind, id: refId, headline } : null;
  const date = ET_DATE.format(new Date(f.at));
  return (
    <div>
      <div className="mb-3 rounded-lg border border-line/10 p-3">
        <div className="font-medium text-foreground">
          Follow-up of {f.event} on{" "}
          {f.url ? (
            <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
              {date}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : (
            date
          )}
        </div>
        {f.title ? <p className="mt-1 text-xs text-muted-foreground">Original: {f.title}</p> : null}
        {r.origin?.reason ? <p className="mt-2">{r.origin.reason}</p> : null}
        <p className="mt-1 text-xs text-muted-foreground">Not analyzed again and no new claims: the item adds no new development.</p>
        {r.origin?.reportedEarlier?.length ? (
          <p className="mt-1 text-xs text-muted-foreground">Also reported earlier: {r.origin.reportedEarlier.map((k) => `${k.text} (${ET_DATE.format(new Date(k.at))})`).join("; ")}.</p>
        ) : null}
        {target ? (
          <div className="mt-3">
            {original?.status === "done" || original?.status === "pending" || original?.status === "running" ? (
              <Button variant="outline" size="sm" onClick={() => openStory(target, false)}>
                {original.status === "done" ? "View processed information" : "Open the original (processing)"}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => openStory(target, true)}>
                Process the original instead
              </Button>
            )}
          </div>
        ) : null}
      </div>
      <Processed r={r} />
      <Section n={1} title={`Market since the original event (${date})`}>
        <Market r={r} openTicker={openTicker} />
      </Section>
      <Section n={2} title="Sources">
        <Sources r={r} />
      </Section>
      <Section n={3} title="What to watch">
        <Watch r={r} openTicker={openTicker} />
      </Section>
      <HowWeMeasure r={r} />
    </div>
  );
}

function Result({ r, openTicker, openStory }: { r: ProcessResult; openTicker: (t: string) => void; openStory: (t: ProcessTarget, start: boolean) => void }) {
  if (r.followUp) return <FollowUpView r={r} openTicker={openTicker} openStory={openStory} />;
  const src = new Map(r.sources.map((s) => [s.id, s]));
  const candidates = r.affected.filter((a) => a.link === "candidate");
  return (
    <div>
      <dl className="mb-3 space-y-1.5 rounded-lg border border-line/10 p-3">
        {briefLines(r).map((l) => (
          <div key={l.label} className="grid grid-cols-[96px_1fr] gap-2">
            <dt className="text-muted-foreground">{l.label}</dt>
            <dd className="text-foreground">{l.text}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-1 text-foreground">{r.summary}</p>
      {r.duplicateOf ? (
        <p className="mb-1 text-xs text-muted-foreground">
          Same event as{" "}
          {r.duplicateOf.url ? (
            <a href={r.duplicateOf.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
              {r.duplicateOf.headline}
            </a>
          ) : (
            r.duplicateOf.headline
          )}{" "}
          ({et(r.duplicateOf.at)}): its analysis is shown here, with no new model call.
        </p>
      ) : null}
      <Processed r={r} />

      <Section n={1} title="Sources read">
        <Sources r={r} />
      </Section>

      <Section n={2} title="Facts and surprise">
        {r.facts.length ? (
          <table className="mb-3 w-full border-collapse">
            <thead>
              <tr className="border-b border-line/10">
                <th className={th}>Fact</th>
                <th className={th}>Value</th>
                <th className={th}>Source</th>
                <th className={th}>Check</th>
              </tr>
            </thead>
            <tbody>
              {r.facts.map((f, i) => (
                <tr key={i} className="border-b border-line/5">
                  <td className={td}>{f.label}</td>
                  <td className={cn(td, f.kind === "text" ? "" : "whitespace-nowrap tabular-nums")} title={f.quote}>
                    {f.value}
                  </td>
                  <td className={td}>
                    {src.get(f.source) ? (
                      <a href={src.get(f.source)!.url} target="_blank" rel="noopener noreferrer" className="text-xs underline-offset-2 hover:underline" style={{ fontFamily: MONO }}>
                        {f.source}
                      </a>
                    ) : (
                      f.source
                    )}
                  </td>
                  <td className={td} title={f.note ?? f.excerpt ?? ""}>
                    <Badge variant="outline" className={cn("whitespace-nowrap", factBadge(f).cls)}>
                      {factBadge(f).text}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mb-3 text-muted-foreground">No key facts in the sources.</p>
        )}
        <div className="space-y-1.5 rounded-lg border border-line/10 p-3">
          <div className="font-medium">{VERDICT[r.surprise.verdict] ?? r.surprise.verdict}</div>
          <p>
            <span className="text-muted-foreground">Against consensus: </span>
            {r.surprise.versusConsensus}
          </p>
          <p>
            <span className="text-muted-foreground">Against prior guidance: </span>
            {r.surprise.versusGuidance}
          </p>
          {r.surprise.unverifiedNumbers.length ? <p className="text-xs text-warn">Numbers not found in the sources: {r.surprise.unverifiedNumbers.join(", ")}</p> : null}
          <p className="text-xs text-muted-foreground">
            Consensus:{" "}
            {r.expectations.consensus
              ? `EPS estimate ${r.expectations.consensus.epsEstimate ?? "n/a"}, actual ${r.expectations.consensus.epsActual ?? "n/a"}${r.expectations.consensus.surprisePct !== null ? `, surprise ${r.expectations.consensus.surprisePct}%` : ""} (${r.expectations.consensus.source}). `
              : ""}
            {r.expectations.consensusNote} Prior guidance: {r.expectations.priorGuidanceNote}
          </p>
        </div>
      </Section>

      <Section n={3} title="Affected companies">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-line/10">
              <th className={th}>Ticker</th>
              <th className={th}>Source</th>
              <th className={th}>Role</th>
              <th className={th} title="What the news says for the story's own company: a summary of the story, not a forecast. Linked companies get none.">
                News reads
              </th>
              <th className={th}>Channel</th>
              <th className={th}>Reason</th>
              <th className={th}>Measured history</th>
            </tr>
          </thead>
          <tbody>
            {r.affected.map((a) => (
              <tr key={a.ticker} className="border-b border-line/5">
                <td className={td} title={a.name ?? undefined}>
                  <Ticker t={a.ticker} openTicker={openTicker} />
                  {a.formerName ? <span className="text-xs text-muted-foreground">, {tickerLabel(a)}</span> : null}
                </td>
                <td className={cn(td, "text-muted-foreground")} title={a.why ?? (a.graph?.firstSeen ? `${a.graph.tier}, first stated ${a.graph.firstSeen}` : undefined)}>
                  {a.sourceLabel ?? LINK_NAME[a.link]}
                </td>
                <td className={td}>{a.role}</td>
                {a.link === "primary" ? (
                  <td className={cn(td, a.direction === "positive" ? "text-up" : a.direction === "negative" ? "text-down" : "text-muted-foreground")} title="What the news says, not a forecast">
                    {DIRECTION_TEXT[a.direction] ?? a.direction}
                  </td>
                ) : (
                  <td className={td} />
                )}
                <td className={td}>{a.channel}</td>
                <td className={td}>{a.reason}</td>
                <td className={cn(td, "whitespace-nowrap")} title={a.history?.reason ?? (a.link === "primary" ? "The primary company is not a link." : undefined)}>
                  {a.link === "primary" ? <span className="text-muted-foreground">n/a</span> : historyText(a.history)}
                  {scoredText(a.scored) ? (
                    <div className="text-xs text-muted-foreground" title="Falcon's own earlier claims on this link, scored after their window; low is the Wilson 95% lower bound of the hit rate.">
                      {scoredText(a.scored)}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {candidates.length ? (
          <div className="mt-3">
            <div className="text-xs font-medium text-muted-foreground">Candidate links (named in the text, not in Falcon&apos;s graph)</div>
            <ul className="mt-1 space-y-1">
              {candidates.map((c) => (
                <li key={c.ticker}>
                  <Ticker t={c.ticker} openTicker={openTicker} />
                  <span className="text-muted-foreground"> as {c.role} of {r.story.primary ?? "the primary"}</span>
                  {c.evidence ? <span className="text-muted-foreground">: &ldquo;{c.evidence.quote}&rdquo;{c.evidence.found ? "" : " (quote not found in the source)"}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Section>

      <Section n={4} title="Market so far">
        <Market r={r} openTicker={openTicker} />
      </Section>

      <Section n={5} title="Claims and hypotheses">
        {r.claims.length ? (
          <ul className="space-y-1.5">
            {r.claims.map((c: Claim & { repeat?: ClaimRepeat | null }) => (
              <li key={c.ticker} className="leading-relaxed">
                <Badge variant="outline" className={cn("mr-2", c.kind === "claim" ? "border-transparent bg-warn/15 text-warn" : "text-muted-foreground")}>
                  {c.kind === "claim" ? "Claim" : "Hypothesis"}
                </Badge>
                <span>{c.statement}</span>
                {c.repeat && c.repeat.stories > 1 ? (
                  <Badge
                    variant="outline"
                    className="ml-2 align-middle text-muted-foreground"
                    title={`The same claim for the same event (window from ${c.repeat.windowStart}) in ${c.repeat.stories} stories, counted once in the link's scored record.\n${c.repeat.headlines.join("\n")}`}
                  >
                    {c.repeat.stories} stories
                  </Badge>
                ) : null}
                {c.kind === "claim" && c.linkN !== null ? <span className="text-xs text-muted-foreground"> (link: {c.linkN} events, {c.linkHits} hits)</span> : null}
                <span className="ml-2 text-xs text-muted-foreground">
                  {c.outcome
                    ? c.outcome.abnormalReturn !== null
                      ? `Scored ${c.outcome.entryDate} to ${c.outcome.exitDate}: ${pct(c.outcome.abnormalReturn)} vs sector, ${c.outcome.hit ? "hit" : "miss"}`
                      : `Scored: ${c.outcome.status.replace(/_/g, " ")}`
                    : "Not scored yet"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{r.claimsBlocked ?? "No company has a clear direction, so there is nothing to test."}</p>
        )}
      </Section>

      <Section n={6} title="What to watch">
        <Watch r={r} openTicker={openTicker} />
      </Section>

      {r.warnings.length ? (
        <div className="rounded-lg border border-line/10 p-3 text-xs text-muted-foreground">
          <div className="mb-1 font-medium">Notes</div>
          <ul className="list-disc space-y-0.5 pl-4">
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <HowWeMeasure r={r} />
    </div>
  );
}
