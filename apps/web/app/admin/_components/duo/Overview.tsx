"use client";

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowRight, ChevronDown, ChevronRight, Play } from "lucide-react";
import { pctWord, type DuoRun } from "@/lib/admin/duo/shared";
import { DOC_KIND_LABEL, EFFORT_LABEL, MODEL_LABEL, WEEKDAYS } from "./fields";
import { scheduleSentence } from "./Sections";
import { DARK_BUTTON, HAIR, INPUT, MONO, OnOff, Pill, SectionHead, Select, useEditor, type SectionId } from "./ui";

const fmtUsd = (n: number) => (n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`);
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
};
const modelShort = (m: string) => (MODEL_LABEL[m] ?? m).replace("Claude ", "");

/* ------------------------------------------------------------------ diagram */

function Box({
  title,
  on,
  onLabel,
  offLabel,
  lines,
  onClick,
  accent,
  className = "",
}: {
  title: string;
  on?: boolean;
  onLabel?: string;
  offLabel?: string;
  lines: ReactNode[];
  onClick: () => void;
  accent?: "agent" | "code";
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex min-w-0 flex-col rounded-xl border bg-surface px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-line/[0.28] focus-visible:ring-2 focus-visible:ring-line/20 ${
        on === false ? "border-dashed border-line/[0.16] opacity-70" : "border-line/[0.12]"
      } ${className}`}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {accent ? <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${accent === "agent" ? "bg-[#c96442]" : "bg-[#5b7fa6]"}`} /> : null}
          <span className="truncate text-fs-13 font-medium text-fore">{title}</span>
        </span>
        {on !== undefined ? <OnOff on={on} onLabel={onLabel} offLabel={offLabel} /> : null}
      </div>
      <ul className="mt-1.5 flex flex-col gap-0.5">
        {lines.map((l, i) => (
          <li key={i} className="text-fs-11.5 leading-snug text-quiet">
            {l}
          </li>
        ))}
      </ul>
      <span className="mt-2 text-fs-11 text-faint group-hover:text-quiet">Edit</span>
    </button>
  );
}

const Arrow = ({ down }: { down?: boolean }) =>
  down ? (
    <div className="flex justify-center py-1 text-faint">
      <ArrowDown width={16} height={16} strokeWidth={1.5} aria-hidden />
    </div>
  ) : (
    <div className="flex items-center justify-center px-1 text-faint">
      <ArrowRight width={16} height={16} strokeWidth={1.5} aria-hidden />
    </div>
  );

function Diagram() {
  const { draft: c, data, go } = useEditor();
  const s = c.schedule;
  const master = c.switches.master;
  const on = master === "env" ? data.envTwinOn : master === "on";
  const decisionOn = c.switches.eventRounds || c.switches.weeklyReview;
  const nav = (id: SectionId, anchor?: string) => () => go(id, anchor);
  return (
    <div className="px-6 py-5">
      <div className="flex items-center gap-4 text-fs-11.5 text-faint">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#c96442]" /> Model call
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#5b7fa6]" /> Code
        </span>
        <span>Dashed: switched off. Click a box to edit it.</span>
      </div>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_24px_minmax(0,0.9fr)_24px_minmax(0,1.15fr)_24px_minmax(0,1fr)] items-stretch">
        <Box
          title="Triggers"
          on={c.switches.builds || decisionOn}
          onClick={nav("schedule")}
          lines={[
            <>Build: {c.switches.builds ? `${s.buildStart} to close minus ${s.endBeforeCloseMin} min` : "off"}</>,
            <>Review: {c.switches.weeklyReview ? (s.reviewWeekdays.length ? `${s.reviewWeekdays.map((d) => WEEKDAYS[d]!.slice(0, 3)).join(", ")} from ${s.reviewStart}` : "no day set") : "off"}</>,
            <>Events: {c.switches.eventRounds ? s.eventTriggerKinds.map((k) => DOC_KIND_LABEL[k] ?? k).join(", ") || "no kinds" : "off"}</>,
            <>Schedules env: {data.envSchedulesOn ? "on" : "off"}</>,
          ]}
        />
        <Arrow />
        <Box
          title="Duo on?"
          on={on}
          onClick={nav("switches")}
          accent="code"
          lines={[<>Master: {master === "env" ? "follow OFFICE_TWIN" : master}</>, <>OFFICE_TWIN: {data.envTwinOn ? "on" : "off"}</>, <>Book started, not paused</>, <>One round a book a day</>]}
        />
        <Arrow />
        <div className="flex min-w-0 flex-col gap-2">
          <Box
            title="Build round"
            accent="agent"
            on={c.switches.builds}
            onClick={nav("agents", "agent-build")}
            lines={[
              <>
                {modelShort(c.agents.build.model)}, effort {EFFORT_LABEL[c.agents.build.effort]?.toLowerCase()}, {c.agents.build.maxTokens.toLocaleString("en-US")} tokens
              </>,
              <>
                {c.limits.buildMinNames} to {c.limits.buildMaxNames} names from {c.candidates.buildStocks} stocks and {c.candidates.coreFunds.length} funds
              </>,
              <>Once per book, while not built</>,
            ]}
          />
          <Box
            title="Decision round"
            accent="agent"
            on={decisionOn}
            onClick={nav("agents", "agent-decision")}
            lines={[
              <>
                {modelShort(c.agents.decision.model)}, effort {EFFORT_LABEL[c.agents.decision.effort]?.toLowerCase()}, {c.agents.decision.maxTokens.toLocaleString("en-US")} tokens
              </>,
              <>
                Event or weekly review, {c.candidates.roundStocks} stock candidates
              </>,
              <>New buys: {c.switches.newBuys ? "allowed" : "held names only"}</>,
            ]}
          />
        </div>
        <Arrow />
        <Box
          title="Code sizing and clipping"
          accent="code"
          onClick={nav("limits")}
          lines={[
            <>
              Position {pctWord(c.limits.maxPositionPct)}, sector {pctWord(c.limits.maxSectorPct)}
            </>,
            <>
              {c.limits.tradesPerDay} trades a day, {c.limits.tradesPerWeek} a week
            </>,
            <>
              Sizes {pctWord(c.sizing.decision.small)} / {pctWord(c.sizing.decision.medium)} / {pctWord(c.sizing.decision.large)}
            </>,
            <>
              Risk band {pctWord(c.style.riskBand)}, blend {c.switches.styleBlend ? "on" : "off"}, in rounds {c.switches.riskBandInRounds ? "on" : "off"}
            </>,
            <>Thesis names kept: {c.switches.keepThesisNames ? "yes" : "no"}</>,
          ]}
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_24px_minmax(0,0.9fr)_24px_minmax(0,1.15fr)_24px_minmax(0,1fr)]">
        <div className="col-start-7">
          <Arrow down />
        </div>
      </div>
      <div className={`rounded-xl border border-dashed ${HAIR} bg-line/[0.015] p-3`}>
        <div className="mb-2 text-fs-11.5 font-medium text-quiet">Per order, in a fill step</div>
        <div className="grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)_24px_minmax(0,1fr)_24px_minmax(0,1fr)_24px_minmax(0,1fr)] items-stretch">
          <Box title="Quote check" accent="code" onClick={nav("execution")} lines={[<>Fresh quote, at most {c.execution.maxQuoteAgeMin} min old</>, <>{c.execution.fillMinMs / 1000} s left to start an order</>]} />
          <Arrow />
          <Box title="Trade document" accent="code" onClick={nav("prompts")} lines={[<>Reason as the model wrote it, figures as facts</>, <>On paper, not advice</>]} />
          <Arrow />
          <Box
            title="Compliance"
            accent={c.switches.compliance === "model" ? "agent" : "code"}
            onClick={nav("agents", "agent-compliance")}
            lines={c.switches.compliance === "model" ? [<>Code checks, then {modelShort(c.agents.compliance.model)}</>, <>Effort {EFFORT_LABEL[c.agents.compliance.effort]?.toLowerCase()}</>] : [<>Code checks only</>, <>No model call</>]}
          />
          <Arrow />
          <Box
            title="Paper fill"
            accent="code"
            onClick={nav("limits")}
            lines={[
              <>Immutable twin_trades row</>,
              <>
                Smallest {pctWord(c.limits.minTradePct)} or ${c.limits.minTradeUsd}
              </>,
              <>Build: at most {c.limits.buildMaxFills} fills</>,
            ]}
          />
          <Arrow />
          <Box title="Feed post" accent="code" on={c.switches.feedPosts} onClick={nav("copy")} lines={[<>One per trade, one for the build</>, <>Title: {c.copy.buildPostTitle.replace(/\{\{\s*duo\s*\}\}/g, c.copy.displayName)}</>]} />
        </div>
      </div>
      <p className="mt-3 text-fs-12.5 leading-relaxed text-quiet">{scheduleSentence(c)}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ status */

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="text-fs-12.5 text-quiet">{label}</div>
      <div className="mt-2 truncate text-fs-28 font-medium tabular-nums tracking-[-0.02em] text-fore">{value}</div>
      <div className="mt-1 truncate text-fs-12 text-faint" title={sub}>
        {sub}
      </div>
    </div>
  );
}

function Tiles() {
  const { data } = useEditor();
  const s = data.status;
  const b = s.books;
  const j7 = s.jobs7d ?? {};
  const dash = "n/a";
  return (
    <div
      className={`grid grid-cols-2 border-b ${HAIR} xl:grid-cols-4 [&>*]:border-line/[0.08] [&>*:nth-child(odd)]:border-r [&>*:nth-child(-n+2)]:border-b xl:[&>*:nth-child(-n+2)]:border-b-0 xl:[&>*:not(:last-child)]:border-r`}
    >
      <Tile label="Books on" value={b ? String(b.on) : dash} sub={b ? `${b.paused} paused, ${b.off} not started, ${b.archived} archived` : "Not available"} />
      <Tile label="Built" value={b ? String(b.built) : dash} sub={b ? `${b.waitingBuild} started and waiting for the build` : "Not available"} />
      <Tile
        label="Twin jobs now"
        value={s.jobsLive ? `${s.jobsLive.queued + s.jobsLive.running}` : dash}
        sub={s.jobsLive ? `${s.jobsLive.queued} queued, ${s.jobsLive.running} running; 7 days: ${j7.done ?? 0} done, ${(j7.failed ?? 0) + (j7.failed_no_credit ?? 0)} failed, ${j7.refused ?? 0} refused` : "Not available"}
      />
      <Tile
        label="Spend today"
        value={s.spend ? fmtUsd(s.spend.todayUsd + s.spend.complianceTodayUsd) : dash}
        sub={s.spend ? `7 days ${fmtUsd(s.spend.weekUsd + s.spend.complianceWeekUsd)}; compliance ${fmtUsd(s.spend.complianceTodayUsd)} today` : "Not available"}
      />
    </div>
  );
}

const STATUS_TONE: Record<string, "green" | "red" | "muted" | "warm" | "blue"> = { ok: "green", failed: "red", no_credit: "red", skipped: "muted", running: "blue" };

function RunRow({ r }: { r: DuoRun }) {
  const [open, setOpen] = useState(false);
  const has = r.notes.length > 0 || !!r.error;
  return (
    <>
      <tr className={`border-b ${HAIR} last:border-b-0 ${has ? "cursor-pointer hover:bg-line/[0.02]" : ""}`} onClick={() => has && setOpen((x) => !x)}>
        <td className="py-2 pl-5 pr-2 text-faint">{has ? open ? <ChevronDown width={14} height={14} aria-hidden /> : <ChevronRight width={14} height={14} aria-hidden /> : null}</td>
        <td className="whitespace-nowrap px-2 py-2 tabular-nums text-fore-2">{fmtTime(r.startedAt)}</td>
        <td className="px-2 py-2">
          <Pill tone={STATUS_TONE[r.status] ?? "muted"}>{r.status}</Pill>
        </td>
        <td className="px-2 py-2 text-fore-2">{r.mode ?? "?"}</td>
        <td className="px-2 py-2 text-quiet">{r.trigger}</td>
        <td className="px-2 py-2 text-quiet">{r.model ? modelShort(r.model) : ""}</td>
        <td className="px-2 py-2 text-right tabular-nums text-quiet">{(r.inputTokens + r.outputTokens).toLocaleString("en-US")}</td>
        <td className="px-2 py-2 text-right tabular-nums text-fore">{fmtUsd(r.costUsd)}</td>
        <td className="px-2 py-2 pr-5 text-faint" style={{ fontFamily: MONO }} title="First 8 characters of a hash of the member's id">
          {r.member ?? ""}
        </td>
      </tr>
      {open ? (
        <tr className={`border-b ${HAIR} bg-line/[0.015]`}>
          <td />
          <td colSpan={8} className="px-2 py-2 pr-5">
            {r.error ? <div className="mb-1 text-fs-12 text-[#c2412d]">Error: {r.error}</div> : null}
            <ul className="flex flex-col gap-0.5">
              {r.notes.map((n, i) => (
                <li key={i} className="text-fs-12 text-fore-2" style={{ fontFamily: MONO }}>
                  {n}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function Runs() {
  const { data } = useEditor();
  const runs = data.status.runs;
  return (
    <div className={`border-b ${HAIR}`}>
      <div className="flex items-baseline justify-between px-5 pt-4">
        <h3 className="text-fs-14 font-medium text-fore">Recent rounds</h3>
        <span className="text-fs-12 text-faint">Last 25 Twin runs; click one with notes to open it</span>
      </div>
      {runs === null ? (
        <div className="px-5 py-4 text-fs-12.5 text-quiet">Not available.</div>
      ) : !runs.length ? (
        <div className="px-5 py-4 text-fs-12.5 text-quiet">No Twin rounds yet.</div>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-fs-12.5">
            <thead>
              <tr className={`border-b ${HAIR} text-left text-fs-11.5 text-faint`}>
                <th className="w-8 pl-5" />
                <th className="px-2 py-1.5 font-normal">Started</th>
                <th className="px-2 py-1.5 font-normal">Status</th>
                <th className="px-2 py-1.5 font-normal">Round</th>
                <th className="px-2 py-1.5 font-normal">Trigger</th>
                <th className="px-2 py-1.5 font-normal">Model</th>
                <th className="px-2 py-1.5 text-right font-normal">Tokens</th>
                <th className="px-2 py-1.5 text-right font-normal">Cost</th>
                <th className="px-2 py-1.5 pr-5 font-normal">Member</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <RunRow key={r.id} r={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Trades() {
  const { data } = useEditor();
  const trades = data.status.trades;
  return (
    <div className={`border-b ${HAIR}`}>
      <div className="flex items-baseline justify-between px-5 pt-4">
        <h3 className="text-fs-14 font-medium text-fore">Recent paper trades</h3>
        <span className="text-fs-12 text-faint">Last 20 fills</span>
      </div>
      {trades === null ? (
        <div className="px-5 py-4 text-fs-12.5 text-quiet">Not available.</div>
      ) : !trades.length ? (
        <div className="px-5 py-4 text-fs-12.5 text-quiet">No paper trades yet.</div>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-fs-12.5">
            <thead>
              <tr className={`border-b ${HAIR} text-left text-fs-11.5 text-faint`}>
                <th className="px-5 py-1.5 font-normal">Day</th>
                <th className="px-2 py-1.5 font-normal">Ticker</th>
                <th className="px-2 py-1.5 font-normal">Side</th>
                <th className="px-2 py-1.5 text-right font-normal">Notional</th>
                <th className="px-2 py-1.5 font-normal">Round</th>
                <th className="px-2 py-1.5 pr-5 font-normal">Member</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t, i) => (
                <tr key={`${t.at}-${t.ticker}-${i}`} className={`border-b ${HAIR} last:border-b-0`}>
                  <td className="px-5 py-1.5 tabular-nums text-fore-2">{t.day}</td>
                  <td className="px-2 py-1.5 font-medium text-fore" style={{ fontFamily: MONO }}>
                    {t.ticker}
                  </td>
                  <td className="px-2 py-1.5">
                    <Pill tone={t.side === "buy" ? "green" : "warm"}>{t.side}</Pill>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-fore">{fmtUsd(t.notional)}</td>
                  <td className="px-2 py-1.5 text-quiet">{t.build ? "build" : "decision"}</td>
                  <td className="px-2 py-1.5 pr-5 text-faint" style={{ fontFamily: MONO }}>
                    {t.member ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RunNow() {
  const { data, readOnly } = useEditor();
  const [userId, setUserId] = useState("");
  const [mode, setMode] = useState("review");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/duo/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: userId.trim(), mode }) });
      const body = (await res.json()) as { outcome?: string; jobId?: string | null; reason?: string | null; ranAs?: string; error?: string };
      if (!res.ok) setMsg({ ok: false, text: body.error ?? `HTTP ${res.status}` });
      else
        setMsg({
          ok: body.outcome !== "refused",
          text: body.outcome === "refused" ? `Refused: ${body.reason}.` : `Job ${body.jobId} ${body.outcome} as a ${body.ranAs} round. It runs when a runner picks it up.`,
        });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="px-5 py-4">
      <h3 className="text-fs-14 font-medium text-fore">Queue a round now</h3>
      <p className="mt-0.5 max-w-[760px] text-fs-12 leading-relaxed text-quiet">
        One twin job for one member, at the top of the queue, with the saved settings. A book that is not built always gets the build; a book that already had its round today ends without a model call. Uses the member&apos;s id from the Users page.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="Member id"
          placeholder="Member id (uuid)"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className={`${INPUT} w-[340px]`}
          style={{ fontFamily: MONO }}
          disabled={readOnly}
        />
        <Select
          label="Round"
          value={mode}
          onChange={setMode}
          width={170}
          disabled={readOnly}
          options={[
            { id: "review", label: "Weekly review" },
            { id: "event", label: "Event round" },
            { id: "build", label: "Build" },
          ]}
        />
        <button type="button" className={DARK_BUTTON} onClick={() => void submit()} disabled={readOnly || busy || !/^[0-9a-f-]{36}$/i.test(userId.trim())}>
          <Play width={13} height={13} strokeWidth={2} aria-hidden />
          {busy ? "Queueing..." : "Queue"}
        </button>
        {!data.effectiveOn ? <span className="text-fs-12 text-[#b25e12]">Duo is off, so the queue would refuse it.</span> : null}
      </div>
      {msg ? <div className={`mt-2 text-fs-12.5 ${msg.ok ? "text-[#1f7a4d]" : "text-[#c2412d]"}`}>{msg.text}</div> : null}
    </div>
  );
}

export function OverviewSection() {
  const { data } = useEditor();
  return (
    <>
      <SectionHead
        title="Overview"
        lead="How a Falcon Duo round runs with the settings in this draft, and what it has been doing. Boxes show the draft; tiles and tables show live numbers from the database."
      />
      <Diagram />
      <div className={`border-t ${HAIR}`}>
        <Tiles />
        <Runs />
        <Trades />
        <RunNow />
        {data.status.errors.length ? (
          <ul className={`border-t ${HAIR} px-5 py-3 text-fs-11.5 text-faint`}>
            {data.status.errors.map((e) => (
              <li key={e.section}>
                {e.section}: {e.message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </>
  );
}

