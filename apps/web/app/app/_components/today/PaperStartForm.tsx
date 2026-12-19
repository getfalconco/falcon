"use client";

import { useId, useState, type FormEvent } from "react";
import { balanceError, formatBalanceInput, parseBalance } from "@/lib/paper-account";
import { useWorkspace } from "../context";

/**
 * Start with a paper portfolio: the starting balance field (100,000 by
 * default, cash only) that creates the paper account through the workspace's
 * createPaper (stored for the signed-in main workspace, in memory in the
 * preview). Shared by the Today feed's intro post and the Falcon Paper card
 * on Integrations.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
/** The top cards' Get started button (TodayHome START_BTN), without its margin. */
export const PRIMARY_BTN = `inline-flex h-8 items-center rounded-md border border-transparent bg-[#2B2B2D] px-3 text-fs-13 font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#3A3A3D] disabled:cursor-default disabled:opacity-50 dark:bg-[#E4E4E7] dark:text-[#1C1C1E] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-[#F0F0F2] ${FOCUS}`;

export function PaperStartForm({ onCancel, className }: { onCancel: () => void; className?: string }) {
  const { createPaper } = useWorkspace();
  const [balance, setBalance] = useState("100,000");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const start = async (e: FormEvent) => {
    e.preventDefault();
    const problem = balanceError(balance);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await createPaper(parseBalance(balance)!, null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The paper portfolio could not be started.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={start} className={className}>
      <label htmlFor={inputId} className="block text-fs-13 font-medium leading-fs-20 text-fore">
        Starting balance
      </label>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <div className="flex h-8 w-[180px] items-center gap-1 rounded-md border border-line/[0.12] bg-surface px-2.5 focus-within:border-line/[0.24] dark:bg-raised">
          <span className="text-fs-13 text-quiet">$</span>
          <input
            id={inputId}
            inputMode="decimal"
            autoFocus
            value={balance}
            onChange={(e) => {
              setBalance(formatBalanceInput(e.target.value));
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${inputId}-error` : undefined}
            className="min-w-0 flex-1 bg-transparent text-fs-13 tabular-nums text-fore outline-none"
          />
        </div>
        <button type="submit" disabled={busy} className={PRIMARY_BTN}>
          Start
        </button>
        <button type="button" onClick={onCancel} className={`h-8 rounded-md px-2 text-fs-13 font-medium text-fore-3 transition-colors hover:text-fore ${FOCUS}`}>
          Cancel
        </button>
      </div>
      {error ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1.5 text-fs-12.5 leading-fs-18 text-down">
          {error}
        </p>
      ) : null}
    </form>
  );
}
