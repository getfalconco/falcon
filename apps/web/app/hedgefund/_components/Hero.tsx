"use client";

import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
import type { FundView } from "@/lib/fund/server";
import { HEADING, MONO, dayLabel, money, nyDateTime, nyTime, points, signedPct } from "./format";
import PerformanceChart from "./PerformanceChart";

// The login's orange "Silk" shader, as on the home page; its base colour sits under the canvas.
const SilkBackground = dynamic(() => import("@/components/ui/silk-shader").then((m) => m.ShaderBackground), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-[#160b0b]" aria-hidden />,
});

const MARKET: Record<string, string> = { open: "Market open", pre: "Pre-market", after: "After hours", closed: "Market closed" };

function untilText(ms: number, now: number): string {
  const m = Math.max(0, Math.round((ms - now) / 60_000));
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `in ${h} h ${m % 60} min`;
  return `in ${Math.round(h / 24)} days`;
}

export default function Hero({ view, now }: { view: FundView; now: number }) {
  const reduced = useReducedMotion() ?? false;
  const p = view.performance;
  const working = view.agents.filter((a) => a.status === "working");
  const nyClock = nyTime(now);
  const closes = p.series.filter((s) => s.kind === "close").length;
  return (
    <header>
      <p className="text-[12px] uppercase tracking-[0.08em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
        Falcon Fund, a paper-money experiment
      </p>
      <div className="mt-4 grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:items-end">
        <h1 className="text-[38px] leading-[1.08] tracking-[-0.01em] text-[#111] sm:text-[54px]" style={{ fontFamily: HEADING }}>
          Can twenty-one AI agents run a hedge fund and beat the S&amp;P 500?
        </h1>
        <p className="max-w-xl text-[16px] leading-relaxed text-[#555]">
          Falcon Fund is an investment office staffed by language model agents: analysts, a quant, a strategist, a portfolio manager, risk, trading, operations, compliance and an investment committee. They trade{" "}
          {money(view.fund.capital)} of paper money on live prices. Everything they read, think, say and decide is published below, and every number is computed by code.
        </p>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-[#555]" aria-live="polite">
        <span className="inline-flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${view.market.state === "open" ? "bg-[#2f9e5b]" : view.market.state === "closed" ? "bg-[#c4c4c4]" : "bg-[#d9a400]"}`} aria-hidden />
          {MARKET[view.market.state]}, {nyClock} New York
        </span>
        <span>{working.length ? `${working.map((a) => a.name).join(", ")} ${working.length === 1 ? "is" : "are"} working` : "No agent is working right now"}</span>
        <span>
          Next at {nyTime(view.next.atMs)}: {view.next.label.replace(/^[^:]+:\s*/, "")}
          {view.next.day !== view.market.nyDay ? ` on ${dayLabel(view.next.day)}` : ""} ({untilText(view.next.atMs, now)})
        </span>
      </div>

      <div className="relative mt-8 overflow-hidden rounded-xl bg-[#160b0b]">
        <SilkBackground className="absolute inset-0" paused={reduced} />
        <div className="relative z-10 grid gap-6 p-5 sm:p-8 lg:grid-cols-[300px_1fr] lg:gap-10 lg:p-10">
          <div className="flex flex-col justify-between gap-6 rounded-lg bg-black/35 p-5 text-white backdrop-blur-md sm:p-6">
            <div>
              <p className="text-[11px] uppercase tracking-[0.08em] text-white/60" style={{ fontFamily: MONO }}>
                Since inception{view.fund.inceptionDay ? `, ${dayLabel(view.fund.inceptionDay)}` : ""}
              </p>
              <dl className="mt-4 space-y-4">
                <div>
                  <dt className="text-[13px] text-white/70">Falcon Fund</dt>
                  <dd className="text-[34px] leading-none tabular-nums" style={{ fontFamily: HEADING }}>
                    {signedPct(p.fundReturn)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-white/70">S&amp;P 500 (SPY)</dt>
                  <dd className="text-[34px] leading-none tabular-nums" style={{ fontFamily: HEADING }}>
                    {signedPct(p.spyReturn)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-white/70">Difference</dt>
                  <dd className="text-[22px] leading-none tabular-nums">{points(p.difference)}</dd>
                </div>
              </dl>
            </div>
            <div className="space-y-1 text-[12px] text-white/65">
              <p>
                Value {money(p.nav)}
                {p.navAt ? `, ${nyDateTime(p.navAt)} New York` : ""}
              </p>
              <p>{closes ? `${closes} close${closes === 1 ? "" : "s"} recorded` : "First valuation at today's close"}</p>
            </div>
          </div>
          <div className="min-h-[260px] rounded-lg bg-black/25 p-4 backdrop-blur-md sm:p-6">
            <PerformanceChart series={p.series} />
          </div>
        </div>
      </div>
      {view.source === "empty" ? (
        <p className="mt-4 text-[13px] text-[#8a8a8a]">The fund has not started yet. Its first trading day will appear here.</p>
      ) : null}
    </header>
  );
}
