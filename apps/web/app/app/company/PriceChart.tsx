"use client";

import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { KINDS, isKind } from "../after/kinds";
import { indexAt, monthsBefore } from "../chart-range";
import data from "../data/data.module.css";
import { secPage } from "../events/types";
import { fullDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { level, price, stepOf } from "./bars";
import styles from "./company.module.css";
import type { Closes, Mark } from "./prices";

const RANGES = { "1M": 1, "6M": 6, "1Y": 12, All: 0 } as const;
type Range = keyof typeof RANGES;
/** An event this many pixels from the pointer is meant. A finger is less exact. */
const [REACH, FINGER] = [9, 18];
const nameOf = (type: string) => (isKind(type) ? KINDS[type].name : type);
const namesOf = (mark: Mark) => [...new Set(mark.filed.map((f) => nameOf(f.type)))];

/** What was filed on the day of a mark, under the chart. */
function Filed({ mark, step, onClose }: { mark: Mark; step: (by: 1 | -1) => (() => void) | null; onClose: () => void }) {
  const [before, after] = [step(-1), step(1)];
  return (
    <div className={styles.filed} role="group" aria-label="The event that is marked">
      <ul>
        {mark.filed.map((f, i) => (
          <li key={`${f.url} ${i}`}>
            <b>{nameOf(f.type)}</b>
            <span className={styles.on}>{fullDate(f.on)}</span>
            <p>
              {f.text}{" "}
              {secPage(f.url) && (
                <a className={data.source} href={f.url} target="_blank" rel="noopener noreferrer">
                  Read it at SEC
                  <HugeiconsIcon icon={LinkSquare02Icon} size={12} strokeWidth={1.75} aria-hidden />
                </a>
              )}
            </p>
          </li>
        ))}
      </ul>
      <span className={data.steps}>
        <button type="button" className={data.step} aria-label="Earlier event" disabled={!before} data-off={!before || undefined} onClick={before ?? undefined}>
          <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={data.step} aria-label="Later event" disabled={!after} data-off={!after || undefined} onClick={after ?? undefined}>
          <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={data.step} aria-label="Close" onClick={onClose}>
          <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={2} />
        </button>
      </span>
    </div>
  );
}

/** Only for those who may see prices: the page sends nobody else any closes. Drawn in shares of its box, so it needs no measuring. */
export default function PriceChart({ days, closes, cuts, marks, name }: Closes & { name: string }) {
  const last = closes.length - 1;
  const startOf = (range: Range) => (range === "All" ? 0 : Math.max(0, days.findIndex((d) => d >= monthsBefore(days[last], RANGES[range]))));
  const isThere = (range: Range) => range === "All" || days[0] <= monthsBefore(days[last], RANGES[range]);
  const [range, setRange] = useState<Range>(isThere("1Y") ? "1Y" : "All");
  const [at, setAt] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  /** The day whose events are open. */
  const [open, setOpen] = useState<number | null>(null);

  const first = Math.min(startOf(range), last - 1);
  const known = closes.slice(first).filter((n): n is number => n !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const step = stepOf(high - low || high || 1);
  const from = Math.max(0, Math.floor(low / step));
  const to = Math.max(from + 1, Math.ceil(high / step));
  const x = (i: number) => (100 * (i - first)) / (last - first);
  const y = (n: number) => 100 * (1 - (n / step - from) / (to - from));
  const shown = marks.filter((m) => m.at >= first);

  // A day without trading does not break the line, a day from which the prices are others does.
  let pen = "M";
  const line = closes
    .slice(first)
    .map((n, k) => {
      if (cuts.includes(first + k)) pen = "M";
      if (n === null) return "";
      const point = `${pen}${x(first + k).toFixed(3)} ${y(n).toFixed(2)}`;
      pen = "L";
      return point;
    })
    .join("");
  /** The close on a day, or the last one before it. */
  const closeAt = (i: number) => closes.slice(first, i + 1).findLast((n) => n !== null) ?? known[0];

  const placeOf = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - left;
    const away = (i: number) => Math.abs((x(i) / 100) * width - px);
    const near = shown.map((m) => m.at).sort((a, b) => away(a) - away(b))[0];
    const mark = near !== undefined && away(near) <= (e.pointerType === "mouse" ? REACH : FINGER);
    return { at: mark ? near : first + indexAt(px, width / (last - first), last - first), mark };
  };
  const point = (e: PointerEvent<HTMLDivElement>) => {
    setByKey(false);
    setAt(placeOf(e).at);
  };
  const stepTo = (from: number, by: 1 | -1) => (by === 1 ? shown.find((m) => m.at > from) : shown.findLast((m) => m.at < from))?.at;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.target !== e.currentTarget) return;
    const now = at ?? last;
    if ((e.key === "Enter" || e.key === " ") && at !== null && shown.some((m) => m.at === at)) {
      e.preventDefault();
      return setOpen(at);
    }
    const next = { ArrowLeft: at === null ? last : now - 1, ArrowRight: now + 1, Home: first, End: last, ArrowUp: stepTo(at ?? last + 1, -1), ArrowDown: stepTo(now, 1) }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setAt(Math.max(first, Math.min(last, next)));
  };

  const here = at === null ? undefined : shown.find((m) => m.at === at);
  const opened = shown.find((m) => m.at === open);
  const said = at === null ? "" : `${fullDate(days[at])}: ${closes[at] === null ? "no trading" : price(closes[at]!)}${here ? `, ${namesOf(here).join(", ")}. Enter opens it` : ""}`;
  return (
    <>
      <div className={shared.joined} role="group" aria-label="Days shown">
        {(Object.keys(RANGES) as Range[]).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={r === range}
            disabled={!isThere(r)}
            title={isThere(r) ? undefined : "It has not traded for that long"}
            onClick={() => {
              setRange(r);
              setOpen(null);
            }}
          >
            {r}
          </button>
        ))}
      </div>
      <div className={styles.chart}>
        <div
          className={styles.plot}
          tabIndex={0}
          role="application"
          aria-label={`Daily closes of ${name} from ${fullDate(days[first])} to ${fullDate(days[last])}: from ${price(low)} to ${price(high)}, last ${price(closes[last]!)}. The left and right arrows read it, up and down go from event to event, Enter opens one.`}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setAt(null)}
          onClick={(e) => {
            const { at, mark } = placeOf(e as unknown as PointerEvent<HTMLDivElement>);
            if (mark) setOpen(at);
          }}
          onBlur={() => setAt(null)}
          onKeyDown={onKeyDown}
          data-mark={here ? "" : undefined}
        >
          {Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step).map((n) => (
            <span key={n} className={styles.level} style={{ top: `${y(n)}%` }}>
              <span>{level(n, step)}</span>
            </span>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path className={styles.line} d={line} vectorEffect="non-scaling-stroke" />
          </svg>
          {shown.map((m) => (
            <span key={m.at} className={styles.dot} style={{ left: `${x(m.at)}%`, top: `${y(closeAt(m.at))}%` }} data-on={m.at === at || m.at === open || undefined} />
          ))}
          {at !== null && (
            <>
              <span className={styles.cross} style={{ left: `${x(at)}%` }} />
              {closes[at] !== null && !here && <span className={styles.here} style={{ left: `${x(at)}%`, top: `${y(closes[at]!)}%` }} />}
              <span className={styles.tip} style={x(at) > 50 ? { right: `calc(${100 - x(at)}% + 10px)` } : { left: `calc(${x(at)}% + 10px)` }}>
                <b>{closes[at] === null ? "No trading" : price(closes[at]!)}</b>
                <span>{fullDate(days[at])}</span>
                {here &&
                  namesOf(here).map((t) => (
                    <span key={t} className={styles.event}>
                      {t}
                    </span>
                  ))}
              </span>
            </>
          )}
        </div>
        <div className={styles.dates} aria-hidden>
          {[0, 0.25, 0.5, 0.75, 1].map((share) => (
            <span key={share}>{fullDate(days[first + Math.round(share * (last - first))])}</span>
          ))}
        </div>
      </div>
      {opened && (
        <Filed
          mark={opened}
          step={(by) => {
            const next = stepTo(opened.at, by);
            return next === undefined ? null : () => setOpen(next);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      <span className={shared.announced} aria-live="polite">
        {byKey && said}
      </span>
    </>
  );
}
