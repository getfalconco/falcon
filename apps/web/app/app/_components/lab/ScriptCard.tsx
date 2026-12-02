"use client";

import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { lineCount, scriptFileName } from "@/lib/desk/code-cards";
import { highlightPython } from "./highlight";
import type { RunScript } from "./run";

/**
 * Code Falcon AI wrote, as rows of the reply's Coding trace (lab/ToolRun.tsx, components/ui/thinking.tsx):
 *   Created pnl_by_regime.py +21       (a file it created; its code lists each line with +)
 *   Edited pnl_by_regime.py +3 −2      (an edit: the lines replaced, then the new ones)
 *   Ran python3 pnl_by_regime.py       (a bash command, with its output)
 *   Ran falcon_event_backtest.py       (Falcon's generated event-test script)
 * `scriptInfo` names the row; `ScriptCode` is what the row opens to. The code shows while it is written and run
 * (the trace opens that row by itself), then folds into its row; finished rows from history load closed.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

type Line = { mark: "+" | "-" | " "; node: ReactNode };

function linesOf(code: string, python: boolean, mark: Line["mark"]): Line[] {
  const text = code.replace(/\n$/, "");
  if (!text) return [];
  const nodes: ReactNode[] = python ? highlightPython(text).map((l) => (l.length ? l : " ")) : text.split("\n").map((l) => l || " ");
  return nodes.map((node) => ({ mark, node }));
}

export type ScriptInfo = {
  /** The file's name ("" for a bare command). */
  name: string;
  /** A bare command's first line ("" otherwise). */
  command: string;
  added: number;
  removed: number;
  /** Still being written, or written and not yet run. */
  writing: boolean;
  busy: boolean;
  /** A command that exited with an error (its code, -1 when the sandbox refused it). */
  failedRc: number | null;
  lines: number;
};

export function scriptInfo(s: RunScript): ScriptInfo {
  const name = s.kind === "falcon" ? "falcon_event_backtest.py" : s.kind === "command" ? "" : scriptFileName(s.path, s.code, s.lang);
  return {
    name,
    command: s.kind === "command" ? (s.code.trim().split("\n")[0] ?? "") : "",
    added: s.kind === "created" || s.kind === "edited" ? lineCount(s.code) : 0,
    removed: s.kind === "edited" ? lineCount(s.old ?? "") : 0,
    writing: !!s.writing,
    busy: !s.done,
    failedRc: s.kind === "command" && !!s.done && typeof s.rc === "number" && s.rc !== 0 ? s.rc : null,
    lines: lineCount(s.code),
  };
}

/** The code of a script row (and a command's output), highlighted; follows the newest line while it is written. */
export function ScriptCode({ s }: { s: RunScript }) {
  const python = s.lang === "python";
  const name = scriptInfo(s).name;
  const lines = useMemo((): Line[] => {
    if (s.kind === "edited") return [...linesOf(s.old ?? "", python, "-"), ...linesOf(s.code, python, "+")];
    if (s.kind === "created") return linesOf(s.code, python, "+");
    return linesOf(s.code, s.kind === "falcon", " ");
  }, [s.kind, s.code, s.old, python]);

  // Streaming in: keep the newest line in view.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (s.writing && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [s.writing, s.code]);

  const tint = s.kind === "created" ? "bg-up/[0.07]" : "bg-line/[0.035]";
  return (
    <div
      ref={box}
      tabIndex={0}
      role="region"
      aria-label={s.kind === "command" ? "Command and output" : `${name}, ${lines.length} lines`}
      className={`max-h-[340px] overflow-auto rounded-lg ${tint} py-2 ${FOCUS}`}
    >
      <pre className="min-w-max font-mono text-fs-12.5 leading-fs-20">
        <code>
          {lines.map((l, i) => (
            <div key={i} className={`flex ${l.mark === "-" ? "bg-down/[0.08]" : s.kind === "edited" ? "bg-up/[0.07]" : ""}`}>
              <span className="w-10 shrink-0 select-none pr-3 text-right tabular-nums text-faint-2" aria-hidden>
                {i + 1}
              </span>
              {l.mark !== " " ? (
                <span className={`w-4 shrink-0 select-none ${l.mark === "+" ? "text-up/70" : "text-down/70"}`} aria-hidden>
                  {l.mark}
                </span>
              ) : s.kind === "command" ? (
                <span className="w-4 shrink-0 select-none text-faint" aria-hidden>
                  {i === 0 ? "$" : ""}
                </span>
              ) : null}
              <span className="pr-6 text-fore-2">{l.node}</span>
            </div>
          ))}
        </code>
      </pre>
      {s.kind === "command" && s.out ? (
        <pre className={`mx-3 mt-2 whitespace-pre-wrap break-words border-t border-line/[0.08] pt-2 font-mono text-fs-12 leading-fs-18 ${s.rc ? "text-down" : "text-quiet"}`}>{s.out}</pre>
      ) : null}
    </div>
  );
}
