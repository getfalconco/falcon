"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser } from "@/lib/account/profile-client";
import { requireSupabase } from "@/lib/supabase";
import { ALLOCATION_TOP, allocation, feedPosts, fullTime, mergeFeed, relativeTime, roundPct, type Allocation, type AllocationSlice } from "@/lib/today/feed";
import { answeredLine, buildMeetRecord, introParagraphs, meetHoldingsOf, meetParagraphs, meetRecordOf, NO_FACTS, positionsKey, type MeetHolding, type MeetRecord } from "@/lib/today/meet";
import { authHeaders } from "@/lib/workspace/api-auth";
import { greetingName } from "@/lib/workspace/greeting";
import { HIDDEN, money, pctText, positionRows, tone, weightText } from "@/lib/workspace/positions-view";
import { falconTwin, twinCurves, twinReturns, type Twin } from "@/lib/workspace/twin";
import { useWorkspace } from "../context";
import { FalconBadge } from "../lab/FalconMark";
import { ICON_STROKE } from "../Sidebar";
import { PositionLogo } from "../tabs/PositionLogo";
import { usePreviewSetup } from "./AnalystSetup";
import { PaperStartForm, PRIMARY_BTN } from "./PaperStartForm";
import { StoredPost, ThesisTalk } from "./FeedPosts";
import { useFeedStore, type FeedStore } from "./feed-store";
import { useTwinHistory } from "./TwinChart";
import { useHiddenValues, yourSide, type TodayPositionsModel } from "./TodayPositions";

/**
 * The Today page's feed, the main column under the card stack: Falcon's posts,
 * newest first, each with when it arrived (lib/today/feed.ts). The first is
 * "Meet Falcon" (its text: lib/today/meet.ts): Falcon greets the member by
 * first name, says what it will do and that it keeps a paper version of the
 * portfolio, then up to two things it found in the member's own holdings and
 * one question (the biggest loss from cost, else the largest position) with
 * a reply box; the answer is kept as the member's thesis for that ticker and
 * the box shrinks to one line. Beside Falcon's name, its return (the same
 * figure as Total Return on the Falcon vs Yours card at its default range);
 * under the text, the portfolio's allocation.
 *
 * The findings and the question are written once per set of positions by
 * POST /api/today/meet and kept as user_metadata.analyst_meet_v1 (the
 * preview's in this page's memory; its findings use no model unless the
 * address has meet=real). Every number is computed in code; the card's eye
 * hides the money amounts here too (percentages stay).
 *
 * Without a portfolio the post is Falcon's introduction: what it will do once
 * a portfolio is connected, and that it can start from a paper portfolio, with
 * Connect a portfolio (Integrations, as the connect card) and Start with a
 * paper portfolio (the paper account, a cash balance the member picks).
 *
 * After Meet Falcon come the Analyst Office's posts (feed_items: morning
 * notes, alerts, the Twin's paper trades, job results; ./FeedPosts.tsx,
 * fetched and kept fresh by ./feed-store.ts), in one list by time. The
 * answer to Meet Falcon's question starts the thesis talk under it (POST
 * /api/today/thesis): Falcon keeps the reason in user_theses and asks, in one
 * sentence, whether to watch the condition it heard; an answer kept before
 * (user_metadata.analyst_theses_v1) still shows as answered.
 *
 * A post is a plain row on the page (no card around it); the allocation
 * inside it is a Today card (the same surface as the others).
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
/** The secondary button (IntegrationsView SECONDARY). */
const SECONDARY_BTN = `inline-flex h-8 shrink-0 items-center rounded-md border border-line/[0.12] bg-white px-3 text-fs-13 font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#F7F7F6] disabled:cursor-default disabled:opacity-50 dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-surface-hover ${FOCUS}`;
const PARAGRAPH = "text-fs-14 leading-fs-22 text-fore-3";

/** `model` null: no portfolio yet, Falcon's introduction. */
export function TodayFeed({ model, surface, signedIn }: { model: TodayPositionsModel | null; surface: string; signedIn: boolean }) {
  return model ? <PortfolioFeed model={model} surface={surface} signedIn={signedIn} /> : <IntroFeed signedIn={signedIn} />;
}

function PortfolioFeed({ model, surface, signedIn }: { model: TodayPositionsModel; surface: string; signedIn: boolean }) {
  const hidden = useHiddenValues();
  const twin = useMemo(() => falconTwin(yourSide(model)), [model]);
  // The card's default range ("All", since the first snapshot): its first moment is when Falcon's copy started.
  const { answer } = useTwinHistory("All", model.currency, true);
  const curves = useMemo(() => (answer ? twinCurves(answer.points, twin, Math.max(answer.at, Date.now()), answer.firstAt) : null), [answer, twin]);
  const returns = twinReturns(twin, curves && curves.points.length > 1 ? curves : null);
  const alloc = useMemo(() => allocation(twin.falcon.holdings), [twin]);
  const posts = feedPosts({ hasPortfolio: alloc.slices.length > 0, startedAt: answer?.firstAt ?? null });
  const now = useNow();
  const member = useMember(signedIn);
  // Each position's return since what was paid (the overview rows carry no cost), from the same stored positions, by row key.
  const { holdings: stored } = useWorkspace();
  const sinceCost = useMemo(() => new Map(positionRows(stored.data?.positions ?? []).map((r) => [r.key, r.unrealizedPct])), [stored.data?.positions]);
  const holdings = useMemo(() => meetHoldingsOf(model.groups.flatMap((g) => g.rows).map((r) => ({ ...r, unrealizedPct: sinceCost.get(r.key) ?? null }))), [model, sinceCost]);
  const meet = useMeet(holdings, member);
  const store = useFeedStore(signedIn, member.user?.id ?? null);
  const entries = mergeFeed(posts, store.payload.items);
  if (!entries.length) return null;
  const question = meet.record?.question ?? null;
  return (
    <section aria-label="Feed" className="divide-y divide-line/[0.08] pb-2">
      {entries.map((e) =>
        e.kind === "stored" ? (
          <StoredPost key={e.key} item={e.item} now={now} onSeen={store.markSeen} onDismiss={store.dismiss} />
        ) : (
          <article key={e.key} aria-labelledby={`feed-${e.post.id}`} className="py-5 first:pt-0">
            <PostHeader createdAt={e.post.createdAt} now={now} ret={returns.falcon} retTitle={returns.basis === "cost" ? "Falcon's return since what was paid" : "Falcon's return since its copy started"} />
            <h2 id={`feed-${e.post.id}`} className="mt-3 text-fs-16 font-semibold leading-fs-22 text-fore">
              Meet Falcon
            </h2>
            <MeetText member={member} record={meet.record} />
            <AllocationCard alloc={alloc} twin={twin} currency={model.currency} hidden={hidden} surface={surface} />
            {question && (!signedIn || store.loaded) ? (
              <ThesisTalk key={meet.record?.key} question={question} thread={store.payload.meet} onThread={(t) => onThread(store, t, meet.markAnswered)} signedIn={signedIn} legacyAnswered={meet.answered} legacyLine={answeredLine(question.ticker)} />
            ) : null}
          </article>
        ),
      )}
    </section>
  );
}

/** The thesis talk's thread changed: keep it, and mark Meet Falcon answered (its record) once the member has spoken. */
function onThread(store: FeedStore, thread: Parameters<FeedStore["setMeet"]>[0], markAnswered: () => void) {
  store.setMeet(thread);
  if (thread?.replies.some((r) => r.author === "member")) markAnswered();
}

/* ------------------------------------------------------------------ the member */

type Member = {
  /** False while a signed-in member's account loads (the greeting waits, so it does not change under the reader). */
  ready: boolean;
  signedIn: boolean;
  user: User | null;
  /** The first name the greeting uses (preferred name, else the first word of the full name). */
  name: string | null;
};

function useMember(signedIn: boolean): Member {
  const user = useAuthUser(signedIn);
  const profile = user ? readProfile(user.user_metadata) : null;
  return { ready: !signedIn || user !== undefined, signedIn, user: user ?? null, name: profile ? greetingName(profile.preferredName, profile.fullName) : null };
}

/* ------------------------------------------------------------------ Meet Falcon */

/** The preview's posts and answers, in this page's memory (by positions key). */
const previewRecords = new Map<string, MeetRecord>();
/** One request per set of positions at a time, however often the feed mounts. */
const inflight = new Map<string, Promise<MeetRecord | null>>();

async function fetchMeet(holdings: readonly MeetHolding[], setup: unknown, mock: boolean): Promise<MeetRecord | null> {
  const res = await fetch("/api/today/meet", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    // Weights, tickers, names and returns since cost only: no amounts and no accounts.
    body: JSON.stringify({ holdings: holdings.map((h) => ({ ticker: h.ticker, name: h.name, kind: h.kind, weight: h.weight, sinceCost: h.sinceCost })), setup, mock }),
  });
  if (!res.ok) {
    console.warn("[meet falcon] not written:", ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
    return null;
  }
  return meetRecordOf(((await res.json()) as { record?: unknown }).record);
}

/**
 * The post's findings and question for these positions: the kept record when
 * it is for the same positions, else written by the route (and kept). When the
 * route cannot write it, code's own findings (no story, no look-through,
 * never kept) so the post still reads.
 */
function useMeet(holdings: readonly MeetHolding[], member: Member): { record: MeetRecord | null; answered: boolean; markAnswered: () => void } {
  const key = positionsKey(holdings);
  const previewSetup = usePreviewSetup();
  const kept = member.signedIn ? meetRecordOf(member.user?.user_metadata?.analyst_meet_v1) : (previewRecords.get(key) ?? null);
  const [fetched, setFetched] = useState<MeetRecord | null>(null);
  const [answeredHere, setAnsweredHere] = useState<string | null>(null);
  const record = kept && kept.key === key ? kept : fetched && fetched.key === key ? fetched : null;
  const setup: unknown = member.signedIn ? member.user?.user_metadata?.analyst_setup_v1 : previewSetup;
  const need = member.ready && !record && holdings.length > 0;
  const holdingsRef = useLatest(holdings);
  const setupRef = useLatest(setup);
  const signedIn = member.signedIn;
  useEffect(() => {
    if (!need) return;
    let live = true;
    const mock = !signedIn && new URLSearchParams(window.location.search).get("meet") !== "real";
    const run =
      inflight.get(key) ??
      (async () => {
        const r = await fetchMeet(holdingsRef.current, setupRef.current, mock).catch(() => null);
        if (!r) return null;
        if (signedIn) await requireSupabase().auth.updateUser({ data: { analyst_meet_v1: r } }).catch(() => undefined);
        else previewRecords.set(key, r);
        return r;
      })().finally(() => inflight.delete(key));
    inflight.set(key, run);
    void run.then((r) => {
      if (!live) return;
      setFetched(r ?? { ...buildMeetRecord({ holdings: holdingsRef.current, facts: NO_FACTS, model: null, costUsd: 0, nowMs: Date.now() }), key });
    });
    return () => {
      live = false;
    };
  }, [need, key, signedIn, holdingsRef, setupRef]);
  const ticker = record?.question?.ticker ?? null;
  // Answers kept before the thesis talk (user_metadata.analyst_theses_v1, no longer written): still answered.
  const theses = (member.signedIn ? member.user?.user_metadata?.analyst_theses_v1 : undefined) as Record<string, unknown> | undefined;
  const answered = !!record && (record.answered || (ticker !== null && (answeredHere === ticker || !!theses?.[ticker])));
  /** The member answered in the thesis talk: Meet Falcon's record says so (the reason itself is in user_theses). */
  const markAnswered = () => {
    if (!record || !ticker || answered) return;
    setAnsweredHere(ticker);
    if (!member.signedIn) {
      previewRecords.set(record.key, { ...record, answered: true });
      return;
    }
    void requireSupabase()
      .auth.updateUser({ data: { analyst_meet_v1: { ...record, answered: true } } })
      .catch((e) => console.warn("[meet falcon] answered not kept:", e instanceof Error ? e.message : e));
  };
  return { record, answered, markAnswered };
}

/** A ref that always holds the latest value (read inside effects without re-running them). */
function useLatest<T>(value: T): { readonly current: T } {
  const [ref] = useState(() => ({ current: value }));
  ref.current = value;
  return ref;
}

/** The post's text: the greeting and the fixed paragraphs at once, the findings and the question once written. */
function MeetText({ member, record }: { member: Member; record: MeetRecord | null }) {
  const paragraphs = record ? meetParagraphs(member.name, record) : meetParagraphs(member.name, { middle: [], question: null });
  return (
    <div className={`mt-1.5 space-y-3 transition-opacity duration-150 ${member.ready ? "opacity-100" : "opacity-0"}`}>
      {paragraphs.map((t, i) => (
        <p key={i} className={PARAGRAPH}>
          {t}
        </p>
      ))}
      {record ? null : (
        <div aria-label="Falcon is going through your positions" role="status" className="space-y-2 pt-1">
          <div className="h-3.5 w-[92%] animate-pulse rounded bg-line/[0.07]" />
          <div className="h-3.5 w-[78%] animate-pulse rounded bg-line/[0.07]" />
          <div className="h-3.5 w-[85%] animate-pulse rounded bg-line/[0.07]" />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ no portfolio */

function IntroFeed({ signedIn }: { signedIn: boolean }) {
  const member = useMember(signedIn);
  const posts = feedPosts({ hasPortfolio: false, startedAt: null, noPortfolio: true });
  const now = useNow();
  const store = useFeedStore(signedIn, member.user?.id ?? null);
  return (
    <section aria-label="Feed" className="divide-y divide-line/[0.08] pb-2">
      {mergeFeed([], store.payload.items).map((e) => (e.kind === "stored" ? <StoredPost key={e.key} item={e.item} now={now} onSeen={store.markSeen} onDismiss={store.dismiss} /> : null))}
      {posts.map((p) => (
        <article key={p.id} aria-labelledby={`feed-${p.id}`} className="py-5 first:pt-0">
          <PostHeader createdAt={p.createdAt} now={now} ret={null} retTitle="" />
          <h2 id={`feed-${p.id}`} className="mt-3 text-fs-16 font-semibold leading-fs-22 text-fore">
            Meet Falcon
          </h2>
          <div className={`mt-1.5 space-y-3 transition-opacity duration-150 ${member.ready ? "opacity-100" : "opacity-0"}`}>
            {introParagraphs(member.name).map((t, i) => (
              <p key={i} className={PARAGRAPH}>
                {t}
              </p>
            ))}
          </div>
          <IntroActions />
        </article>
      ))}
    </section>
  );
}

/** Connect a portfolio (Integrations, as the connect card) and Start with a paper portfolio (a cash balance the member picks). */
function IntroActions() {
  const { openIntegrations, holdings } = useWorkspace();
  const hidden = useHiddenValues();
  const [paperOpen, setPaperOpen] = useState(false);
  const connect = <button type="button" onClick={() => openIntegrations({ collapseRail: true })} className={PRIMARY_BTN}>Connect a portfolio</button>;
  if (holdings.paper) {
    const cash = holdings.paper.cash;
    return (
      <div className="mt-4 space-y-3">
        <p className="text-fs-13.5 font-medium leading-fs-20 text-fore">
          {cash !== null && !hidden ? `Your paper portfolio is ready with ${money(cash, holdings.paper.currency ?? "USD", { digits: 0 })} in cash.` : "Your paper portfolio is ready."}
        </p>
        {connect}
      </div>
    );
  }
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        {connect}
        {paperOpen ? null : (
          <button type="button" onClick={() => setPaperOpen(true)} className={SECONDARY_BTN}>
            Start with a paper portfolio
          </button>
        )}
      </div>
      {paperOpen ? <PaperStartForm onCancel={() => setPaperOpen(false)} className="mt-3" /> : null}
    </div>
  );
}

/** The clock for the posts' ages, re-read each minute. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function PostHeader({ createdAt, now, ret, retTitle }: { createdAt: number | null; now: number; ret: number | null; retTitle: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <FalconBadge size={36} />
      <span className="text-fs-14 font-semibold text-fore">Falcon</span>
      {ret !== null ? <ReturnBadge pct={ret} title={retTitle} /> : null}
      {createdAt !== null ? (
        <time dateTime={new Date(createdAt).toISOString()} title={fullTime(createdAt)} className="ml-auto shrink-0 text-fs-13 tabular-nums text-quiet">
          {relativeTime(createdAt, now)}
        </time>
      ) : null}
    </div>
  );
}

/** Falcon's return as plain text in the move's colour with a straight arrow: "↓ -6.12%", "↑ +11.80%". */
function ReturnBadge({ pct, title }: { pct: number; title: string }) {
  const t = Math.abs(pct) < 0.005 ? "flat" : tone(pct);
  const Arrow = t === "down" ? ArrowDown : ArrowUp;
  return (
    <span title={title} className={`inline-flex items-center gap-0.5 text-fs-13 font-semibold tabular-nums ${TONE_TEXT[t]}`}>
      {t === "flat" ? null : <Arrow width={13} height={13} strokeWidth={2.5} aria-hidden />}
      {pctText(t === "flat" ? 0 : pct, 2)}
    </span>
  );
}

const TONE_TEXT = { up: "text-up", down: "text-down", flat: "text-quiet" } as const;

/* ------------------------------------------------------------------ allocation */

/** The categorical slots in a fixed order, light and dark steps (largest position first); the list's dots and the donut share them. */
const SLOTS = [
  { light: "#257de0", dark: "#338ced", bg: "bg-[#257de0] dark:bg-[#338ced]" },
  { light: "#f47230", dark: "#e76624", bg: "bg-[#f47230] dark:bg-[#e76624]" },
  { light: "#00b894", dark: "#00a888", bg: "bg-[#00b894] dark:bg-[#00a888]" },
  { light: "#f2a600", dark: "#d28e05", bg: "bg-[#f2a600] dark:bg-[#d28e05]" },
  { light: "#ee7fac", dark: "#e24d8b", bg: "bg-[#ee7fac] dark:bg-[#e24d8b]" },
  { light: "#008a17", dark: "#0aac23", bg: "bg-[#008a17] dark:bg-[#0aac23]" },
];
/** The rest and cash: neutral grays, cash the lighter. */
const REST = { light: "#9ca1a9", dark: "#7d828a", bg: "bg-[#9ca1a9] dark:bg-[#7d828a]" };
const CASH = { light: "#d5d8dd", dark: "#50545b", bg: "bg-[#d5d8dd] dark:bg-[#50545b]" };

const sliceColor = (s: AllocationSlice) => (s.slot !== null ? SLOTS[s.slot % SLOTS.length]! : s.kind === "cash" ? CASH : REST);
const sliceLabel = (s: AllocationSlice) => (s.kind === "other" ? `Other (${s.count})` : s.label);

/** The donut (recharts) loads with the feed only, never with pages that do not show it. */
const AllocationDonut = dynamic(() => import("@/components/ui/allocation-donut"), {
  ssr: false,
  loading: () => <div aria-hidden className="shrink-0" style={{ width: DONUT_SIZE, height: DONUT_SIZE }} />,
});
const DONUT_SIZE = 168;

/** The donut's centre: the largest positions' share and how many, or the one position's name, or cash. */
function centre(alloc: Allocation): { value: string; label: string } {
  if (!alloc.top.length) return { value: roundPct(alloc.cash), label: "Cash" };
  if (alloc.top.length === 1) return { value: roundPct(alloc.topShare), label: alloc.top[0]!.label };
  return { value: roundPct(alloc.topShare), label: `Top ${Math.min(ALLOCATION_TOP, alloc.top.length)}` };
}

/** The allocation, on the Today cards' own surface (`surface`, TodayHome's CONNECT_SURFACE) with their padding and title. */
function AllocationCard({ alloc, twin, currency, hidden, surface }: { alloc: Allocation; twin: Twin; currency: string; hidden: boolean; surface: string }) {
  const mid = centre(alloc);
  const slices = useMemo(() => alloc.slices.map((s) => ({ key: s.key, label: sliceLabel(s), value: s.weight, color: { light: sliceColor(s).light, dark: sliceColor(s).dark } })), [alloc]);
  return (
    <section aria-label="Allocation" className={`mt-4 rounded-xl p-5 [container-type:inline-size] ${surface}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-fs-16 font-semibold leading-fs-22 text-fore">Allocation</h3>
        <span className="text-fs-16 font-semibold leading-fs-22 tabular-nums text-fore">{hidden ? HIDDEN : money(twin.falcon.value, currency, { digits: 0 })}</span>
      </div>
      <div className="mt-3 flex flex-col items-center gap-6 [@container(min-width:420px)]:flex-row [@container(min-width:420px)]:items-center">
        <AllocationDonut slices={slices} centerValue={mid.value} centerCaption={mid.label} size={DONUT_SIZE} formatValue={weightText} />
        <ul className="w-full min-w-0 flex-1 text-fs-13 leading-fs-20 tabular-nums">
          {alloc.slices.map((s) => (
            <li key={s.key} className="flex min-h-[30px] items-center gap-2">
              <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${sliceColor(s).bg}`} />
              {s.holding ? <PositionLogo row={s.holding} size={16} /> : <span aria-hidden className="inline-flex h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate font-medium text-fore">{sliceLabel(s)}</span>
              <span className="shrink-0 text-fore-3">{weightText(s.weight)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
