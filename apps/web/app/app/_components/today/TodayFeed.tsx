"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { ALLOCATION_TOP, allocation, feedPosts, fullTime, meetIntro, relativeTime, roundPct, type Allocation, type AllocationSlice } from "@/lib/today/feed";
import { HIDDEN, money, pctText, tone, weightText } from "@/lib/workspace/positions-view";
import { falconTwin, twinCurves, twinReturns, type Twin } from "@/lib/workspace/twin";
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
 * the allocation inside it is the one bordered embed.
 */

export function TodayFeed({ model }: { model: TodayPositionsModel }) {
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
          <AllocationCard alloc={alloc} twin={twin} currency={model.currency} hidden={hidden} />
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

/**
 * Falcon's mark in a round tile: the text colour's tile with the mark cut in the surface colour, so it follows the
 * theme. The mark fills its whole square but its weight sits left (the tall stroke; centre of mass at 38% across,
 * 48% down), so it is nudged right and a little down to sit optically centred in the circle.
 */
function FalconAvatar() {
  return (
    <span aria-hidden className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fore">
      <span
        className="block h-[18px] w-[18px] bg-surface dark:bg-raised"
        style={{
          transform: "translate(9%, 2%)",
          WebkitMaskImage: "url(/brand/falcon-icon-on-light.png)",
          maskImage: "url(/brand/falcon-icon-on-light.png)",
          WebkitMaskSize: "contain",
          maskSize: "contain",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
        }}
      />
    </span>
  );
}

function PostHeader({ createdAt, now, ret, retTitle }: { createdAt: number | null; now: number; ret: number | null; retTitle: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <FalconAvatar />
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

/** Falcon's return as a small pill in the move's colour: "↗ +11.80%". */
function ReturnBadge({ pct, title }: { pct: number; title: string }) {
  const t = Math.abs(pct) < 0.005 ? "flat" : tone(pct);
  const Arrow = t === "down" ? ArrowDownRight : ArrowUpRight;
  const cls = t === "up" ? "bg-up/10 text-up" : t === "down" ? "bg-down/10 text-down" : "bg-line/[0.06] text-quiet";
  return (
    <span title={title} className={`inline-flex h-5 items-center gap-0.5 rounded-full px-1.5 text-fs-12 font-semibold tabular-nums ${cls}`}>
      {t === "flat" ? null : <Arrow width={12} height={12} strokeWidth={2.5} aria-hidden />}
      {pctText(t === "flat" ? 0 : pct, 2)}
    </span>
  );
}

/* ------------------------------------------------------------------ allocation */

/** The categorical slots in a fixed order, light and dark steps (largest position first). */
const SLOT_STROKE = [
  "stroke-[#257de0] dark:stroke-[#338ced]",
  "stroke-[#f47230] dark:stroke-[#e76624]",
  "stroke-[#00b894] dark:stroke-[#00a888]",
  "stroke-[#f2a600] dark:stroke-[#d28e05]",
  "stroke-[#ee7fac] dark:stroke-[#e24d8b]",
  "stroke-[#008a17] dark:stroke-[#0aac23]",
];
const SLOT_BG = [
  "bg-[#257de0] dark:bg-[#338ced]",
  "bg-[#f47230] dark:bg-[#e76624]",
  "bg-[#00b894] dark:bg-[#00a888]",
  "bg-[#f2a600] dark:bg-[#d28e05]",
  "bg-[#ee7fac] dark:bg-[#e24d8b]",
  "bg-[#008a17] dark:bg-[#0aac23]",
];
/** The rest and cash: neutral grays, cash the lighter. */
const REST = { stroke: "stroke-[#9ca1a9] dark:stroke-[#7d828a]", bg: "bg-[#9ca1a9] dark:bg-[#7d828a]" };
const CASH = { stroke: "stroke-[#d5d8dd] dark:stroke-[#50545b]", bg: "bg-[#d5d8dd] dark:bg-[#50545b]" };

const sliceColor = (s: AllocationSlice) => (s.slot !== null ? { stroke: SLOT_STROKE[s.slot % SLOT_STROKE.length]!, bg: SLOT_BG[s.slot % SLOT_BG.length]! } : s.kind === "cash" ? CASH : REST);
const sliceLabel = (s: AllocationSlice) => (s.kind === "other" ? `Other (${s.count})` : s.label);

/** The donut's centre: the largest positions' share and how many, or the one position's name, or cash. */
function centre(alloc: Allocation): { value: string; label: string } {
  if (!alloc.top.length) return { value: roundPct(alloc.cash), label: "Cash" };
  if (alloc.top.length === 1) return { value: roundPct(alloc.topShare), label: alloc.top[0]!.label };
  return { value: roundPct(alloc.topShare), label: `Top ${Math.min(ALLOCATION_TOP, alloc.top.length)}` };
}

function AllocationCard({ alloc, twin, currency, hidden }: { alloc: Allocation; twin: Twin; currency: string; hidden: boolean }) {
  const mid = centre(alloc);
  return (
    <div className="mt-4 rounded-xl border border-line/[0.08] bg-surface p-4 [container-type:inline-size] dark:bg-raised">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-fs-14 font-semibold text-fore">Allocation</h3>
        <span className="text-fs-14 font-semibold tabular-nums text-fore">{hidden ? HIDDEN : money(twin.falcon.value, currency, { digits: 0 })}</span>
      </div>
      <div className="mt-3 flex flex-col items-center gap-5 [@container(min-width:400px)]:flex-row [@container(min-width:400px)]:items-center">
        <Donut slices={alloc.slices} value={mid.value} label={mid.label} />
        <ul className="w-full min-w-0 flex-1 text-fs-13 leading-fs-20 tabular-nums">
          {alloc.slices.map((s) => {
            const c = sliceColor(s);
            return (
              <li key={s.key} className="flex min-h-[30px] items-center gap-2">
                <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${c.bg}`} />
                {s.holding ? (
                  <PositionLogo row={s.holding} size={16} />
                ) : (
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium text-fore">{sliceLabel(s)}</span>
                <span className="shrink-0 text-fore-3">{weightText(s.weight)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

const SIZE = 148;
const R = 58;
const STROKE = 18;
const C = 2 * Math.PI * R;
/** The surface gap between two segments, in px along the ring. */
const GAP = 2;

function Donut({ slices, value, label }: { slices: AllocationSlice[]; value: string; label: string }) {
  const total = slices.reduce((s, x) => s + x.weight, 0) || 1;
  const gap = slices.length > 1 ? GAP : 0;
  let at = 0;
  return (
    <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Allocation: ${slices.map((s) => `${sliceLabel(s)} ${weightText(s.weight)}`).join(", ")}`} className="block">
        {slices.map((s) => {
          const len = (s.weight / total) * C;
          const seg = Math.max(0.5, len - gap);
          const el = (
            <circle
              key={s.key}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              fill="none"
              strokeWidth={STROKE}
              strokeDasharray={`${seg} ${C - seg}`}
              strokeDashoffset={-at}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              className={`${sliceColor(s).stroke} transition-opacity hover:opacity-80`}
            >
              <title>{`${sliceLabel(s)}: ${weightText(s.weight)}`}</title>
            </circle>
          );
          at += len;
          return el;
        })}
      </svg>
      <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-fs-20 font-semibold leading-fs-28 tabular-nums text-fore">{value}</span>
        <span className="max-w-[84px] truncate text-fs-12 text-quiet">{label}</span>
      </div>
    </div>
  );
}
