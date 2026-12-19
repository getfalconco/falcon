"use client";

import { useContext, useState, type ReactNode } from "react";
import type { FundView } from "@/lib/fund/server";
import type { AgentRun } from "../../../../../packages/engine/src/fund/types.ts";
import { DocTitles, Prose, Tag, plainText } from "./ui";
import { MONO, modelLabel, nyDateTime, nyTime, tidyMoney, titleCase, usd4 } from "./format";

function triggerText(r: AgentRun): string {
  if (r.trigger.kind === "schedule") return r.trigger.slot === "weekly" ? "Weekly meeting" : `Scheduled step, ${r.trigger.slot.slice(0, 2)}:${r.trigger.slot.slice(2)}`;
  if (r.trigger.kind === "wake") return "News wake-up";
  return `By hand: ${r.trigger.note}`;
}

function firstSentence(t: string, max = 180): string {
  const one = t.replace(/\s+/g, " ").trim();
  const m = one.match(/^.{20,}?[.!?](?=\s|$)/);
  const s = m ? m[0] : one;
  return s.length <= max ? s : `${s.slice(0, s.lastIndexOf(" ", max))}...`;
}

/** One line that says what a run produced: its first document, else its own summary. */
export function runHeadline(run: AgentRun, docTitle?: string): string {
  if (docTitle) return docTitle;
  const a = (run.answer ?? {}) as Record<string, unknown>;
  for (const k of ["summary", "no_trade_reason", "overnight", "minutes"]) if (typeof a[k] === "string" && a[k]) return firstSentence(a[k] as string);
  if (run.reasoning) return firstSentence(run.reasoning);
  return run.notes[0] ?? run.error ?? "No output";
}

/** Any agent answer, shown as labeled fields (the structured output, facts already filled in). */
export function AnswerView({ value, depth = 0 }: { value: unknown; depth?: number }): ReactNode {
  if (value === null || value === undefined || value === "") return <span className="text-[#9a9a9a]">none</span>;
  if (typeof value === "string") return <Prose text={value} />;
  if (typeof value === "number" || typeof value === "boolean") return <span style={{ fontFamily: MONO }}>{String(value)}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-[#9a9a9a]">none</span>;
    if (value.every((v) => typeof v === "string")) {
      return (
        <ul className="list-disc space-y-1 pl-5 text-[14px] text-[#333]">
          {value.map((v, i) => (
            <li key={i}>{tidyMoney(v as string)}</li>
          ))}
        </ul>
      );
    }
    return (
      <ul className="space-y-2">
        {value.map((v, i) => (
          <li key={i} className="rounded-lg border border-[#f0f0f0] bg-[#fcfcfc] p-3">
            <AnswerView value={v} depth={depth + 1} />
          </li>
        ))}
      </ul>
    );
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([k]) => k !== "reasoning");
  return (
    <dl className={depth ? "space-y-1.5" : "space-y-4"}>
      {entries.map(([k, v]) => (
        <div key={k} className={depth && (typeof v !== "object" || v === null) ? "flex flex-wrap gap-x-2" : ""}>
          <dt className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
            {titleCase(k)}
          </dt>
          <dd className="text-[14px] text-[#333]">
            <AnswerView value={v} depth={depth + 1} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One fold of a run's lineage. `tone="app"` takes the app's theme colors (Today's first look reuses it). */
export function Fold({ title, children, open = false, tone = "fund" }: { title: string; children: ReactNode; open?: boolean; tone?: "fund" | "app" }) {
  const app = tone === "app";
  return (
    <details className={`group border-t py-3 ${app ? "border-line/[0.08]" : "border-[#f0f0f0]"}`} open={open}>
      <summary className={`flex cursor-pointer list-none items-center justify-between text-[13px] font-medium [&::-webkit-details-marker]:hidden ${app ? "text-fore" : "text-[#333]"}`}>
        {title}
        <span className={`transition-transform group-open:rotate-45 ${app ? "text-fore-4" : "text-[#9a9a9a]"}`} aria-hidden>
          +
        </span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

export default function RunCard({ run, view, defaultOpen = false, showAgent = false, onAgent }: { run: AgentRun; view: FundView; defaultOpen?: boolean; showAgent?: boolean; onAgent?: (id: string) => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const titles = useContext(DocTitles);
  const agent = view.agents.find((a) => a.id === run.agentId);
  const outputs = view.docs.filter((d) => run.outputs.includes(d.id));
  const u = run.usage;
  const statusTone = run.status === "ok" ? "good" : run.status === "failed" ? "bad" : run.status === "skipped" ? "warn" : "accent";
  return (
    <article id={`run-${run.id}`} className="rounded-xl border border-[#ececec] bg-white">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full flex-col gap-1 p-4 text-left">
        <span className="flex flex-wrap items-center gap-2 text-[12px] text-[#8a8a8a]">
          <span style={{ fontFamily: MONO }}>{nyDateTime(run.startedAt)}</span>
          <Tag tone={statusTone}>{run.status}</Tag>
          <span>{triggerText(run)}</span>
          {run.dryRun ? <Tag tone="warn">dry run</Tag> : null}
        </span>
        <span className="text-[15px] text-[#111]">
          {showAgent && agent ? <span className="font-medium">{agent.name}: </span> : null}
          {plainText(runHeadline(run, outputs[0]?.title), titles)}
        </span>
        <span className="text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
          {modelLabel(run.model)}
          {run.effort ? `, effort ${run.effort}` : ""}
          {u.costUsd ? `, ${usd4(u.costUsd)}` : ""}
          {u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens ? `, ${(u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens).toLocaleString("en-US")} in, ${u.outputTokens.toLocaleString("en-US")} out` : ""}
          {run.attempts > 1 ? ", sent back once" : ""}
        </span>
      </button>
      {open ? (
        <div className="px-4 pb-3">
          {run.thinking ? (
            <Fold title="Thinking (summary returned by the model)" open>
              <Prose text={run.thinking} className="text-[#555]" />
            </Fold>
          ) : null}
          {run.reasoning ? (
            <Fold title="Reasoning (the agent's own account)" open={!run.thinking}>
              <Prose text={run.reasoning} />
            </Fold>
          ) : null}
          {run.answer ? (
            <Fold title="Answer">
              <AnswerView value={run.answer} />
            </Fold>
          ) : null}
          {outputs.length ? (
            <Fold title={`Wrote ${outputs.length} document${outputs.length === 1 ? "" : "s"}`}>
              <ul className="space-y-1 text-[14px] text-[#333]">
                {outputs.map((d) => (
                  <li key={d.id}>
                    <a href={`#doc-${d.id}`} className="underline decoration-[#ccc] underline-offset-2 hover:decoration-[#111]">
                      {tidyMoney(d.title)}
                    </a>
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}
          <Fold title={`What it read (${run.inputs.length})`}>
            <ul className="space-y-1.5 text-[13px] text-[#444]">
              {run.inputs.map((i) => (
                <li key={`${i.kind}:${i.id}`} className="flex gap-2">
                  <span className="w-16 shrink-0 text-[11px] uppercase text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                    {i.kind}
                  </span>
                  <span className="min-w-0 flex-1">
                    {i.label}
                    <span className="ml-2 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                      as of {nyDateTime(i.asOf)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Fold>
          {run.notes.length || run.issues.length || run.error ? (
            <Fold title="Checks and corrections" open>
              <ul className="space-y-1.5 text-[13px] text-[#444]">
                {run.error ? <li className="text-[#b23a2c]">Error: {run.error}</li> : null}
                {run.notes.map((n, i) => (
                  <li key={`n${i}`}>{tidyMoney(n)}</li>
                ))}
                {run.issues.map((x, i) => (
                  <li key={`i${i}`}>
                    <Tag tone={x.severity === "halt" ? "bad" : "warn"}>{x.rule.replace(/_/g, " ")}</Tag> {tidyMoney(x.detail)}
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}
          <p className="pt-2 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
            Run {run.id}, {nyTime(run.startedAt)} to {run.finishedAt ? nyTime(run.finishedAt) : "now"}, prompt {run.promptVersion}
          </p>
          {showAgent && onAgent ? (
            <button type="button" onClick={() => onAgent(run.agentId)} className="mt-1 text-[12px] text-[#555] underline decoration-[#ccc] underline-offset-2 hover:text-[#111]">
              Open {agent?.name ?? "agent"}&apos;s profile
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

