"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Minus, ShieldAlert, ShieldCheck } from "lucide-react";
import { authHeaders } from "@/lib/workspace/api-auth";
import { requireSupabase } from "@/lib/supabase";
import { SETUP_RUN_CAP_USD, SHOW_AGENT_THINKING, briefFromHoldings, type PlanItem, type PriorWork, type StartAnswer, type StepResult, type WireEvent } from "@/lib/office-setup/shared";
import type { Fact } from "../../../../../../packages/engine/src/fund/types.ts";
import { useWorkspace } from "../context";
import { GEIST, SERIF } from "../parts";
import { useCalmMotion } from "../lab/motion";
import type { AnalystSetupV1 } from "./AnalystSetup";

/**
 * "Setting up Falcon for you": the screen Start Falcon opens in the setup's
 * place (AnalystSetup.tsx). The member's own office reads their portfolio
 * once, one agent after another in the org chart's order
 * (lib/office-setup/shared.ts). This screen drives the run: one request per
 * agent (/api/office/setup/step), each streaming that agent's thinking,
 * then its answer and Compliance's code checks; the transcript stays in this
 * screen's memory. When the run ends a short summary (the welcome, the cost)
 * is saved as user_metadata.analyst_office_v1 and Go to Today closes it
 * the way the setup did before.
 *
 * Developer mode: SHOW_AGENT_THINKING shows every agent's thinking and
 * answer. Off, the screen lists the departments and their progress only and
 * returns to Today by itself.
 *
 * The preview (no account) starts a free sample run (canned answers, no
 * model); "Run real agents" there starts a real one, capped like any other.
 */

/** The wizard's surfaces (AnalystSetup.tsx PAGE_BG and CARD). */
const PAGE_BG = "bg-[#FAFAF9] dark:bg-surface-3";
const CARD =
  "rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_8px_-4px_rgba(0,0,0,0.06)] dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_4px_8px_-4px_rgba(0,0,0,0.45)]";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/25";
const PRIMARY = `inline-flex h-9 items-center gap-1.5 rounded-lg bg-solid px-4 text-fs-13.5 font-medium text-solid-ink transition-colors hover:bg-solid-hover disabled:pointer-events-none disabled:opacity-60 ${FOCUS}`;
const TEXT_BTN = `inline-flex h-9 items-center rounded-lg px-3 text-fs-13.5 font-medium text-fore-3 transition-colors hover:bg-line/[0.05] hover:text-fore ${FOCUS}`;
const LINK = `rounded text-fs-13.5 font-medium text-fore underline decoration-line/25 underline-offset-[3px] transition-colors hover:decoration-line/60 ${FOCUS}`;

/** The sample run waits this long between agents, so each can be seen (in the browser; the route never waits). */
const SAMPLE_PAUSE_MS = 450;

type Status = "waiting" | "thinking" | "done" | "failed" | "stopped";
type StepView = { status: Status; thinking: string; result?: StepResult; note?: string };
type Phase = "starting" | "running" | "done" | "stopped" | "error";

const usd = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 3 : 2)}`;

/** Reads an NDJSON response line by line. */
async function* events(res: Response): AsyncGenerator<WireEvent> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as WireEvent;
      nl = buf.indexOf("\n");
    }
    if (done) break;
  }
  if (buf.trim()) yield JSON.parse(buf) as WireEvent;
}

async function errorOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? "The office could not be set up right now.";
}

export function FalconSetupRun({ signedIn, setup, onDone }: { signedIn: boolean; setup: AnalystSetupV1; onDone: () => void }) {
  const { holdings } = useWorkspace();
  const calm = useCalmMotion();
  const [mode, setMode] = useState<"sample" | "real">(signedIn ? "real" : "sample");
  const [phase, setPhase] = useState<Phase>("starting");
  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [steps, setSteps] = useState<Record<string, StepView>>({});
  const [active, setActive] = useState<string | null>(null);
  const [spent, setSpent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const runRef = useRef<AbortController | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;
  const holdingsRef = useRef(holdings.data);
  holdingsRef.current = holdings.data;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const patch = (key: string, p: Partial<StepView>) => setSteps((s) => ({ ...s, [key]: { ...(s[key] ?? { status: "waiting", thinking: "" }), ...p } }));
  const append = (key: string, d: string) => setSteps((s) => ({ ...s, [key]: { ...(s[key] ?? { status: "thinking", thinking: "" }), thinking: (s[key]?.thinking ?? "") + d } }));

  const run = useCallback(
    async (mock: boolean) => {
      runRef.current?.abort();
      const ctrl = new AbortController();
      runRef.current = ctrl;
      const { signal } = ctrl;
      setPhase("starting");
      setError(null);
      setSteps({});
      setPlan([]);
      setSpent(0);
      setActive(null);
      const brief = briefFromHoldings(holdingsRef.current, setup.portfolio.accountIds);
      const post = async (path: string, body: unknown) =>
        fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body), signal });
      let welcome = "";
      let ended: "done" | "stopped" = "done";
      let total = 0;
      try {
        const res = await post("/api/office/setup/start", { brief, setup, mock });
        if (!res.ok) throw new Error(await errorOf(res));
        const start = (await res.json()) as StartAnswer;
        let token = start.token;
        setPlan(start.plan);
        setSteps(Object.fromEntries(start.plan.map((p) => [p.key, { status: "waiting", thinking: "" } satisfies StepView])));
        setPhase("running");
        const prior: PriorWork[] = [];
        let marketFacts: Fact[] = [];
        for (const item of start.plan) {
          if (signal.aborted) return;
          setActive(item.key);
          patch(item.key, { status: "thinking" });
          const step = await post("/api/office/setup/step", { token, brief, setup, prior, marketFacts });
          if (!step.ok) throw new Error(await errorOf(step));
          let finished = false;
          for await (const e of events(step)) {
            if (e.t === "thinking") append(item.key, e.d);
            else if (e.t === "done") {
              finished = true;
              token = e.token;
              total = e.spentUsd;
              setSpent(e.spentUsd);
              patch(item.key, { status: "done", result: e.result });
              prior.push({ key: e.result.key, raw: e.result.raw });
              if (e.result.facts?.length) marketFacts = e.result.facts;
              if (item.department === "ir") welcome = e.result.sections.map((x) => x.text ?? "").join("\n").trim();
            } else if (e.t === "failed") {
              finished = true;
              token = e.token;
              total = e.spentUsd;
              setSpent(e.spentUsd);
              patch(item.key, { status: "failed", note: e.note });
            } else if (e.t === "stopped") {
              finished = true;
              ended = "stopped";
              setSpent(e.spentUsd);
              patch(item.key, { status: "stopped", note: e.note });
            }
          }
          if (!finished) throw new Error("The connection dropped during this step.");
          if (ended === "stopped") break;
          if (mock) await new Promise((r) => setTimeout(r, SAMPLE_PAUSE_MS));
        }
        if (signal.aborted) return;
        setActive(null);
        setPhase(ended);
        if (signedIn && !mock) {
          const summary = { version: 1, finishedAt: new Date().toISOString(), costUsd: Math.round(total * 10_000) / 10_000, stopped: ended === "stopped", welcome: welcome.slice(0, 2000) };
          await requireSupabase()
            .auth.updateUser({ data: { analyst_office_v1: summary } })
            .catch(() => undefined);
        }
        if (!SHOW_AGENT_THINKING) onDoneRef.current();
      } catch (e) {
        if (signal.aborted) return;
        setError(e instanceof Error && e.message ? e.message : "The office could not be set up right now.");
        setPhase("error");
        if (activeRef.current) patch(activeRef.current, { status: "failed", note: "Did not finish." });
        setActive(null);
      }
    },
    // patch and append only set state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setup, signedIn],
  );

  useEffect(() => {
    void run(!signedIn);
    return () => runRef.current?.abort();
  }, [run, signedIn]);

  const stop = () => {
    runRef.current?.abort();
    if (active) patch(active, { status: "stopped", note: "Stopped." });
    setActive(null);
    setPhase("stopped");
  };

  const realFromPreview = () => {
    setMode("real");
    void run(false);
  };

  // Keep the agent at work in view.
  const cardRefs = useRef<Record<string, HTMLLIElement | null>>({});
  useEffect(() => {
    if (active) cardRefs.current[active]?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  }, [active, calm]);

  const running = phase === "starting" || phase === "running";
  const doneCount = plan.filter((p) => steps[p.key] && steps[p.key]!.status !== "waiting" && steps[p.key]!.status !== "thinking").length;
  const subtitle =
    phase === "done"
      ? "Your office is ready. It has read your portfolio and knows what to watch."
      : phase === "stopped"
        ? "The run stopped early. What the office finished is kept."
        : phase === "error"
          ? "The run could not finish."
          : "Your own office is reading your portfolio for the first time. This takes a few minutes.";

  return (
    <div role="region" aria-label="Setting up Falcon" className={`falcon-shadcn flex min-h-0 flex-1 flex-col text-fore [container-type:inline-size] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 ${PAGE_BG}`} style={{ fontFamily: GEIST }}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[720px] px-5 pb-16 pt-6 [@container(min-width:720px)]:px-8 [@container(min-width:720px)]:pt-10">
          <h1 className="text-[30px] leading-[1.15] tracking-[-0.01em] text-fore [@container(min-width:720px)]:text-[40px]" style={{ fontFamily: SERIF }}>
            {phase === "done" ? "Falcon is set up" : "Setting up Falcon for you"}
          </h1>
          <p aria-live="polite" className="mt-3 text-fs-15 leading-fs-22 text-quiet">
            {subtitle}
          </p>

          {!signedIn ? (
            <div className={`${CARD} mt-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
              <p className="text-fs-13.5 leading-fs-20 text-quiet">
                {mode === "sample" ? "Preview: a sample run with canned answers. No model is called." : `Preview: a real run with real agents, capped at ${usd(SETUP_RUN_CAP_USD)}.`}
              </p>
              {mode === "sample" ? (
                <button type="button" onClick={realFromPreview} className={LINK}>
                  Run real agents
                </button>
              ) : null}
            </div>
          ) : null}

          {phase === "starting" && !plan.length ? <p className="mt-8 text-fs-13.5 text-quiet">Opening your office</p> : null}

          <ol aria-label="Your office" className="mt-8 space-y-3">
            {plan.map((item) => (
              <li
                key={item.key}
                ref={(el) => {
                  cardRefs.current[item.key] = el;
                }}
                className="scroll-mt-6 scroll-mb-24"
              >
                <AgentCard item={item} view={steps[item.key] ?? { status: "waiting", thinking: "" }} />
              </li>
            ))}
          </ol>
        </div>
      </div>

      <footer className={`shrink-0 border-t border-line/[0.08] ${PAGE_BG}`}>
        <div className="mx-auto flex h-16 max-w-[720px] items-center gap-3 px-5 [@container(min-width:720px)]:px-8">
          <div className="min-w-0 flex-1 text-fs-13 text-quiet">
            {error ? (
              <p role="alert" className="truncate text-down">
                {error}
              </p>
            ) : plan.length ? (
              <p className="truncate tabular-nums">
                {doneCount} of {plan.length} desks
                {SHOW_AGENT_THINKING && mode === "real" ? `, ${usd(spent)} of ${usd(SETUP_RUN_CAP_USD)} spent` : ""}
              </p>
            ) : null}
          </div>
          {running ? (
            <button type="button" onClick={stop} className={TEXT_BTN}>
              Stop
            </button>
          ) : null}
          {!running || !SHOW_AGENT_THINKING ? (
            <button type="button" onClick={() => onDoneRef.current()} disabled={running} className={PRIMARY}>
              Go to Today
              <ArrowRight width={15} height={15} strokeWidth={2} aria-hidden />
            </button>
          ) : null}
        </div>
      </footer>
    </div>
  );
}

const STATUS_LABEL: Record<Status, string> = { waiting: "Waiting", thinking: "Thinking", done: "Done", failed: "Did not finish", stopped: "Stopped" };

function StatusMark({ status }: { status: Status }) {
  if (status === "done")
    return (
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-fore text-surface">
        <Check width={12} height={12} strokeWidth={3} />
      </span>
    );
  if (status === "thinking")
    return (
      <span aria-hidden className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-fore">
        <span className="h-1.5 w-1.5 rounded-full bg-fore motion-safe:animate-pulse" />
      </span>
    );
  if (status === "failed" || status === "stopped")
    return (
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line/[0.2] text-quiet">
        <Minus width={12} height={12} strokeWidth={2.5} />
      </span>
    );
  return <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-line/[0.16]" />;
}

/** One department's card: who, their status, then (developer mode) the thinking as it streams, the answer and Compliance's notes. */
function AgentCard({ item, view }: { item: PlanItem; view: StepView }) {
  const { status, thinking, result, note } = view;
  const open = SHOW_AGENT_THINKING && status !== "waiting";
  return (
    <section aria-label={item.departmentName} aria-busy={status === "thinking"} className={`${CARD} transition-opacity duration-300 ${status === "waiting" ? "opacity-60" : ""}`}>
      <header className="flex items-center gap-3 p-4">
        <StatusMark status={status} />
        <div className="min-w-0 flex-1">
          <div className="text-fs-12 font-medium uppercase tracking-[0.04em] text-quiet">{item.departmentName}</div>
          <div className="truncate text-fs-14 leading-fs-20 text-fore">
            {item.agent ? (
              <>
                <span className="font-medium">{item.agent.name}</span>
                <span className="text-quiet">, {item.agent.title}</span>
              </>
            ) : (
              <span className="text-quiet">No agent needed</span>
            )}
          </div>
        </div>
        <span className="shrink-0 text-fs-13 text-quiet">{STATUS_LABEL[status]}</span>
      </header>

      {open ? (
        <div className="space-y-4 px-4 pb-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300">
          {status === "thinking" ? (
            thinking ? (
              <p className="whitespace-pre-wrap text-fs-13.5 leading-fs-20 text-fore-3">{thinking}</p>
            ) : (
              <p className="text-fs-13.5 leading-fs-20 text-quiet">Reading the portfolio</p>
            )
          ) : thinking || result?.reasoning ? (
            <details className="group rounded-lg bg-line/[0.035] px-3 py-2">
              <summary className={`cursor-pointer select-none rounded text-fs-13 font-medium text-fore-3 ${FOCUS}`}>Thinking</summary>
              {thinking ? <p className="mt-2 whitespace-pre-wrap text-fs-13 leading-fs-19 text-fore-3">{thinking}</p> : null}
              {result?.reasoning ? (
                <>
                  <div className="mt-3 text-fs-12 font-medium uppercase tracking-[0.04em] text-quiet">Reasoning</div>
                  <p className="mt-1 whitespace-pre-wrap text-fs-13 leading-fs-19 text-fore-3">{result.reasoning}</p>
                </>
              ) : null}
            </details>
          ) : null}

          {result
            ? result.sections.map((s) => (
                <div key={s.label}>
                  <div className="text-fs-12 font-medium uppercase tracking-[0.04em] text-quiet">{s.label}</div>
                  {s.text ? <p className="mt-1 whitespace-pre-wrap text-fs-14 leading-fs-20 text-fore">{s.text}</p> : null}
                  {s.items ? (
                    <ul className="mt-1 space-y-1">
                      {s.items.map((t, i) => (
                        <li key={i} className="flex gap-2 text-fs-14 leading-fs-20 text-fore">
                          <span aria-hidden className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-line/40" />
                          <span className="min-w-0">{t}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))
            : null}

          {note ? <p className="text-fs-13.5 leading-fs-20 text-quiet">{note}</p> : null}

          {result && result.compliance.length ? <ComplianceNotes notes={result.compliance} /> : null}

          {result && result.model !== "none" ? (
            <p className="text-fs-12 tabular-nums text-quiet">
              {result.model}, {usd(result.costUsd)}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ComplianceNotes({ notes }: { notes: StepResult["compliance"] }) {
  const clear = notes.every((n) => n.severity === "ok");
  const Icon = clear ? ShieldCheck : ShieldAlert;
  return (
    <div className="flex gap-2 pt-1">
      <Icon width={15} height={15} strokeWidth={1.75} className={`mt-[2px] shrink-0 ${clear ? "text-quiet" : "text-fore"}`} aria-hidden />
      <div className="min-w-0">
        <div className="text-fs-12 font-medium uppercase tracking-[0.04em] text-quiet">Compliance</div>
        <ul className="mt-0.5 space-y-0.5">
          {notes.map((n, i) => (
            <li key={i} className={`text-fs-13 leading-fs-19 ${n.severity === "ok" ? "text-quiet" : n.severity === "halt" ? "text-down" : "text-fore-3"}`}>
              {n.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
