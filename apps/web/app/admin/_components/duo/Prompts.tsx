"use client";

import { useMemo, useRef, useState } from "react";
import { Eye, GitCompare } from "lucide-react";
import { getPath, lineDiff, renderDuoTemplate, renderPreview, sampleVars, SAMPLE_ASSET_KINDS, templateNames, type DuoConfig, type PreviewKind } from "@/lib/admin/duo/shared";
import { FIELDS } from "./fields";
import { Field, Group, HAIR, MONO, Pill, ProblemList, ResetButton, SectionHead, SMALL_BUTTON, problemsAt, useEditor } from "./ui";

/** A diff of two texts, line by line. */
export function TextDiff({ from, to, fromLabel = "Default", toLabel = "Draft" }: { from: string; to: string; fromLabel?: string; toLabel?: string }) {
  const lines = useMemo(() => lineDiff(from, to), [from, to]);
  const same = lines.every((l) => l.kind === "same");
  return (
    <div className={`overflow-hidden rounded-lg border ${HAIR}`}>
      <div className={`flex items-center gap-3 border-b ${HAIR} bg-line/[0.02] px-3 py-1.5 text-fs-11.5 text-faint`}>
        <span className="text-[#c2412d]">- {fromLabel}</span>
        <span className="text-[#1f7a4d]">+ {toLabel}</span>
        {same ? <span>No differences</span> : null}
      </div>
      <pre className="max-h-[420px] overflow-auto py-1 text-fs-12 leading-[1.55]" style={{ fontFamily: MONO }}>
        {lines.map((l, i) => (
          <div key={i} className={`whitespace-pre-wrap px-3 ${l.kind === "add" ? "bg-emerald-50 text-[#1f5f3e]" : l.kind === "del" ? "bg-rose-50 text-[#9b2c1f]" : "text-fore-2"}`}>
            <span className="mr-2 select-none text-faint">{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</span>
            {l.text || " "}
          </div>
        ))}
      </pre>
    </div>
  );
}

/**
 * A prompt template in a large monospace box: line and character count,
 * placeholders to insert at the cursor, unknown ones flagged, reset and a
 * diff against the default.
 */
export function PromptField({ path, placeholders, rows = 14 }: { path: string; placeholders: { name: string; means: string }[]; rows?: number }) {
  const ed = useEditor();
  const meta = FIELDS[path]!;
  const value = String(getPath(ed.draft, path) ?? "");
  const def = String(getPath(ed.defaults, path) ?? "");
  const saved = String(getPath(ed.saved, path) ?? "");
  const [showDiff, setShowDiff] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const known = new Set(placeholders.map((p) => p.name));
  const used = templateNames(value);
  const unknown = used.filter((n) => !known.has(n));
  const probs = problemsAt(ed.problems, path);
  const lines = value ? value.split("\n").length : 0;

  const insert = (name: string) => {
    const el = box.current;
    const token = `{{${name}}}`;
    if (!el) return ed.set(path, value + token);
    const a = el.selectionStart ?? value.length;
    const b = el.selectionEnd ?? a;
    ed.set(path, value.slice(0, a) + token + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  };

  return (
    <div id={`f-${path}`} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-fs-13 font-medium text-fore">{meta.label}</span>
          {value !== saved ? <Pill tone="blue">Edited</Pill> : null}
          {value !== def ? <Pill tone="muted">Not the default</Pill> : null}
          {probs.some((p) => p.level === "error") ? <Pill tone="red">Error</Pill> : probs.length ? <Pill tone="warm">Warning</Pill> : null}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="mr-1 text-fs-11.5 tabular-nums text-faint">
            {lines} {lines === 1 ? "line" : "lines"}, {value.length.toLocaleString("en-US")} / {(meta.max ?? 0).toLocaleString("en-US")} characters
          </span>
          <button type="button" className={SMALL_BUTTON} aria-pressed={showDiff} onClick={() => setShowDiff((x) => !x)} disabled={value === def && !showDiff}>
            <GitCompare width={13} height={13} strokeWidth={1.75} aria-hidden />
            {showDiff ? "Hide default" : "Show default"}
          </button>
          {value !== def ? <ResetButton onClick={() => ed.set(path, def)} disabled={ed.readOnly} /> : null}
        </div>
      </div>
      <p className="mt-0.5 text-fs-12 text-quiet">{meta.help}</p>
      <textarea
        ref={box}
        aria-label={meta.label}
        value={value}
        readOnly={ed.readOnly}
        spellCheck={false}
        onChange={(e) => ed.set(path, e.target.value)}
        rows={rows}
        className={`mt-2 block w-full resize-y rounded-lg border bg-surface px-3 py-2.5 text-fs-12.5 leading-[1.6] text-fore outline-none transition-colors focus:ring-2 focus:ring-line/[0.06] ${
          unknown.length || probs.some((p) => p.level === "error") ? "border-[#e8b48a]" : "border-line/[0.12] focus:border-line/[0.3]"
        }`}
        style={{ fontFamily: MONO }}
      />
      {placeholders.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-fs-11.5 text-faint">Insert at cursor:</span>
          {placeholders.map((p) => (
            <button
              key={p.name}
              type="button"
              title={p.means}
              disabled={ed.readOnly}
              onClick={() => insert(p.name)}
              className={`inline-flex h-6 items-center rounded-md border px-1.5 text-fs-11.5 transition-colors hover:border-line/[0.3] disabled:opacity-50 ${used.includes(p.name) ? "border-line/[0.14] bg-line/[0.04] text-fore" : "border-dashed border-line/[0.16] text-quiet"}`}
              style={{ fontFamily: MONO }}
            >
              {`{{${p.name}}}`}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-2 text-fs-11.5 text-faint">No placeholders: this text is used as written.</div>
      )}
      {placeholders.length ? (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-fs-11.5 text-faint hover:text-quiet">What each placeholder becomes</summary>
          <ul className="mt-1 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
            {placeholders.map((p) => (
              <li key={p.name} className="text-fs-11.5 text-quiet">
                <code style={{ fontFamily: MONO }} className="text-fore-2">{`{{${p.name}}}`}</code> {p.means}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {unknown.length ? (
        <div className="mt-2 rounded-lg bg-orange-50 px-3 py-2 text-fs-12 text-[#9a4a12]">
          Unknown {unknown.length === 1 ? "placeholder" : "placeholders"}: {unknown.map((n) => `{{${n}}}`).join(", ")}. Code leaves {unknown.length === 1 ? "it" : "them"} as written, so the model would read the braces.
        </div>
      ) : null}
      <ProblemList problems={probs.filter((p) => !/unknown placeholder/.test(p.message))} />
      {showDiff ? (
        <div className="mt-3">
          <TextDiff from={def} to={value} />
        </div>
      ) : null}
    </div>
  );
}

/** The system prompt as the model reads it, with sample values. */
export function RenderedPreview({ config, kind }: { config: DuoConfig; kind: PreviewKind }) {
  const p = renderPreview(config, kind);
  return (
    <div className={`rounded-lg border ${HAIR} bg-line/[0.02]`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b ${HAIR} px-3 py-2 text-fs-11.5 text-faint`}>
        <span>
          Sample values: {config.copy.displayName}, asset kinds &quot;{SAMPLE_ASSET_KINDS}&quot;, caps and limits from this draft{kind === "decision" ? ", an event round" : ""}.
        </span>
        <span className="tabular-nums">{p.system.length.toLocaleString("en-US")} characters</span>
      </div>
      {kind === "compliance" ? <div className="px-3 pt-2 text-fs-11.5 text-faint">At the call, Falcon&apos;s shared office rules are put in front of this role (officeSystem).</div> : null}
      <pre className="max-h-[460px] overflow-auto whitespace-pre-wrap px-3 py-2.5 text-fs-12 leading-[1.6] text-fore-2" style={{ fontFamily: MONO }}>
        {p.system}
      </pre>
      {p.extra ? (
        <div className={`border-t ${HAIR} px-3 py-2`}>
          <div className="text-fs-11.5 text-faint">Appended to the end of the user material:</div>
          <pre className="mt-1 whitespace-pre-wrap text-fs-12 leading-[1.6] text-fore-2" style={{ fontFamily: MONO }}>
            {p.extra}
          </pre>
        </div>
      ) : null}
      {p.unknown.length ? <div className="px-3 pb-2 text-fs-12 text-[#9a4a12]">Still in braces after rendering: {p.unknown.join(", ")}</div> : null}
    </div>
  );
}

const AGENTS: { key: PreviewKind; title: string; lead: string }[] = [
  { key: "build", title: "Build agent", lead: "The first round, once per book: reads the member's copy, the candidates and recent research, and answers with the whole improved portfolio (names, weight words, reasons, a cash word)." },
  { key: "decision", title: "Decision agent", lead: "Event rounds and the weekly review: reads the book, its research, the macro view and the member's risk brief, and proposes trims, exits and adds with size words and reasons." },
  { key: "compliance", title: "Compliance agent", lead: "Reads each trade document before the member sees it, after code checked the figures. Used only when the compliance switch is Model." },
];

function AgentCard({ k, title, lead }: { k: PreviewKind; title: string; lead: string }) {
  const ed = useEditor();
  const [preview, setPreview] = useState(false);
  const a = ed.draft.agents[k];
  const inactive = k === "compliance" ? ed.draft.switches.compliance !== "model" : k === "build" ? !ed.draft.switches.builds : !ed.draft.switches.eventRounds && !ed.draft.switches.weeklyReview;
  return (
    <div id={`agent-${k}`} className={`border-b ${HAIR} last:border-b-0`}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-6 pt-5">
        <div className="min-w-0 max-w-[720px]">
          <div className="flex items-center gap-2">
            <h3 className="text-fs-14 font-medium text-fore">{title}</h3>
            <Pill tone="muted">{a.model}</Pill>
            <Pill tone="muted">effort {a.effort}</Pill>
            {inactive ? <Pill tone="warm">Not used with the current switches</Pill> : null}
          </div>
          <p className="mt-1 text-fs-12.5 leading-relaxed text-quiet">{lead}</p>
        </div>
        <button type="button" className={SMALL_BUTTON} aria-pressed={preview} onClick={() => setPreview((x) => !x)}>
          <Eye width={13} height={13} strokeWidth={1.75} aria-hidden />
          {preview ? "Hide rendered prompt" : "Rendered prompt"}
        </button>
      </div>
      <div className="px-6">
        <Field path={`agents.${k}.model`} />
        <Field path={`agents.${k}.effort`} />
        <Field path={`agents.${k}.maxTokens`} />
        <PromptField path={`agents.${k}.system`} placeholders={ed.data.placeholders[k] ?? []} rows={k === "compliance" ? 14 : 18} />
        {preview ? (
          <div className="pb-2">
            <RenderedPreview config={ed.draft} kind={k} />
          </div>
        ) : null}
        <PromptField path={`agents.${k}.extraInstructions`} placeholders={[]} rows={4} />
      </div>
      <div className="h-3" />
    </div>
  );
}

export function AgentsSection() {
  const ed = useEditor();
  return (
    <>
      <SectionHead
        title="Agents"
        lead="Which model each step calls, how hard it thinks, how long it may answer, and the exact instructions it reads. Placeholders in double braces are filled by code at the call."
        actions={
          <div className="flex items-center gap-1">
            {AGENTS.map((x) => (
              <button key={x.key} type="button" className={SMALL_BUTTON} onClick={() => ed.go("agents", `agent-${x.key}`)}>
                {x.title.replace(" agent", "")}
              </button>
            ))}
          </div>
        }
      />
      {AGENTS.map((x) => (
        <AgentCard key={x.key} k={x.key} title={x.title} lead={x.lead} />
      ))}
    </>
  );
}

export function PromptsSection() {
  const ed = useEditor();
  const vars = sampleVars(ed.draft);
  return (
    <>
      <SectionHead title="Shared prompt parts" lead="Two rules both round agents read. The build and decision prompts insert them where they say {{reason_rule}} and {{style_rule}}; a prompt that drops the placeholder drops the rule." />
      <Group>
        <PromptField path="prompts.reasonRule" placeholders={ed.data.placeholders.reasonRule ?? []} rows={6} />
        <div className="pb-2">
          <div className="text-fs-11.5 text-faint">Rendered:</div>
          <pre className={`mt-1 whitespace-pre-wrap rounded-lg border ${HAIR} bg-line/[0.02] px-3 py-2 text-fs-12 leading-[1.6] text-fore-2`} style={{ fontFamily: MONO }}>
            {String(vars.reason_rule)}
          </pre>
        </div>
      </Group>
      <Group>
        <PromptField path="prompts.styleRule" placeholders={ed.data.placeholders.styleRule ?? []} rows={6} />
        <div className="pb-2">
          <div className="text-fs-11.5 text-faint">Rendered for a member who holds {SAMPLE_ASSET_KINDS}:</div>
          <pre className={`mt-1 whitespace-pre-wrap rounded-lg border ${HAIR} bg-line/[0.02] px-3 py-2 text-fs-12 leading-[1.6] text-fore-2`} style={{ fontFamily: MONO }}>
            {renderDuoTemplate(ed.draft.prompts.styleRule, vars) || "(empty: the prompts get no style line)"}
          </pre>
        </div>
      </Group>
    </>
  );
}
