"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp } from "lucide-react";
import { ALLOCATION_TOP, allocation, feedPosts, fullTime, meetIntro, relativeTime, roundPct, type Allocation, type AllocationSlice } from "@/lib/today/feed";
import { HIDDEN, money, pctText, tone, weightText } from "@/lib/workspace/positions-view";
import { falconTwin, twinCurves, twinReturns, type Twin } from "@/lib/workspace/twin";
import { FalconBadge } from "../lab/FalconMark";
import { PositionLogo } from "../tabs/PositionLogo";
import { useTwinHistory } from "./TwinChart";
import { useHiddenValues, yourSide, type TodayPositionsModel } from "./TodayPositions";

/**
 * The Today page's feed, the main column under the card stack: Falcon's posts,
 * newest first, each with when it arrived (lib/today/feed.ts). The first is
 * "Meet Falcon": who Falcon is, its return beside its name (the same figure
 * as Total Return on the Falcon vs Yours card at its default range), and the
 * portfolio's allocation. Every word and number is built in code from the
 * member's holdings; the card's eye hides the money amounts here too
 * (percentages stay). A post is a plain row on the page (no card around it);
 * the allocation inside it is a Today card (the same surface as the others).
 */

export function TodayFeed({ model, surface }: { model: TodayPositionsModel; surface: string }) {
  const hidden = useHiddenValues();
  const twin = useMemo(() => falconTwin(yourSide(model)), [model]);
  // The card's default range ("All", since the first snapshot): its first moment is when Falcon's copy started.
  const { answer } = useTwinHistory("All", model.currency, true);
  const curves = useMemo(() => (answer ? twinCurves(answer.points, twin, Math.max(answer.at, Date.now()), answer.firstAt) : null), [answer, twin]);
  const returns = twinReturns(twin, curves && curves.points.length > 1 ? curves : null);
  const alloc = useMemo(() => allocation(twin.falcon.holdings), [twin]);
  const posts = feedPosts({ hasPortfolio: alloc.slices.length > 0, startedAt: answer?.firstAt ?? null });
  const now = useNow();
  if (!posts.length) return null;
  return (
    <section aria-label="Feed" className="divide-y divide-line/[0.08] pb-2">
      {posts.map((p) => (
        <article key={p.id} aria-labelledby={`feed-${p.id}`} className="py-5 first:pt-0">
          <PostHeader createdAt={p.createdAt} now={now} ret={returns.falcon} retTitle={returns.basis === "cost" ? "Falcon's return since what was paid" : "Falcon's return since its copy started"} />
          <h2 id={`feed-${p.id}`} className="mt-3 text-fs-16 font-semibold leading-fs-22 text-fore">
            Meet Falcon
          </h2>
          <p className="mt-1.5 text-fs-14 leading-fs-22 text-fore-3">{meetIntro({ total: twin.falcon.value, currency: model.currency, alloc, hidden })}</p>
          <AllocationCard alloc={alloc} twin={twin} currency={model.currency} hidden={hidden} surface={surface} />
        </article>
      ))}
    </section>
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
