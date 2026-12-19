"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { getPath, sameLeaf, type DuoAdminResponse, type DuoConfig, type DuoProblem } from "@/lib/admin/duo/shared";
import { MONO } from "../../../app/_components/parts";
import { FIELDS, fmtValue, type FieldMeta } from "./fields";

export const HAIR = "border-line/[0.08]";
export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
/** Soft gray fill, no border; a shade darker on hover and while its menu is open. */
export const GRAY_BUTTON = `inline-flex shrink-0 items-center rounded-lg bg-line/[0.05] font-medium text-fore-2 transition-colors hover:bg-line/[0.09] hover:text-fore aria-expanded:bg-line/[0.09] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
export const HEADER_BUTTON = `${GRAY_BUTTON} h-8 gap-1.5 px-2.5 text-fs-13`;
export const SMALL_BUTTON = `${GRAY_BUTTON} h-7 gap-1 px-2 text-fs-12.5`;
export const DARK_BUTTON = `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-fore px-3 text-fs-13 font-medium text-surface transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-35 ${FOCUS}`;
export const INPUT = `h-8 rounded-lg border border-line/[0.12] bg-surface px-2.5 text-fs-13 text-fore tabular-nums outline-none transition-colors hover:border-line/[0.2] focus:border-line/[0.3] focus:ring-2 focus:ring-line/[0.06] disabled:opacity-60`;
export { MONO };

/* ------------------------------------------------------------------ editor context */

export type SectionId =
  | "overview"
  | "switches"
  | "agents"
  | "prompts"
  | "schedule"
  | "inputs"
  | "limits"
  | "sizing"
  | "style"
  | "candidates"
  | "execution"
  | "copy"
  | "history";

export type Editor = {
  data: DuoAdminResponse;
  draft: DuoConfig;
  /** The stored settings the draft started from. */
  saved: DuoConfig;
  defaults: DuoConfig;
  problems: DuoProblem[];
  readOnly: boolean;
  set: (path: string, value: unknown) => void;
  go: (section: SectionId, anchor?: string) => void;
};

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const e = useContext(EditorContext);
  if (!e) throw new Error("useEditor outside the Falcon Duo editor");
  return e;
}

/** The problems at a path (and below it). */
export function problemsAt(problems: DuoProblem[], path: string): DuoProblem[] {
  return problems.filter((p) => p.path === path || p.path.startsWith(`${path}.`));
}

/* ------------------------------------------------------------------ pieces */

export function Pill({ tone, children, title }: { tone: "warm" | "muted" | "red" | "green" | "blue"; children: ReactNode; title?: string }) {
  const cls =
    tone === "warm"
      ? "bg-orange-50 text-[#c2571d]"
      : tone === "red"
        ? "bg-rose-50 text-[#c2412d]"
        : tone === "green"
          ? "bg-emerald-50 text-[#1f7a4d]"
          : tone === "blue"
            ? "bg-sky-50 text-[#2c6a94]"
            : "bg-zinc-100 text-[#6b6f76]";
  return (
    <span title={title} className={`inline-flex h-[22px] items-center whitespace-nowrap rounded-md px-1.5 text-fs-11.5 font-medium tabular-nums ${cls}`}>
      {children}
    </span>
  );
}

export function OnOff({ on, onLabel = "On", offLabel = "Off" }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return <Pill tone={on ? "green" : "muted"}>{on ? onLabel : offLabel}</Pill>;
}

/** A section's heading and lead paragraph. */
export function SectionHead({ title, lead, actions }: { title: string; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`flex items-start justify-between gap-4 border-b ${HAIR} px-6 pb-4 pt-5`}>
      <div className="min-w-0 max-w-[760px]">
        <h2 className="text-fs-15 font-medium text-fore">{title}</h2>
        {lead ? <p className="mt-1 text-fs-12.5 leading-relaxed text-quiet">{lead}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A group of fields under a small heading. */
export function Group({ title, lead, children, id }: { title?: string; lead?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <div id={id} className={`border-b ${HAIR} px-6 py-4 last:border-b-0`}>
      {title ? <h3 className="text-fs-13 font-medium text-fore">{title}</h3> : null}
      {lead ? <p className="mt-0.5 max-w-[760px] text-fs-12 leading-relaxed text-faint">{lead}</p> : null}
      <div className={title || lead ? "mt-2" : ""}>{children}</div>
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${FOCUS} ${checked ? "bg-[#1f7a4d]" : "bg-line/[0.16]"}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-[18px]" : "translate-x-0.5"}`} />
    </button>
  );
}

/** A number input that keeps what is typed until it parses. */
export function NumInput({
  value,
  onChange,
  disabled,
  step,
  width = 120,
  suffix,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  step?: number;
  width?: number;
  suffix?: string;
  label: string;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  return (
    <span className="inline-flex items-center gap-1.5">
      <input
        type="number"
        aria-label={label}
        value={text}
        step={step ?? "any"}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(String(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(n);
        }}
        className={INPUT}
        style={{ width }}
      />
      {suffix ? <span className="text-fs-12.5 text-quiet">{suffix}</span> : null}
    </span>
  );
}

export function Select({ value, options, onChange, disabled, label, width = 220 }: { value: string; options: { id: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean; label: string; width?: number }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${INPUT} pr-7`} style={{ width }}>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function ChipToggle({ on, onClick, children, disabled, title }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-fs-12.5 transition-colors disabled:opacity-50 ${FOCUS} ${
        on ? "border-fore/80 bg-fore text-surface" : "border-line/[0.12] bg-surface text-fore-2 hover:border-line/[0.25]"
      }`}
    >
      {children}
    </button>
  );
}

export function ProblemList({ problems }: { problems: DuoProblem[] }) {
  if (!problems.length) return null;
  return (
    <ul className="mt-1.5 flex flex-col gap-0.5">
      {problems.map((p, i) => (
        <li key={`${p.path}-${i}`} className={`text-fs-12 ${p.level === "error" ? "text-[#c2412d]" : "text-[#b25e12]"}`}>
          {p.level === "error" ? "Error" : "Warning"}: {p.path} {p.message}
        </li>
      ))}
    </ul>
  );
}

export function ResetButton({ onClick, title = "Reset to default", disabled }: { onClick: () => void; title?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} aria-label={title} className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-line/[0.06] hover:text-fore disabled:opacity-30 ${FOCUS}`}>
      <RotateCcw width={13} height={13} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/* ------------------------------------------------------------------ the generic field */

/** Label, help and control on one row, with the default when changed, a reset and the field's problems. */
export function FieldRow({ path, meta, control, wide }: { path: string; meta: Pick<FieldMeta, "label" | "help">; control: ReactNode; wide?: boolean }) {
  const ed = useEditor();
  const value = getPath(ed.draft, path);
  const def = getPath(ed.defaults, path);
  const saved = getPath(ed.saved, path);
  const changedFromDefault = !sameLeaf(value, def);
  const edited = !sameLeaf(value, saved);
  const probs = problemsAt(ed.problems, path);
  const full = FIELDS[path];
  return (
    <div id={`f-${path}`} className={`grid gap-x-6 gap-y-2 py-3 ${wide ? "" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]"}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-fs-13 font-medium text-fore">{meta.label}</span>
          {edited ? <Pill tone="blue">Edited</Pill> : null}
          {probs.some((p) => p.level === "error") ? <Pill tone="red">Error</Pill> : probs.length ? <Pill tone="warm">Warning</Pill> : null}
        </div>
        <p className="mt-0.5 text-fs-12 leading-relaxed text-quiet">{meta.help}</p>
        <code className="mt-0.5 block text-fs-11 text-faint" style={{ fontFamily: MONO }}>
          {path}
        </code>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {control}
          {changedFromDefault ? <ResetButton onClick={() => ed.set(path, def)} disabled={ed.readOnly} /> : null}
        </div>
        {changedFromDefault ? <div className="mt-1 text-fs-11.5 text-faint">Default: {full ? fmtValue(full, def) : JSON.stringify(def)}</div> : null}
        <ProblemList problems={probs} />
      </div>
    </div>
  );
}

/** A field drawn from its metadata in fields.ts. */
export function Field({ path }: { path: string }) {
  const ed = useEditor();
  const meta = FIELDS[path];
  if (!meta) return <div className="py-2 text-fs-12 text-[#c2412d]">Unknown field {path}</div>;
  const value = getPath(ed.draft, path);
  const set = (v: unknown) => ed.set(path, v);
  const dis = ed.readOnly;
  let control: ReactNode = null;
  switch (meta.kind) {
    case "bool":
      control = (
        <span className="inline-flex items-center gap-2">
          <Toggle checked={value === true} onChange={set} disabled={dis} label={meta.label} />
          <span className="text-fs-12.5 text-quiet">{value ? (meta.onText ?? "On") : (meta.offText ?? "Off")}</span>
        </span>
      );
      break;
    case "int":
      control = <NumInput label={meta.label} value={Number(value)} step={1} onChange={(n) => set(Math.round(n))} disabled={dis} suffix={meta.unit} />;
      break;
    case "number":
      control = <NumInput label={meta.label} value={Number(value)} step={meta.step} onChange={set} disabled={dis} suffix={meta.unit} />;
      break;
    case "pct":
      control = <NumInput label={meta.label} value={Math.round(Number(value) * 100_000) / 1000} step={meta.step ?? 0.5} onChange={(n) => set(Math.round(n * 1000) / 100_000)} disabled={dis} suffix="%" />;
      break;
    case "seconds":
      control = <NumInput label={meta.label} value={Number(value) / 1000} step={1} onChange={(n) => set(Math.round(n * 1000))} disabled={dis} suffix="seconds" />;
      break;
    case "time":
      control = <input type="time" aria-label={meta.label} value={String(value)} disabled={dis} onChange={(e) => e.target.value && set(e.target.value)} className={INPUT} style={{ width: 120 }} />;
      break;
    case "select":
      control = <Select label={meta.label} value={String(value)} options={meta.options ?? []} onChange={set} disabled={dis} width={meta.width ?? 260} />;
      break;
    case "text":
      control = <input type="text" aria-label={meta.label} value={String(value)} disabled={dis} onChange={(e) => set(e.target.value)} className={`${INPUT} w-full max-w-[460px]`} maxLength={meta.max} />;
      break;
    case "textarea":
      control = (
        <textarea aria-label={meta.label} value={String(value)} disabled={dis} onChange={(e) => set(e.target.value)} rows={3} maxLength={meta.max} className={`${INPUT} h-auto w-full max-w-[560px] py-2 leading-relaxed`} />
      );
      break;
    default:
      control = null;
  }
  return <FieldRow path={path} meta={meta} control={control} />;
}

export function Fields({ paths }: { paths: string[] }) {
  return (
    <div className={`divide-y ${HAIR.replace("border-", "divide-")}`}>
      {paths.map((p) => (
        <Field key={p} path={p} />
      ))}
    </div>
  );
}
