"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { indexAt } from "../chart-range";
import { fullDate, money } from "../portfolio";
import shared from "../portfolio.module.css";
import styles from "./company.module.css";
import type { Closes } from "./load";

/** The first round step (1, 2, 2.5 or 5 times a power of ten) that splits the range into at most four. */
function stepOf(range: number) {
  const power = 10 ** Math.floor(Math.log10(range / 4));
  return [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n * 4 >= range * 0.999)!;
}

/** An event this many pixels from the pointer is meant. */
const REACH = 8;
/** Below a dollar two digits are not enough. */
const price = (n: number) => money(n, { decimals: n < 1 ? 4 : 2 });
const nameOf = (type: string) => type[0].toUpperCase() + type.slice(1);

/** For the owner only: the page sends nobody else any closes. Drawn in shares of its box, so it needs no measuring. */
export default function CloseChart({ days, closes, cuts, marks, name }: Closes & { name: string }) {
  const [at, setAt] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  const known = closes.filter((n): n is number => n !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const step = stepOf(high - low || high || 1);
  const from = Math.max(0, Math.floor(low / step));
  const to = Math.max(from + 1, Math.ceil(high / step));
  const last = closes.length - 1;
  const x = (i: number) => (100 * i) / last;
  const y = (n: number) => 100 * (1 - (n / step - from) / (to - from));

  // A day without trading does not break the line, a day from which the prices are others does.
  let pen = "M";
  const line = closes
    .map((n, i) => {
      if (cuts.includes(i)) pen = "M";
      if (n === null) return "";
      const point = `${pen}${x(i).toFixed(3)} ${y(n).toFixed(2)}`;
      pen = "L";
      return point;
    })
    .join("");
  /** The close on a day, or the last one before it. */
  const closeAt = (i: number) => closes.slice(0, i + 1).findLast((n) => n !== null) ?? closes.find((n) => n !== null)!;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - left;
    const away = (i: number) => Math.abs((x(i) / 100) * width - px);
    const near = marks.map((m) => m.at).sort((a, b) => away(a) - away(b))[0];
    setByKey(false);
    setAt(near !== undefined && away(near) <= REACH ? near : indexAt(px, width / last, last));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const now = at ?? last;
    const next = { ArrowLeft: at === null ? last : now - 1, ArrowRight: now + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setAt(Math.max(0, Math.min(last, next)));
  };

  const types = at === null ? [] : (marks.find((m) => m.at === at)?.types ?? []);
  const said = at === null ? "" : `${fullDate(days[at])}: ${closes[at] === null ? "no trading" : price(closes[at]!)}${types.length > 0 ? `, ${types.map(nameOf).join(", ")}` : ""}`;
  return (
    <div className={styles.chart}>
      <div
        className={styles.plot}
        tabIndex={0}
        role="application"
        aria-label={`Daily closes of ${name} from ${fullDate(days[0])} to ${fullDate(days[last])}: from ${price(low)} to ${price(high)}, last ${price(closes[last]!)}. The left and right arrows read it.`}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step).map((n) => (
          <span key={n} className={styles.level} style={{ top: `${y(n)}%` }}>
            <span>{money(n, { decimals: Number.isInteger(step) ? 0 : step > 0.1 ? 2 : 4 })}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={line} vectorEffect="non-scaling-stroke" />
        </svg>
        {marks.map((m) => (
          <span key={m.at} className={styles.dot} style={{ left: `${x(m.at)}%`, top: `${y(closeAt(m.at))}%` }} data-on={m.at === at || undefined} />
        ))}
        {at !== null && (
          <>
            <span className={styles.cross} style={{ left: `${x(at)}%` }} />
            {closes[at] !== null && types.length === 0 && <span className={styles.here} style={{ left: `${x(at)}%`, top: `${y(closes[at]!)}%` }} />}
            <span className={styles.tip} style={at > last / 2 ? { right: `calc(${100 - x(at)}% + 10px)` } : { left: `calc(${x(at)}% + 10px)` }}>
              <b>{closes[at] === null ? "No trading" : price(closes[at]!)}</b>
              <span>{fullDate(days[at])}</span>
              {types.map((t) => (
                <span key={t} className={styles.event}>
                  {nameOf(t)}
                </span>
              ))}
            </span>
          </>
        )}
      </div>
      <div className={styles.dates} aria-hidden>
        {[0, 0.25, 0.5, 0.75, 1].map((share) => (
          <span key={share}>{fullDate(days[Math.round(share * last)])}</span>
        ))}
      </div>
      <span className={shared.announced} aria-live="polite">
        {byKey && said}
      </span>
    </div>
  );
}
