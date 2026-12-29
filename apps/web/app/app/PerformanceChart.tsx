"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { BOX, drawLine } from "./chart-line";
import { indexAt, type DayValue } from "./chart-range";
import { placeNotes, type Note, type Side } from "./notes";
import styles from "./overview.module.css";
import { longDate, money, shortDate } from "./portfolio";
import shared from "./portfolio.module.css";

/** Where a position was opened. */
export type Opening = { id: string; name: string; short: boolean; opened: string; /** Still held. */ open: boolean };

/** Dates under the chart. */
const DATES = 6;
/** Trades of one day that the label names. */
const NAMED = 3;
const percent = (part: number, whole: number) => `${(100 * part) / whole}%`;
const what = ({ short, name }: Opening) => `${short ? "Shorted" : "Bought"} ${name}`;

/** The dashed line over the whole height, and the label beside it: on the side with more room, and always inside. */
function Pointer({ x, side, children }: { x: string; side: "left" | "right"; children: ReactNode }) {
  const room = side === "right" ? `calc(${x} + 12px)` : `calc(100% - ${x} + 12px)`;
  return (
    <div className={styles.pointer} aria-hidden>
      <span className={styles.cross} style={{ left: x }} />
      <div className={styles.label} style={side === "right" ? { gridTemplateColumns: `minmax(0, ${room}) auto` } : { gridTemplateColumns: `auto minmax(0, ${room})`, justifyContent: "end" }}>
        <p data-side={side}>{children}</p>
      </div>
    </div>
  );
}

/** Room for the labels of the markers, over the drawing. */
const ROOM = 50;

/** Results and officers' trades at companies held on that day: a line down to the value, and its label at the top where it fits. */
function Notes({ notes, left, height }: { notes: Note[]; /** The place of a day, as a share and in pixels. */ left: (date: string) => number; height: (date: string) => number }) {
  const box = useRef<HTMLUListElement>(null);
  /** Nothing is shown before the widths are known. */
  const [sides, setSides] = useState<(Side | null)[]>([]);
  useEffect(() => {
    const list = box.current!;
    const labels = [...list.children] as HTMLElement[];
    // It tells the sizes at once, and again when the page or its font changes them.
    const sizes = new ResizeObserver(() => setSides(placeNotes(labels.map((label, i) => ({ x: left(notes[i].date) * list.clientWidth, width: label.offsetWidth })), list.clientWidth)));
    for (const element of [list, ...labels]) sizes.observe(element);
    return () => sizes.disconnect();
    // The places of the days are the same as long as the notes are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);
  return (
    <ul ref={box} className={styles.notes} aria-label="Events at companies you held">
      {notes.map(({ date, text }, i) => (
        <li key={`${date} ${text}`} data-side={sides[i] ?? undefined} style={{ ...(sides[i] === "left" ? { right: `${100 - 100 * left(date)}%` } : { left: `${100 * left(date)}%` }), height: ROOM + height(date) }}>
          <i>{shortDate(date)}</i>
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

type Props = { days: DayValue[]; notes: Note[]; openings: Opening[]; /** The trade that is pointed at, here or in the table. */ picked: string | null; onPick: (id: string | null) => void };

/** The value at every close against that of the first day, and a square on each day with a new position. Drawn in shares of its box, so it needs no measuring. */
export default function PerformanceChart({ days, notes, openings, picked, onPick }: Props) {
  const id = useId();
  /** The day under the pointer or the arrow keys. */
  const [at, setAt] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  const values = days.map((d) => d.value);
  const last = days.length - 1;
  const { sides, x, y, start, top, bottom } = drawLine(values);
  const left = (i: number) => percent(x(i), BOX.width);
  const height = (i: number) => percent(y(values[i]), BOX.height);

  const dayOf = (date: string) => days.findIndex((d) => d.date === date);

  const marks = days.flatMap(({ date }, i) => {
    const opened = openings.filter((o) => o.opened === date);
    return opened.length > 0 ? [{ i, date, opened }] : [];
  });
  const mark = marks.find((m) => m.opened.some((o) => o.id === picked));
  /** The one that is pointed at comes first. */
  const named = mark && [...mark.opened].sort((a, b) => Number(b.id === picked) - Number(a.id === picked));
  const shown = mark?.i ?? at;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onPick(null);
    setByKey(false);
    setAt(indexAt(e.clientX - box.left, box.width / Math.max(1, last), last));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next = { ArrowLeft: at === null ? last : at - 1, ArrowRight: at === null ? last : at + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setAt(Math.max(0, Math.min(last, next)));
  };

  const dates = [...new Set(Array.from({ length: DATES }, (_, i) => Math.round((i * last) / (DATES - 1))))];
  return (
    <>
      <div className={styles.chartBox}>
      {notes.length > 0 && <Notes notes={notes} left={(date) => x(dayOf(date)) / BOX.width} height={(date) => y(values[dayOf(date)])} />}
      <div className={styles.chart}>
        <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} preserveAspectRatio="none" aria-hidden>
          <defs>
            {(["up", "down"] as const).map((side) => (
              <linearGradient key={side} id={`${id}${side}`} className={styles[side]} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={side === "up" ? top : bottom} y2={start}>
                <stop offset="0" stopColor="currentColor" stopOpacity="0.34" />
                <stop offset="0.55" stopColor="currentColor" stopOpacity="0.12" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {sides.map(({ side, line, area }) => (
            <g key={side} className={styles[side]}>
              {area && <path d={area} fill={`url(#${id}${side})`} />}
              <path className={styles.line} d={line} />
            </g>
          ))}
          <path className={styles.start} d={`M0 ${start}H${BOX.width}`} />
        </svg>
        <div
          className={styles.reader}
          tabIndex={0}
          role="application"
          aria-label={`Portfolio value from ${longDate(days[0].date)} to ${longDate(days[last].date)}: at first ${money(values[0])}, lowest ${money(Math.min(...values))}, highest ${money(Math.max(...values))}, now ${money(values[last])}. The left and right arrows read it.`}
          onPointerMove={point}
          onPointerDown={point}
          // What a tap showed stays after the finger is lifted.
          onPointerLeave={(e) => e.pointerType !== "touch" && setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={onKeyDown}
        />
        {shown !== null && <Pointer x={left(shown)} side={shown > last / 2 ? "left" : "right"}>
            {named ? (
              <>
                {named.slice(0, NAMED).map((o, i) => (
                  <span key={o.id}>
                    {i === 0 && <i>{shortDate(o.opened)}</i>} {what(o)}
                  </span>
                ))}
                {named.length > NAMED && <i>and {named.length - NAMED} more</i>}
              </>
            ) : (
              <span>
                <i>{shortDate(days[shown].date)}</i> {money(values[shown])}
              </span>
            )}
          </Pointer>}
        {!mark && at !== null && <span className={styles.here} style={{ left: left(at), top: height(at) }} aria-hidden />}
        {marks.map((m) => {
          const pick = () => {
            setAt(null);
            onPick(m.opened[0].id);
          };
          return (
            <button
              key={m.date}
              type="button"
              className={styles.mark}
              style={{ left: left(m.i), top: height(m.i) }}
              data-open={m.opened.some((o) => o.open) || undefined}
              data-on={m === mark || undefined}
              aria-label={`${shortDate(m.date)} ${m.opened.map((o) => `${what(o)}, ${o.open ? "still open" : "closed"}`).join("; ")}`}
              onPointerEnter={pick}
              onPointerLeave={(e) => e.pointerType !== "touch" && onPick(null)}
              onFocus={pick}
              onBlur={() => onPick(null)}
              onClick={pick}
            >
              <span />
            </button>
          );
        })}
      </div>
      </div>
      <div className={styles.dates} aria-hidden>
        {dates.map((i) => (
          <span key={i}>{shortDate(days[i].date)}</span>
        ))}
      </div>
      <span className={shared.announced} aria-live="polite">
        {byKey && at !== null && `${longDate(days[at].date)}: ${money(values[at])}`}
      </span>
    </>
  );
}
