"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, X } from "lucide-react";
import { MAX_THESIS_CHARS, morningLine, nothingLine, type Finding, type FirstLook, type Lineage } from "@/lib/first-look/shared";
import { Fold } from "../../../hedgefund/_components/RunCard";
import { ICON_STROKE } from "../Sidebar";

/**
 * Falcon's first message (lib/first-look/shared.ts), what Today's
 * "Your portfolio is being processed" card expands into when the office run
 * ends (ProcessingCard.tsx): "Here's what I found", up to three findings,
 * each with its key number, source and time and a "How I found this" fold
 * with that finding's lineage (sources read, analysis, test, checks, in Falcon
 * Fund's lineage folds, RunCard Fold), then one question about the largest
 * holding with a reply box. Sending opens Falcon AI with the conversation and
 * keeps the answer as the member's thesis (office-run.tsx answer); the card
 * then shrinks to one line (MorningLine).
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/** The cards' dark gray button (TodayHome START_BTN), smaller. */
export const SEND_BTN = `inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#2B2B2D] text-white transition-colors hover:bg-[#3A3A3D] disabled:cursor-default disabled:opacity-40 disabled:hover:bg-[#2B2B2D] dark:bg-[#E4E4E7] dark:text-[#1C1C1E] dark:hover:bg-[#F0F0F2] ${FOCUS}`;

/** "Dec 18, 2026, 4:00 PM" in the member's time zone; a bare date stays a date. */
function when(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The close X at a card's top right (as the stack's other cards have). */
export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Dismiss"
      title="Dismiss"
      onClick={onClick}
      className={`absolute right-3 top-3 z-10 inline-flex h-7 w-7 items-center justify-center rounded-md text-fore-4 transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}
    >
      <X width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
    </button>
  );
}

function LineageView({ lineage }: { lineage: Lineage }) {
  return (
    <div className="mt-2 rounded-lg border border-line/[0.08] px-3 pb-1 text-fs-12.5 leading-fs-18 text-quiet [&>details:first-child]:border-t-0">
      <Fold title={`Sources read (${lineage.sources.length})`} tone="app" open>
        <ul className="space-y-2">
          {lineage.sources.map((s, i) => (
            <li key={i}>
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-fore underline decoration-line/30 underline-offset-2 hover:decoration-fore">
                  {s.label}
                </a>
              ) : (
                <span className="text-fore">{s.label}</span>
              )}
              <span className="ml-1.5 whitespace-nowrap text-fs-11.5 text-fore-4">{when(s.asOf)}</span>
              {s.quote ? <p className="mt-0.5 border-l-2 border-line/[0.12] pl-2 text-fs-12 text-fore-3">&ldquo;{s.quote}&rdquo;</p> : null}
            </li>
          ))}
        </ul>
      </Fold>
      <Fold title="Analysis" tone="app">
        <ol className="list-decimal space-y-1 pl-4">
          {lineage.analysis.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ol>
        <table className="mt-3 w-full text-left text-fs-12">
          <thead className="text-fs-11 text-fore-4">
            <tr>
              <th className="py-1 pr-3 font-normal">Figure</th>
              <th className="py-1 pr-3 font-normal">Value</th>
              <th className="py-1 font-normal">Source and time</th>
            </tr>
          </thead>
          <tbody>
            {lineage.facts.map((f, i) => (
              <tr key={i} className="border-t border-line/[0.06] align-top">
                <td className="py-1 pr-3">{f.label}</td>
                <td className="whitespace-nowrap py-1 pr-3 tabular-nums text-fore">{f.value}</td>
                <td className="py-1 text-fore-4">
                  {f.source}, {when(f.asOf)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Fold>
      <Fold title="Test" tone="app">
        <p>{lineage.test}</p>
      </Fold>
      <Fold title="Checks" tone="app">
        <ul className="space-y-1">
          {lineage.checks.map((c, i) => (
            <li key={i} className="flex gap-1.5">
              <Check width={14} height={14} strokeWidth={ICON_STROKE} className={`mt-0.5 shrink-0 ${c.ok ? "text-fore-3" : "text-fore-4"}`} aria-hidden />
              <span>{c.text}</span>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}

function FindingItem({ f }: { f: Finding }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <p className="text-fs-14 font-semibold leading-fs-20 text-fore">{f.title}</p>
      <p className="mt-1 text-fs-13.5 leading-fs-20 text-quiet">{f.body}</p>
      <p className="mt-1.5 text-fs-12 leading-fs-18 text-fore-4">
        {f.key.label}: <span className="font-medium tabular-nums text-fore-3">{f.key.value}</span>. {f.key.source}, {when(f.key.asOf)}.
      </p>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={`mt-1 rounded text-fs-12 text-fore-3 underline decoration-line/30 underline-offset-2 transition-colors hover:text-fore hover:decoration-fore ${FOCUS}`}>
        How I found this
      </button>
      <div id={id} hidden={!open}>
        {open ? <LineageView lineage={f.lineage} /> : null}
      </div>
    </li>
  );
}

/** The expanded card's content: header, findings (or the one line), the question and its reply box. */
export function FirstLookBody({ look, onAnswer }: { look: FirstLook; onAnswer: (text: string) => void }) {
  const [text, setText] = useState("");
  const replyId = useId();
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (text.trim()) onAnswer(text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
  };
  return (
    <div className="w-full">
      <h2 id="today-processing-title" className="pr-10 text-fs-16 font-semibold leading-fs-22 text-fore">
        Here&apos;s what I found
      </h2>
      {look.findings.length ? (
        <ol className="mt-3 divide-y divide-line/[0.08]">
          {look.findings.map((f) => (
            <FindingItem key={f.id} f={f} />
          ))}
        </ol>
      ) : (
        <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">{nothingLine(look.morningNote)}</p>
      )}
      {look.question ? (
        <form onSubmit={send} className="mt-4 border-t border-line/[0.08] pt-4">
          <label htmlFor={replyId} className="block text-fs-13.5 leading-fs-20 text-fore">
            {look.question.text}
          </label>
          <div className="mt-2.5 flex items-end gap-2 rounded-lg border border-line/[0.1] bg-surface p-1.5 pl-3 focus-within:border-line/[0.2] dark:bg-surface-3">
            <textarea
              id={replyId}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MAX_THESIS_CHARS))}
              onKeyDown={onKey}
              rows={1}
              placeholder="Your reason, in a sentence or two"
              className="max-h-28 min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-fs-13.5 leading-fs-20 text-fore outline-none placeholder:text-faint [field-sizing:content]"
            />
            <button type="submit" aria-label="Send" title="Send" disabled={!text.trim()} className={SEND_BTN}>
              <ArrowUp width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** What the card shrinks to once the member has answered. */
export function MorningLine({ morningNote }: { morningNote: string }) {
  return (
    <div className="flex w-full items-center">
      <p id="today-processing-title" className="pr-10 text-fs-13.5 font-medium leading-fs-20 text-fore">
        {morningLine(morningNote)}
      </p>
    </div>
  );
}
