"use client";

import { useMemo, useState } from "react";
import { History as HistoryIcon, Undo2 } from "lucide-react";
import { changes, type Change, type DuoConfig, type DuoHistoryItem } from "@/lib/admin/duo/shared";
import { FIELDS, fmtValue } from "./fields";
import { TextDiff } from "./Prompts";
import { HAIR, MONO, Pill, SectionHead, SMALL_BUTTON, useEditor } from "./ui";

export const ago = (iso: string | null): string => {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
};
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const isLong = (v: unknown) => typeof v === "string" && (v.length > 80 || v.includes("\n"));
const show = (path: string, v: unknown) => {
  const meta = FIELDS[path];
  return meta ? fmtValue(meta, v) : JSON.stringify(v);
};

/** A list of changed settings with old and new values; long text as a line diff. */
export function ChangeList({ list, fromLabel, toLabel }: { list: Change[]; fromLabel: string; toLabel: string }) {
  if (!list.length) return <div className="py-2 text-fs-12.5 text-quiet">No differences.</div>;
  return (
    <ul className={`divide-y divide-line/[0.08] rounded-lg border ${HAIR}`}>
      {list.map((c) => (
        <li key={c.path} className="px-3 py-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-fs-12.5 font-medium text-fore">{FIELDS[c.path]?.label ?? c.path}</span>
            <code className="text-fs-11 text-faint" style={{ fontFamily: MONO }}>
              {c.path}
            </code>
          </div>
          {isLong(c.from) || isLong(c.to) ? (
            <div className="mt-1.5">
              <TextDiff from={String(c.from ?? "")} to={String(c.to ?? "")} fromLabel={fromLabel} toLabel={toLabel} />
            </div>
          ) : (
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-fs-12.5">
              <span className="rounded bg-rose-50 px-1.5 text-[#9b2c1f] line-through decoration-[#9b2c1f]/40">{show(c.path, c.from)}</span>
              <span className="text-faint">to</span>
              <span className="rounded bg-emerald-50 px-1.5 text-[#1f5f3e]">{show(c.path, c.to)}</span>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function HistorySection({ onRevert, onLoad }: { onRevert: (h: DuoHistoryItem) => void; onLoad: (c: DuoConfig, version: number) => void }) {
  const ed = useEditor();
  const hist = ed.data.history;
  const [sel, setSel] = useState<number | null>(hist[0]?.version ?? null);
  const picked = hist.find((h) => h.version === sel) ?? null;
  // What would change if this version came back: current saved -> that version.
  const diff = useMemo(() => (picked ? changes(ed.saved, picked.value) : []), [picked, ed.saved]);
  const prev = picked ? hist.find((h) => h.version < picked.version) : undefined;
  const madeHere = useMemo(() => (picked ? changes(prev?.value ?? ed.defaults, picked.value) : []), [picked, prev, ed.defaults]);
  const [view, setView] = useState<"made" | "current">("made");

  return (
    <>
      <SectionHead title="History" lead="Every saved version, newest first. Pick one to see what it changed and how it differs from what is live now. Revert saves that version again as a new version; nothing is ever deleted." />
      {!hist.length ? (
        <div className="px-6 py-6 text-fs-13 text-quiet">{ed.readOnly ? "No database, so no history." : "Nothing saved yet: Duo runs on the defaults (version 0)."}</div>
      ) : (
        <div className="grid min-h-0 lg:grid-cols-[300px_minmax(0,1fr)]">
          <ul className={`border-b ${HAIR} lg:border-b-0 lg:border-r`}>
            {hist.map((h) => (
              <li key={h.version}>
                <button
                  type="button"
                  onClick={() => setSel(h.version)}
                  className={`flex w-full flex-col items-start gap-0.5 border-b ${HAIR} px-5 py-2.5 text-left transition-colors ${sel === h.version ? "bg-line/[0.05]" : "hover:bg-line/[0.025]"}`}
                >
                  <span className="flex items-center gap-2">
                    <span className="text-fs-13 font-medium tabular-nums text-fore">v{h.version}</span>
                    {h.version === ed.data.version ? <Pill tone="green">Live</Pill> : null}
                  </span>
                  <span className="line-clamp-2 text-fs-12 text-fore-2">{h.note || <span className="text-faint">No note</span>}</span>
                  <span className="text-fs-11.5 text-faint">
                    {h.createdBy ?? "unknown"}, {ago(h.createdAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 px-6 py-4">
            {picked ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <HistoryIcon width={15} height={15} strokeWidth={1.75} className="text-quiet" aria-hidden />
                      <span className="text-fs-14 font-medium text-fore">Version {picked.version}</span>
                    </div>
                    <div className="mt-0.5 text-fs-12 text-quiet">
                      Saved by {picked.createdBy ?? "unknown"} on {when(picked.createdAt)}
                      {picked.note ? `: ${picked.note}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" className={SMALL_BUTTON} onClick={() => onLoad(picked.value, picked.version)} disabled={ed.readOnly}>
                      Load into draft
                    </button>
                    <button type="button" className={SMALL_BUTTON} onClick={() => onRevert(picked)} disabled={ed.readOnly || picked.version === ed.data.version}>
                      <Undo2 width={13} height={13} strokeWidth={1.75} aria-hidden />
                      Revert to v{picked.version}
                    </button>
                  </div>
                </div>
                <div role="tablist" className="mt-3 flex items-center gap-1">
                  {(
                    [
                      ["made", `What v${picked.version} changed (${madeHere.length})`],
                      ["current", `Against live v${ed.data.version} (${diff.length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={view === id}
                      onClick={() => setView(id)}
                      className={`inline-flex h-7 items-center rounded-lg px-2.5 text-fs-12.5 transition-colors ${view === id ? "bg-line/[0.06] font-medium text-fore" : "text-quiet hover:bg-line/[0.04] hover:text-fore"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="mt-3">
                  {view === "made" ? (
                    <ChangeList list={madeHere} fromLabel={prev ? `v${prev.version}` : "Defaults"} toLabel={`v${picked.version}`} />
                  ) : (
                    <ChangeList list={diff} fromLabel={`Live v${ed.data.version}`} toLabel={`v${picked.version}`} />
                  )}
                </div>
              </>
            ) : (
              <div className="text-fs-13 text-quiet">Pick a version.</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
