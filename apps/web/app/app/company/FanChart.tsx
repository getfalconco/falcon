"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { fullDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { about, level, price } from "./bars";
import styles from "./company.module.css";
import type { Fan, Points } from "./projection";

const range = ({ p10, p25, p50, p75, p90 }: Points) => [`Middle ${about(p50)}`, `Half: ${about(p25)} to ${about(p75)}`, `8 of 10: ${about(p10)} to ${about(p90)}`];

/** The last year as a line, then the projection opening from its day on: half of the outcomes darker, 8 of 10 lighter. */
export default function FanChart({ fan, name }: { fan: Fan; name: string }) {
  const { past, ends, levels, now, months3 } = fan;
  /** A place among the closes, or one of the two days that are projected. */
  const all = [...past.map((p) => ({ at: p.at, title: price(p.close), lines: [fullDate(p.day)] })), { at: months3, title: "In 3 months", lines: range(ends.months3) }, { at: 100, title: "In 12 months", lines: range(ends.months12) }];
  const [on, setOn] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  const here = on === null ? null : all[on];

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const at = (100 * (e.clientX - left)) / width;
    // Between the two days nothing is projected, so the nearer one of them is read.
    const some = at > now + 1 ? [all.length - 2, all.length - 1] : past.map((_, i) => i);
    setByKey(false);
    setOn(some.reduce((best, i) => (Math.abs(all[i].at - at) < Math.abs(all[best].at - at) ? i : best), some[0]));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const from = on ?? all.length - 3;
    const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: all.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setOn(Math.max(0, Math.min(all.length - 1, next)));
  };

  const step = levels.length > 1 ? levels[1].value - levels[0].value : 1;
  return (
    <>
      <ul className={styles.legend}>
        <li>
          <i data-of="line" />
          Closes
        </li>
        <li>
          <i data-of="half" />
          Half of the outcomes
        </li>
        <li>
          <i data-of="most" />8 of 10
        </li>
        <li>
          <i data-of="middle" />
          Middle
        </li>
      </ul>
      <div className={styles.chart}>
        <div
          className={`${styles.plot} ${styles.fan}`}
          tabIndex={0}
          role="application"
          aria-label={`The closes of ${name} over the last year and how wide its price may lie in 3 and in 12 months. The numbers are in the sentences beside it. The left and right arrows read it.`}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setOn(null)}
          onBlur={() => setOn(null)}
          onKeyDown={onKeyDown}
        >
          {levels.map((l) => (
            <span key={l.value} className={styles.level} style={{ top: `${l.at}%` }}>
              <span>{level(l.value, step)}</span>
            </span>
          ))}
          <span className={styles.until} style={{ left: `${months3}%` }} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path className={styles.most} d={fan.most} />
            <path className={styles.half} d={fan.half} />
            <path className={styles.middle} d={fan.middle} vectorEffect="non-scaling-stroke" />
            <path className={styles.line} d={fan.before} vectorEffect="non-scaling-stroke" />
            {fan.since && <path className={styles.line} d={fan.since} vectorEffect="non-scaling-stroke" />}
          </svg>
          {here && (
            <>
              <span className={styles.cross} style={{ left: `${here.at}%` }} />
              <span className={styles.tip} style={here.at > 50 ? { right: `calc(${100 - here.at}% + 10px)` } : { left: `calc(${here.at}% + 10px)` }}>
                <b>{here.title}</b>
                {here.lines.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </span>
            </>
          )}
        </div>
        <div className={styles.ends} aria-hidden>
          <span>{fullDate(fan.from)}</span>
          <span style={{ left: `${now}%` }}>{fullDate(fan.day)}</span>
          <span style={{ left: `${months3}%` }}>
            3 mo<i>nths</i>
          </span>
          <span>
            12 mo<i>nths</i>
          </span>
        </div>
      </div>
      <span className={shared.announced} aria-live="polite">
        {byKey && here && [here.title, ...here.lines].join(", ")}
      </span>
    </>
  );
}
