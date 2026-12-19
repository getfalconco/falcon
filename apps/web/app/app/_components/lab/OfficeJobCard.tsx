"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Check, Circle, LoaderCircle, Minus, X } from "lucide-react";
import { aboutMinutes, isLiveJob, jobNote, jobStateWord, jobTitle, type CardLang, type OfficeJobRef } from "@/lib/office/job-card";
import type { JobStep, JobView } from "../../../../../../packages/engine/src/office/types.ts";
import { HowIFoundThis } from "./HowIFoundThis";
import { readJob, stepJob } from "./office-client";

/**
 * The card an office_run call shows in the chat (lib/desk/tools/office.ts):
 * the job's real steps as the office records them (jobView), never a made-up
 * progress bar. While the job or a follow-up it set off (research queues a
 * quant test) is left to run, the card drives it one step per request to the
 * interim runner (POST /api/office/job/step, lib/office/runner.ts) and shows
 * the job after each step; an old card, or one the runner calls busy, only
 * reads it (GET /api/office/job/status). A finished job shows "How I found
 * this" for its document, and when this page watched it finish, the chat
 * asks Falcon to summarize it (OfficeJobDone, LabChat). A refused, failed or
 * out-of-credit job shows its plain note.
 */

const STALE_MS = 6 * 60 * 60_000;
const READ_EVERY_MS = 4_000;
const IDLE_STEP_MS = 3_000;

/** Called once when a job this page watched while it was live finishes (LabChat sends Falcon the follow-up). */
export const OfficeJobDone = createContext<((job: JobView) => void) | null>(null);

/** Jobs already reported finished this page visit (one summary each, whichever card saw it). */
const reported = new Set<string>();

function shape(j: JobView): string {
  return `${j.state}:${j.steps.map((s) => `${s.key}:${s.state}`).join("|")}`;
}

function StepIcon({ state }: { state: JobStep["state"] }) {
  if (state === "done") return <Check width={13} height={13} strokeWidth={2} aria-hidden className="text-fore-3" />;
  if (state === "running") return <LoaderCircle width={13} height={13} strokeWidth={2} aria-hidden className="animate-spin text-fore-3 motion-reduce:animate-none" />;
  if (state === "failed") return <X width={13} height={13} strokeWidth={2} aria-hidden className="text-down" />;
  if (state === "skipped") return <Minus width={13} height={13} strokeWidth={2} aria-hidden className="text-faint" />;
  return <Circle width={9} height={9} strokeWidth={2} aria-hidden className="text-faint" />;
}

const STEP_WORDS: Record<CardLang, Record<JobStep["state"], string>> = {
  en: { pending: "not started", running: "in progress", done: "done", failed: "failed", skipped: "skipped" },
  tr: { pending: "başlamadı", running: "sürüyor", done: "bitti", failed: "başarısız", skipped: "atlandı" },
};

export function OfficeJobCard({ job: first, live, lang }: { job: OfficeJobRef; live: boolean; lang: CardLang }) {
  const [view, setView] = useState<JobView>(first);
  const [followUps, setFollowUps] = useState<JobView[]>([]);
  const [offline, setOffline] = useState(false);
  const onDone = useContext(OfficeJobDone);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  // Whether this page saw the job live (its call just streamed, or a read found it moving): only then does a finish ask for a summary.
  const sawLive = useRef(live && isLiveJob(first.state));

  useEffect(() => {
    if (!isLiveJob(first.state)) return;
    const ctl = new AbortController();
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    // A card from hours ago only reads; the runner's own lease keeps two drivers from running one step twice.
    const drive = Date.now() - Date.parse(first.createdAt) < STALE_MS;
    void (async () => {
      let last = "";
      for (let n = 0; n < 400 && !ctl.signal.aborted; n++) {
        const r = drive ? await stepJob(first.id, ctl.signal) : await readJob(first.id, ctl.signal);
        if (ctl.signal.aborted) return;
        if (r && "missing" in r) {
          setOffline(true);
          return;
        }
        if (!r) {
          await wait(READ_EVERY_MS * 2);
          continue;
        }
        const next = r.job;
        if (isLiveJob(next.state)) sawLive.current = true;
        const now = [next, ...r.followUps].map(shape).join("/");
        const moved = now !== last;
        last = now;
        setView(next);
        setFollowUps(r.followUps);
        if (next.state === "done" && sawLive.current && !reported.has(next.id)) {
          reported.add(next.id);
          onDoneRef.current?.(next);
        }
        if (!r.pending) return;
        await wait(r.retryInMs ?? (!drive || r.outcome === "busy" ? READ_EVERY_MS : moved ? 300 : IDLE_STEP_MS));
      }
    })();
    return () => ctl.abort();
    // One loop per job id for the card's life; later stream updates of the same job do not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first.id]);

  const moving = isLiveJob(view.state);
  const note = jobNote(view, lang);
  const minutes = moving ? aboutMinutes(first.expectedMinutes, lang) : null;
  const steps = view.steps;
  return (
    <section
      aria-label={jobTitle(view.queue, view.tickers, lang)}
      className="flex flex-col gap-2 rounded-xl border border-line/[0.08] bg-line/[0.02] px-3.5 py-3 text-fs-13 leading-fs-20"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-fore">{jobTitle(view.queue, view.tickers, lang)}</span>
        <span className={`inline-flex shrink-0 items-center gap-1.5 text-fs-12 ${view.state === "done" ? "text-fore-3" : moving ? "text-fore-4" : "text-down"}`} role="status" aria-live="polite">
          {moving ? <LoaderCircle width={12} height={12} strokeWidth={2} aria-hidden className="animate-spin motion-reduce:animate-none" /> : null}
          {jobStateWord(view.state, lang)}
        </span>
      </div>
      {minutes || first.existing ? (
        <p className="-mt-1 text-fs-12 text-fore-4">
          {first.existing ? (lang === "tr" ? "Bugün zaten yapılmıştı, ücretsiz." : "Already done or running today, at no charge.") : null}
          {first.existing && minutes ? " " : null}
          {minutes}
        </p>
      ) : null}
      {steps.length ? (
        <ol className="flex flex-col gap-1">
          {steps.map((s) => (
            <li key={s.key} className={`flex min-w-0 items-center gap-2 ${s.state === "pending" || s.state === "skipped" ? "text-fore-4" : "text-fore-2"}`}>
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                <StepIcon state={s.state} />
              </span>
              <span className="min-w-0 flex-1">{s.label}</span>
              <span className="sr-only">, {STEP_WORDS[lang][s.state]}</span>
            </li>
          ))}
        </ol>
      ) : moving ? (
        <p className="text-fore-4">{lang === "tr" ? "Ofis işi sıraya aldı." : "The office has the job in its queue."}</p>
      ) : null}
      {offline && moving ? <p className="text-fs-12 text-fore-4">{lang === "tr" ? "İlerleme burada gösterilemiyor; iş ofisin sırasında duruyor." : "Progress cannot be shown here; the job stays in the office's queue."}</p> : null}
      {note && !moving && view.state !== "done" ? <p className="text-fs-12.5 text-fore-3">{note}</p> : null}
      {view.state === "done" && view.resultDocId ? <HowIFoundThis doc={{ id: view.resultDocId, title: "", kind: "" }} lang={lang} /> : null}
      {followUps.length ? (
        <ul className="flex flex-col gap-1 border-t border-line/[0.06] pt-2 text-fs-12.5">
          {followUps.map((f) => (
            <li key={f.id} className="flex min-w-0 flex-col gap-1">
              <span className="flex min-w-0 items-center gap-2 text-fore-3">
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                  <StepIcon state={f.state === "done" ? "done" : isLiveJob(f.state) ? (f.state === "running" ? "running" : "pending") : "failed"} />
                </span>
                <span className="min-w-0 flex-1 truncate">{jobTitle(f.queue, f.tickers, lang)}</span>
                <span className="shrink-0 text-fs-12 text-fore-4">{jobStateWord(f.state, lang)}</span>
              </span>
              {f.state === "done" && f.resultDocId ? (
                <span className="pl-6">
                  <HowIFoundThis doc={{ id: f.resultDocId, title: "", kind: "" }} lang={lang} />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
