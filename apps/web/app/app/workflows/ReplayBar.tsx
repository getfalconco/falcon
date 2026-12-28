"use client";

import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import ReloadIcon from "@hugeicons/core-free-icons/ReloadIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useState } from "react";
import { fullTime } from "../portfolio";
import shared from "../portfolio.module.css";
import { SecLink, dayOf } from "./Numbers";
import type { Replay } from "./editing";
import type { Run, Way } from "./evidence";
import styles from "./workflows.module.css";

/** How long each box is on its own before the next one lights up. */
const PACE = 750;

const acted = (way: Way) => way.steps.some((s) => s.entry);
type Filter = "acted" | "stopped";

/** Plays events from the latest run. A new run ends a replay, for its numbers would no longer be those on the page. */
export function useReplay(run: Run | null) {
  const [playing, setPlaying] = useState<{ run: Run; id: string; shown: number; filter: Filter } | null>(null);
  const current = playing && playing.run === run ? playing : null;
  const way = current ? run!.ways.find((w) => w.event.id === current.id) : undefined;
  const length = way?.steps.length ?? 0;

  useEffect(() => {
    if (!current || current.shown >= length) return;
    const timer = setTimeout(() => setPlaying((p) => p && { ...p, shown: p.shown + 1 }), PACE);
    return () => clearTimeout(timer);
  }, [current, length]);

  const play = useCallback(
    (way: Way) => {
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      setPlaying({ run: run!, id: way.event.id, shown: still ? way.steps.length : 1, filter: acted(way) ? "acted" : "stopped" });
    },
    [run],
  );
  const start = () => {
    const way = run && (run.ways.findLast(acted) ?? run.ways.at(-1));
    if (way) play(way);
  };
  const replay: Replay | null = way ? { way, shown: current!.shown } : null;
  return { replay, play, start, stop: () => setPlaying(null), possible: (run?.ways.length ?? 0) > 0 };
}

/** The event being replayed, with the way to the ones before and after it. */
export default function ReplayBar({ run, replay: { way, shown }, names, onPlay, onStop }: { run: Run; replay: Replay; names: Record<string, string>; onPlay: (way: Way) => void; onStop: () => void }) {
  const { event, company, steps } = way;
  const went = acted(way);
  const like = run.ways.filter((w) => acted(w) === went);
  const at = like.indexOf(way);
  const other = run.ways.findLast((w) => acted(w) !== went);
  const over = shown >= steps.length;
  const last = steps[shown - 1];
  const verdict = !over ? `At ${names[last.box]}` : went ? `Reached ${steps.filter((s) => s.entry).map((s) => names[s.box]).join(" and ")}` : last.passed ? `Ended at ${names[last.box]}` : `Stopped at ${names[last.box]}`;
  return (
    <section className={styles.replay} aria-label="Replay">
      <div className={styles.replayHead}>
        <div className={shared.joined} role="group" aria-label="Which events">
          <button type="button" aria-pressed={went} disabled={!went && !other} onClick={() => !went && onPlay(other!)}>
            Reached an action
          </button>
          <button type="button" aria-pressed={!went} disabled={went && !other} onClick={() => went && onPlay(other!)}>
            Stopped before
          </button>
        </div>
        <button type="button" className={shared.small} aria-label="End replay" onClick={onStop}>
          <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={2} />
        </button>
      </div>
      <p className={styles.replayEvent}>
        <span className={`${shared.ticker} ${shared.flat}`}>{event.ticker}</span>
        <strong>{company}</strong>
      </p>
      <p>{event.text}</p>
      {event.url && (
        <p>
          <SecLink url={event.url} />
        </p>
      )}
      <p className={styles.replayTime}>{event.dayOnly ? dayOf(event.lockedAt) : `${fullTime(event.lockedAt)} New York`}</p>
      <div className={styles.replayFoot}>
        <p role="status">{verdict}</p>
        <button type="button" className={shared.small} aria-label="Play again" title="Play again" onClick={() => onPlay(way)}>
          <HugeiconsIcon icon={ReloadIcon} size={13} strokeWidth={2} />
        </button>
        <button type="button" className={shared.small} aria-label="Earlier event" title="Earlier event" aria-disabled={at === 0 || undefined} onClick={() => at > 0 && onPlay(like[at - 1])}>
          <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} />
        </button>
        <span className={styles.replayCount}>
          {at + 1} of {like.length}
        </span>
        <button type="button" className={shared.small} aria-label="Later event" title="Later event" aria-disabled={at === like.length - 1 || undefined} onClick={() => at < like.length - 1 && onPlay(like[at + 1])}>
          <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2} />
        </button>
      </div>
    </section>
  );
}
