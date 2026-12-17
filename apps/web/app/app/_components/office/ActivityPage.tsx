"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Alert02Icon, ArrowLeft01Icon, ArrowRight01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ICON_STROKE } from "@/components/ui/field-styles";
import type { FundView } from "@/lib/fund/server";
import {
  OWNER_COLOR,
  OWNER_NAME,
  dayAlert,
  dayBreakdown,
  dayGraph,
  daySteps,
  daysOf,
  layout,
  type Filter,
  type Owner,
  type Placed,
  type Tone,
} from "./activity-data";

/**
 * The Office's Activity page: one fund day as a graph of who handed what to
 * whom (news to analysts to Quant to the PM to Risk, Compliance and Trading),
 * the item that most needs a look, the day's counts and every step in order.
 * Reads the fund's stored state from GET /api/hedgefund (the same public
 * FundView the /hedgefund page shows); never writes, never calls a model.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-iris/40";

const TONE: Record<Tone, string> = {
  up: "bg-up/[0.1] text-up",
  down: "bg-down/[0.1] text-down",
  warn: "bg-warn/[0.12] text-warn",
  caution: "bg-caution/[0.14] text-caution",
  quiet: "bg-line/[0.06] text-fore-3",
};

const TZ = "America/New_York";
const timeEt = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const usd = (n: number) => `$${n.toFixed(2)}`;

const MARKET: Record<FundView["market"]["state"], string> = { open: "Market open", pre: "Pre-market", after: "After hours", closed: "Market closed" };

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All steps" },
  { id: "trades", label: "Trades" },
  { id: "wakes", label: "Wake-ups" },
];

function useFundView(): { view: FundView | null; error: boolean; retry: () => void } {
  const [view, setView] = useState<FundView | null>(null);
  const [error, setError] = useState(false);
  const version = useRef<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/hedgefund", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const v = (await res.json()) as FundView;
      version.current = v.version;
      setView(v);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    void load();
    // A cheap version check each minute while the tab is visible; the full state is fetched only when it changed.
    const id = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/hedgefund?v=1", { cache: "no-store" });
        if (!res.ok) return;
        const { version: v } = (await res.json()) as { version: string };
        if (v !== version.current) void load();
      } catch {
        // Offline for a moment: the next check tries again.
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [load]);
  return { view, error, retry: () => void load() };
}

export function ActivityPage() {
  const { view, error, retry } = useFundView();
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<string | null>(null);

  const days = useMemo(() => {
    if (!view) return [];
    const list = daysOf(view);
    return list.includes(view.market.nyDay) ? list : [view.market.nyDay, ...list].sort().reverse();
  }, [view]);
  const day = picked && days.includes(picked) ? picked : days[0] ?? null;

  if (!view || !day) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-8 text-fs-13 text-quiet">
        {error ? (
          <span className="flex items-center gap-3">
            Could not load the fund&apos;s records.
            <button type="button" onClick={retry} className={`rounded-md bg-line/[0.06] px-2.5 py-1 text-fs-12 font-medium text-fore hover:bg-line/[0.1] ${FOCUS}`}>
              Try again
            </button>
          </span>
        ) : (
          "Loading activity"
        )}
      </div>
    );
  }

  const i = days.indexOf(day);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-4 px-6 pb-8 pt-6">
        <Header view={view} day={day} filter={filter} onFilter={setFilter} older={days[i + 1] ?? null} newer={i > 0 ? days[i - 1]! : null} onDay={setPicked} />
        <Body view={view} day={day} filter={filter} />
      </div>
    </div>
  );
}

function Header({ view, day, filter, onFilter, older, newer, onDay }: { view: FundView; day: string; filter: Filter; onFilter: (f: Filter) => void; older: string | null; newer: string | null; onDay: (d: string) => void }) {
  const runs = view.runs.filter((r) => r.day === day).length;
  const today = day === view.market.nyDay;
  return (
    <header className="flex flex-col gap-3">
      <div>
        <h1 className="text-fs-22 font-semibold tracking-[-0.01em] text-fore">Activity</h1>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-fs-12.5 text-quiet">
          <span>Updated {timeEt(view.generatedAt)} ET</span>
          <span>Session {dayLabel(day)}</span>
          {today ? <span>{MARKET[view.market.state]}</span> : null}
          <span>
            {runs} {runs === 1 ? "run" : "runs"}
          </span>
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Show" className="flex rounded-lg bg-line/[0.05] p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => onFilter(f.id)}
              className={`h-7 rounded-md px-3 text-fs-12.5 font-medium transition-colors ${FOCUS} ${filter === f.id ? "bg-surface text-fore shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-quiet hover:text-fore"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 text-fs-12.5">
          <DayButton label="Earlier day" disabled={!older} onClick={() => older && onDay(older)} icon={ArrowLeft01Icon} />
          <span className="min-w-[96px] text-center font-medium tabular-nums text-fore-3">{today ? "Today" : dayLabel(day)}</span>
          <DayButton label="Later day" disabled={!newer} onClick={() => newer && onDay(newer)} icon={ArrowRight01Icon} />
        </div>
      </div>
    </header>
  );
}

function DayButton({ label, disabled, onClick, icon }: { label: string; disabled: boolean; onClick: () => void; icon: typeof ArrowLeft01Icon }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-7 items-center justify-center rounded-md text-quiet transition-colors enabled:hover:bg-line/[0.06] enabled:hover:text-fore disabled:opacity-35 ${FOCUS}`}
    >
      <HugeiconsIcon icon={icon} size={15} strokeWidth={ICON_STROKE} color="currentColor" aria-hidden />
    </button>
  );
}

function Card({ title, sub, right, children, className = "" }: { title: string; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-w-0 flex-col rounded-xl border border-line/[0.08] bg-surface ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pb-3 pt-3.5">
        <div className="min-w-0">
          <h2 className="text-fs-14 font-semibold text-fore">{title}</h2>
          {sub ? <p className="mt-0.5 text-fs-12 text-quiet">{sub}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function Chip({ text, tone, className = "", solid = false }: { text: string; tone: Tone; className?: string; solid?: boolean }) {
  const chip = <span className={`inline-flex h-5 items-center whitespace-nowrap rounded-full px-2 text-fs-11 font-medium ${TONE[tone]} ${className}`}>{text}</span>;
  // On the graph a chip covers lines and the dotted grid, so it gets the card's own color under its tint.
  return solid ? <span className="rounded-full bg-surface">{chip}</span> : chip;
}

function DeptChip({ owner }: { owner: Owner }) {
  const c = OWNER_COLOR[owner];
  return (
    <span className="inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-fs-11 font-medium text-fore-3" style={{ background: `${c}1a` }}>
      <span aria-hidden className="size-1.5 rounded-full" style={{ background: c }} />
      {OWNER_NAME[owner]}
    </span>
  );
}

function Body({ view, day, filter }: { view: FundView; day: string; filter: Filter }) {
  const graph = useMemo(() => dayGraph(view, day, filter), [view, day, filter]);
  const shown = useMemo(() => new Set(graph.nodes.map((n) => n.id)), [graph]);
  const steps = useMemo(() => daySteps(view, day, filter, shown), [view, day, filter, shown]);
  const alert = useMemo(() => dayAlert(view, day), [view, day]);
  const counts = useMemo(() => dayBreakdown(view, day), [view, day]);
  const empty = !view.runs.some((r) => r.day === day) && !view.docs.some((d) => d.day === day);
  const owners = [...new Set(graph.nodes.map((n) => n.owner))];

  return (
    <>
      <div className="grid gap-4 min-[1760px]:grid-cols-[minmax(0,1fr)_320px]">
        <Card
          title="Department flow"
          sub={empty ? "Nothing ran this day." : "Each card is a record of the day. Lines run from the record it was built on; chips show how it came out."}
          right={owners.length ? <Legend owners={owners} /> : null}
        >
          {graph.nodes.length ? <Flow nodes={graph.nodes} edges={graph.edges} /> : <Empty day={day} filter={filter} today={day === view.market.nyDay} empty={empty} />}
        </Card>
        <div className="grid content-start items-start gap-4 md:grid-cols-2 min-[1760px]:grid-cols-1">
          <AlertCard alert={alert} />
          <BreakdownCard b={counts} />
        </div>
      </div>
      <Card title="Steps" sub={steps.length ? `${steps.length} ${steps.length === 1 ? "run" : "runs"} in the order they started, times in ET.` : undefined}>
        {steps.length ? <StepsTable rows={steps} /> : <p className="px-4 pb-4 text-fs-12.5 text-quiet">No runs to show.</p>}
      </Card>
    </>
  );
}

function Legend({ owners }: { owners: Owner[] }) {
  return (
    <ul className="flex max-w-[560px] flex-wrap justify-end gap-x-3.5 gap-y-1 text-fs-11.5 text-quiet">
      {owners.map((o) => (
        <li key={o} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full" style={{ background: OWNER_COLOR[o] }} />
          {OWNER_NAME[o]}
        </li>
      ))}
    </ul>
  );
}

function Empty({ day, filter, today, empty }: { day: string; filter: Filter; today: boolean; empty: boolean }) {
  const text = empty
    ? today
      ? "No runs yet today. The desk's first step is the 8:30 AM ET data pack on a trading day."
      : `No runs on ${dayLabel(day)}.`
    : filter === "trades"
      ? "No trades filled this day."
      : "No wake-up led to a record this day.";
  return (
    <div className="mx-4 mb-4 flex h-[240px] items-center justify-center rounded-lg bg-[radial-gradient(rgb(var(--f-line)/0.1)_1px,transparent_1px)] [background-size:16px_16px]">
      <p className="max-w-[360px] rounded-lg bg-surface px-4 py-3 text-center text-fs-12.5 text-quiet">{text}</p>
    </div>
  );
}

const NODE_H = 56;
const GAP_Y = 22;
const PAD = 16;

function Flow({ nodes, edges }: { nodes: Parameters<typeof layout>[0]["nodes"]; edges: Parameters<typeof layout>[0]["edges"] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const cols = new Set(nodes.map((n) => n.col)).size;
  const gapX = width >= 1100 ? 48 : 34;
  // Cards share the width; below 108px each the graph scrolls sideways instead of squeezing the titles.
  const nodeW = Math.max(108, Math.min(220, Math.floor((width - PAD * 2 - gapX * (cols - 1)) / Math.max(1, cols))));
  const placed = useMemo(() => layout({ nodes, edges }, { w: nodeW, h: NODE_H, gapX, gapY: GAP_Y, pad: PAD }), [nodes, edges, nodeW, gapX]);
  const at = new Map(placed.nodes.map((n) => [n.id, n]));
  // Outcome chips sit on the top edge of the card the lines run into, one per outcome ("2 approved" when two lines say the same).
  const badges = useMemo(() => {
    const out = new Map<string, { text: string; tone: Tone }[]>();
    const tally = new Map<string, Map<string, { tone: Tone; n: number }>>();
    for (const e of edges) {
      if (!e.chip) continue;
      const m = tally.get(e.to) ?? new Map<string, { tone: Tone; n: number }>();
      const cur = m.get(e.chip.text);
      m.set(e.chip.text, { tone: e.chip.tone, n: (cur?.n ?? 0) + 1 });
      tally.set(e.to, m);
    }
    for (const [id, m] of tally) out.set(id, [...m].map(([text, { tone, n }]) => ({ text: n > 1 ? `${n} ${text.toLowerCase()}` : text, tone })));
    return out;
  }, [edges]);
  const [hover, setHover] = useState<string | null>(null);
  const lit = (e: { from: string; to: string }) => !hover || e.from === hover || e.to === hover;

  return (
    <div ref={box} className="mx-3 mb-3 overflow-x-auto rounded-lg bg-[radial-gradient(rgb(var(--f-line)/0.1)_1px,transparent_1px)] [background-size:16px_16px]">
      {width ? (
        <div className="relative" style={{ width: placed.width, height: placed.height + 22 }}>
          {placed.columns.map((c) => (
            <span key={c.label} className="absolute top-2 text-fs-10.5 font-medium uppercase tracking-[0.06em] text-quiet-2" style={{ left: c.x + 2 }}>
              {c.label}
            </span>
          ))}
          <svg className="pointer-events-none absolute left-0 top-[22px]" width={placed.width} height={placed.height} aria-hidden>
            {edges.map((e) => {
              const a = at.get(e.from);
              const b = at.get(e.to);
              if (!a || !b) return null;
              const x1 = a.x + nodeW;
              const y1 = a.y + NODE_H / 2;
              const x2 = b.x;
              const y2 = b.y + NODE_H / 2;
              const dx = Math.max(24, (x2 - x1) / 2);
              const on = lit(e);
              return (
                <path
                  key={`${e.from}>${e.to}`}
                  d={`M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`}
                  fill="none"
                  stroke={e.context ? "rgb(var(--f-line))" : OWNER_COLOR[a.owner]}
                  strokeOpacity={e.context ? (on ? 0.14 : 0.05) : on ? 0.55 : 0.12}
                  strokeWidth={e.context ? 1 : 1.5}
                  strokeDasharray={e.context ? "3 4" : undefined}
                  className="transition-[stroke-opacity] duration-150"
                />
              );
            })}
          </svg>
          <div className="absolute inset-x-0 bottom-0 top-[22px]">
            {placed.nodes.map((n) => (
              <Node key={n.id} n={n} w={nodeW} badges={badges.get(n.id) ?? []} dim={Boolean(hover) && hover !== n.id && !edges.some((e) => (e.from === hover && e.to === n.id) || (e.to === hover && e.from === n.id))} onHover={setHover} />
            ))}
          </div>
        </div>
      ) : (
        <div style={{ height: 240 }} />
      )}
    </div>
  );
}

function Node({ n, w, badges, dim, onHover }: { n: Placed; w: number; badges: { text: string; tone: Tone }[]; dim: boolean; onHover: (id: string | null) => void }) {
  const c = OWNER_COLOR[n.owner];
  const style: CSSProperties = { left: n.x, top: n.y, width: w, height: NODE_H, borderColor: `${c}40`, background: `linear-gradient(${c}12, ${c}12), rgb(var(--f-surface))` };
  return (
    <div
      tabIndex={0}
      title={`${n.full}\n${timeEt(n.at)} ET`}
      onMouseEnter={() => onHover(n.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(n.id)}
      onBlur={() => onHover(null)}
      className={`absolute flex flex-col justify-center gap-0.5 rounded-lg border px-2.5 pt-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-opacity duration-150 ${FOCUS} ${dim ? "opacity-40" : "opacity-100"}`}
      style={style}
    >
      {badges.length ? (
        <span className="absolute -top-2 left-2 flex gap-1">
          {badges.map((b) => (
            <Chip key={b.text} text={b.text} tone={b.tone} className="!h-4 !px-1.5 !text-fs-10 ring-2 ring-surface" solid />
          ))}
        </span>
      ) : null}
      <span className="truncate text-fs-12 font-medium leading-fs-16 text-fore">{n.title}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-fs-10.5 leading-fs-14 text-quiet">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: c }} />
        <span className="shrink-0">{OWNER_NAME[n.owner]}</span>
        <span className="truncate text-quiet-2">{n.who}</span>
      </span>
    </div>
  );
}

function AlertCard({ alert }: { alert: ReturnType<typeof dayAlert> }) {
  if (!alert) {
    return (
      <section className="flex gap-3 rounded-xl border border-line/[0.08] bg-surface p-4">
        <span className="mt-0.5 text-up">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={18} strokeWidth={ICON_STROKE} color="currentColor" aria-hidden />
        </span>
        <div>
          <h2 className="text-fs-13.5 font-semibold text-fore">Nothing to flag</h2>
          <p className="mt-1 text-fs-12.5 leading-fs-18 text-quiet">No cap skip, compliance flag, Risk rejection or trade this day.</p>
        </div>
      </section>
    );
  }
  const accent = alert.tone === "down" ? "text-down" : alert.tone === "warn" ? "text-warn" : "text-fore-3";
  const ring = alert.tone === "down" ? "border-down/25 bg-down/[0.04]" : alert.tone === "warn" ? "border-warn/25 bg-warn/[0.05]" : "border-line/[0.08] bg-surface";
  return (
    <section className={`flex gap-3 rounded-xl border p-4 ${ring}`}>
      <span className={`mt-0.5 ${accent}`}>
        <HugeiconsIcon icon={alert.tone === "quiet" ? CheckmarkCircle02Icon : Alert02Icon} size={18} strokeWidth={ICON_STROKE} color="currentColor" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className={`text-fs-11 font-medium uppercase tracking-[0.06em] ${accent}`}>Needs a look</p>
        <h2 className="mt-1 text-fs-13.5 font-semibold leading-fs-19 text-fore">{alert.title}</h2>
        {alert.body ? <p className="mt-1.5 line-clamp-5 text-fs-12.5 leading-fs-18 text-fore-3">{alert.body}</p> : null}
        <p className="mt-2 text-fs-11.5 text-quiet">{timeEt(alert.at)} ET</p>
      </div>
    </section>
  );
}

function BreakdownCard({ b }: { b: ReturnType<typeof dayBreakdown> }) {
  const most = Math.max(1, ...b.runsByDept.map((r) => r.runs));
  const share = b.capUsd > 0 ? Math.min(1, b.spendUsd / b.capUsd) : 0;
  const stats: [string, number][] = [
    ["Ideas", b.ideas],
    ["Tests", b.tests],
    ["Proposals", b.proposals],
    ["Approved", b.approved],
    ["Rejected", b.rejected],
    ["Fills", b.fills],
  ];
  return (
    <section className="rounded-xl border border-line/[0.08] bg-surface p-4">
      <h2 className="text-fs-14 font-semibold text-fore">Breakdown</h2>
      <div className="mt-3">
        <div className="flex items-baseline justify-between text-fs-12">
          <span className="text-quiet">Model spend</span>
          <span className="tabular-nums text-fore">
            {usd(b.spendUsd)} <span className="text-quiet">of {usd(b.capUsd)} cap</span>
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line/[0.07]">
          <div className={`h-full rounded-full ${share >= 1 ? "bg-down" : share > 0.8 ? "bg-warn" : "bg-iris"}`} style={{ width: `${Math.max(share * 100, b.spendUsd > 0 ? 1.5 : 0)}%` }} />
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-lg bg-line/[0.035] px-2.5 py-2">
            <dt className="text-fs-11 text-quiet">{k}</dt>
            <dd className="mt-0.5 text-fs-16 font-semibold tabular-nums text-fore">{v}</dd>
          </div>
        ))}
      </dl>
      <h3 className="mt-4 text-fs-12 font-medium text-quiet">Runs by department{b.skipped ? `, ${b.skipped} skipped` : ""}</h3>
      {b.runsByDept.length ? (
        <ul className="mt-2 flex flex-col gap-1.5">
          {b.runsByDept.map((r) => (
            <li key={r.owner} className="grid grid-cols-[88px_minmax(0,1fr)_20px] items-center gap-2 text-fs-12">
              <span className="truncate text-fore-3">{OWNER_NAME[r.owner]}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-line/[0.05]">
                <span className="block h-full rounded-full" style={{ width: `${(r.runs / most) * 100}%`, background: OWNER_COLOR[r.owner] }} />
              </span>
              <span className="text-right tabular-nums text-fore">{r.runs}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-fs-12 text-quiet">No runs.</p>
      )}
    </section>
  );
}

function StepsTable({ rows }: { rows: ReturnType<typeof daySteps> }) {
  return (
    <div className="overflow-x-auto px-4 pb-3">
      <table className="w-full min-w-[720px] border-collapse text-left text-fs-12.5">
        <thead>
          <tr className="border-b border-line/[0.08] text-fs-11.5 text-quiet">
            <th className="w-[84px] py-2 pr-3 font-medium">Time ET</th>
            <th className="w-[128px] py-2 pr-3 font-medium">Department</th>
            <th className="w-[132px] py-2 pr-3 font-medium">Agent</th>
            <th className="py-2 pr-3 font-medium">Item</th>
            <th className="w-[120px] py-2 font-medium">Outcome</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-line/[0.05] last:border-0">
              <td className="py-2 pr-3 tabular-nums text-quiet">{timeEt(r.at)}</td>
              <td className="py-2 pr-3">
                <DeptChip owner={r.owner} />
              </td>
              <td className="truncate py-2 pr-3 text-fore-3">{r.agent}</td>
              <td className="max-w-0 py-2 pr-3">
                <span className="block truncate text-fore" title={r.item}>
                  {r.item}
                </span>
              </td>
              <td className="py-2">
                <Chip text={r.outcome.text} tone={r.outcome.tone} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
