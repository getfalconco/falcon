"use client";

import Link from "next/link";
import { Fragment, useState, type KeyboardEvent, type MouseEvent } from "react";
import { secPage } from "../events/types";
import { direction, fullDate, percent, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import { endName, level, price, priceAt, stepOf } from "./bars";
import type { Shown } from "./Chart";
import styles from "./company.module.css";
import type { Closes } from "./prices";

/** What is drawn of a Falcon Forecast. `month`: "Dec 2027". */
export type Ahead = { months3: number; low: number; mid: number; high: number; /** Of the day it starts from. */ close: number; month: string };

const HEIGHT = 380;
/** The closes have this much of the width when there is a forecast to the right of them, and its third month is a quarter of the rest. */
const NOW = 68;
const SOON = NOW + (100 - NOW) / 4;
/** A click so many pixels beside a square still means it. */
const REACH = 22;
/** A forecast far above every close would press the closes flat: its line then leaves the chart at the top. */
const MOST = 2.5;

export const tone = (now: number, before: number) => (now === before ? "same" : now > before ? "up" : "down");

/** The days under a chart: five of them, or fewer on a phone. */
export function Dates({ days, width, children }: { days: string[]; width: number; children?: React.ReactNode }) {
  const last = days.length - 1;
  const long = Date.parse(days[last]) - Date.parse(days[0]) > 400 * 86_400_000;
  const shares = days.length > 4 ? [0, 0.25, 0.5, 0.75, 1] : [0, 1];
  return (
    <div className={styles.dates} aria-hidden>
      {shares.map((share, i) => (
        <span key={share} data-place={i === 0 ? "first" : share === 1 && width === 100 ? "last" : undefined} data-wide={(i > 0 && (share < 1 || width < 100)) || undefined} style={{ left: `${share * width}%` }}>
          {(long ? endName : shortDate)(days[Math.round(share * last)])}
        </span>
      ))}
      {children}
    </div>
  );
}

/** What happened on a marked day, on a stem that stands on its square. */
function Card({ mark: { filed, trades }, day, left, top, onClose }: { mark: Shown; day: string; left: number; top: number; onClose: () => void }) {
  const next = filed.find((f) => f.next)?.next;
  const move = next && percent(next.move, { plus: true, decimals: 1 });
  return (
    <>
      <span className={styles.stem} style={{ left: `${left}%`, height: Math.max(0, top - 14) }} />
      <div className={styles.card} style={{ left: `${left}%` }} data-side={left > 34 ? "left" : "right"} role="group" aria-label={fullDate(day)}>
        <p>
          <span>{shortDate(day)}</span>
          {move && (
            <b className={shared[direction(move)]}>
              {move} {next.sameDay ? "that day" : "next day"}
            </b>
          )}
        </p>
        <ul>
          {filed.map((f, i) => (
            <li key={`${f.url} ${i}`}>
              <h3>{f.title}</h3>
              {(f.text || f.on !== day) && <p>{[f.on !== day && `Filed ${shortDate(f.on)}`, f.text].filter(Boolean).join(". ")}</p>}
              {secPage(f.url) && (
                <a className={styles.link} href={f.url} target="_blank" rel="noopener noreferrer">
                  SEC filing
                </a>
              )}
            </li>
          ))}
          {trades.map((t, i) => (
            <li key={`${t.text} ${i}`}>
              <h3>{t.text}</h3>
              <Link className={styles.link} href={t.href} prefetch={false}>
                {t.href === "/decisions" ? "Your decisions" : "Workflow"}
              </Link>
            </li>
          ))}
        </ul>
        <button type="button" className={styles.close} onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}

type Props = Closes & { name: string; ahead: Ahead | null; first: number; /** Those of the days shown. */ marks: Shown[] };

/** The closes as a line, then the forecast. Drawn in shares of its box, so it needs no measuring. */
export default function Simple({ days, closes, cuts, name, ahead, first, marks }: Props) {
  const last = closes.length - 1;
  /** The day whose card is open. */
  const [open, setOpen] = useState<number | null>(null);
  const width = ahead ? NOW : 100;
  const known = closes.slice(first).filter((n): n is number => n !== null);
  const now = closes[last]!;
  const [least, most] = [Math.min(...known, ahead?.low ?? Infinity), Math.min(Math.max(...known) * MOST, Math.max(...known, ahead?.high ?? 0))];
  // Room for a label over the highest and under the lowest point.
  const room = (most - least) * 0.08;
  const [low, high] = [Math.min(least * 0.94, least - room), Math.max(most * 1.035, most + room)];
  const x = (i: number) => (width * (i - first)) / (last - first);
  const y = (n: number) => (HEIGHT * (high - n)) / (high - low);
  const top = (n: number) => `${(100 * y(n)) / HEIGHT}%`;
  const step = stepOf(high - low, 6);
  const ticks = Array.from({ length: Math.floor(high / step) - Math.ceil(low / step) + 1 }, (_, i) => (Math.ceil(low / step) + i) * step);
  const labels = ticks.map((t) => level(t, step));

  // A day without trading does not break the line, a day from which the prices are others does.
  let pen = "M";
  const line = closes
    .slice(first)
    .map((n, k) => {
      if (cuts.includes(first + k)) pen = "M";
      if (n === null) return "";
      const point = `${pen}${(x(first + k) * 10).toFixed(1)} ${y(n).toFixed(1)}`;
      pen = "L";
      return point;
    })
    .join("");
  /** The close on a day, or the last one before it. */
  const closeAt = (i: number) => closes.slice(first, i + 1).findLast((n) => n !== null) ?? known[0];

  const choose = (at: number) => setOpen((o) => (o === at ? null : at));
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const button = (e.target as Element).closest<HTMLElement>("[data-at]");
    // With the keyboard it is the button itself. A pointer means the nearest square: they can stand on top of each other.
    if (e.detail === 0) return button ? choose(Number(button.dataset.at)) : undefined;
    const box = e.currentTarget.getBoundingClientRect();
    const away = (m: Shown) => Math.hypot(box.left + (x(m.at) / 100) * box.width - e.clientX, box.top + y(closeAt(m.at)) - e.clientY);
    const near = marks.toSorted((a, b) => away(a) - away(b))[0];
    if (near && away(near) <= REACH) choose(near.at);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || open === null) return;
    e.stopPropagation();
    e.currentTarget.querySelector<HTMLElement>(`[data-at="${open}"]`)?.focus();
    setOpen(null);
  };

  const way = ahead && tone(ahead.mid, now);
  const text = `Daily closes of ${name} from ${fullDate(days[first])} to ${fullDate(days[last])}: from ${price(Math.min(...known))} to ${price(Math.max(...known))}, last ${price(now)}.`;
  const say = priceAt(ahead?.close ?? now);
  const said = ahead ? ` Falcon Forecast for ${ahead.month}: ${say(ahead.mid)}, low ${say(ahead.low)}, high ${say(ahead.high)}, ${say(ahead.months3)} in 3 months.` : "";
  return (
    <div className={styles.plot}>
      <div>
        <div className={styles.simple} style={{ height: HEIGHT }} onClick={onClick} onKeyDown={onKeyDown}>
          <svg role="img" aria-label={text + said} viewBox={`0 0 1000 ${HEIGHT}`} preserveAspectRatio="none">
            {ahead && (
              <>
                <path className={styles.sides} d={`M${NOW * 10} ${y(now)}L1000 ${y(ahead.low)}M${NOW * 10} ${y(now)}L1000 ${y(ahead.high)}`} />
                <path className={styles.way} data-way={way} d={`M${NOW * 10} ${y(now)}L1000 ${y(ahead.mid)}`} />
              </>
            )}
            <path className={styles.line} d={line} />
          </svg>
          {marks.map((m) => (
            <Fragment key={m.at}>
              <button type="button" className={styles.mark} data-at={m.at} data-own={m.trades.length > 0 || undefined} aria-expanded={m.at === open} aria-label={`${fullDate(days[m.at])}: ${[...m.filed.map((f) => f.title), ...m.trades.map((t) => t.text)].join(", ")}`} style={{ left: `${x(m.at)}%`, top: top(closeAt(m.at)) }}>
                <span />
              </button>
              {m.at === open && (
                <div onClick={(e) => e.stopPropagation()}>
                  <Card mark={m} day={days[m.at]} left={x(m.at)} top={y(closeAt(m.at))} onClose={() => setOpen(null)} />
                </div>
              )}
            </Fragment>
          ))}
          <span className={styles.point} data-size="now" style={{ left: `${width}%`, top: top(now) }} />
          {ahead && <Labels {...{ ahead, y, now }} />}
        </div>
        <Dates days={days.slice(first)} width={width}>
          {ahead && <span data-place="last">{ahead.month}</span>}
        </Dates>
      </div>
      <Levels at={ticks.map((t, i) => ({ top: y(t) / HEIGHT, text: labels[i] }))} height={HEIGHT} />
    </div>
  );
}

/** The scale on the right, as wide as its longest number and as high as the drawing. */
export const Levels = ({ at, height }: { at: { top: number; text: string }[]; height: number }) => (
  <div className={styles.levels} style={{ height, width: `calc(${Math.max(5, ...at.map((l) => l.text.length))}ch + 14px)` }} aria-hidden>
    {at.map((l) => (
      <span key={`${l.text} ${l.top}`} style={{ top: `${100 * l.top}%` }}>
        {l.text}
      </span>
    ))}
  </div>
);

/** So high are the words of the forecast, in pixels, and so far they stand from their points. */
const [AIM, SIDE, OVER, UNDER] = [24, 20, 38, 14];
/** From the top, in pixels, where the three numbers at the right edge stand: none on another one, however near the prices are. */
export function placesOf(low: number, mid: number, high: number) {
  const sideOver = Math.max(0, high - SIDE - 4);
  // Above its square, or below it when High has that place.
  const over = mid - OVER >= sideOver + SIDE;
  const aim = Math.min(over ? mid - OVER : mid + UNDER, HEIGHT - SIDE - AIM);
  return { high: Math.max(0, Math.min(sideOver, mid - UNDER - SIDE, aim - SIDE)), aim, low: Math.min(HEIGHT - SIDE, Math.max(low + 4, over ? mid + UNDER : aim + AIM)) };
}

function Labels({ ahead: { months3, low, mid, high, close }, y, now }: { ahead: Ahead; y: (n: number) => number; now: number }) {
  const way = tone(mid, now);
  const say = priceAt(close);
  const at = placesOf(y(low), y(mid), Math.max(y(high), 0));
  return (
    <>
      <span className={styles.point} data-size="aim" data-way={way} style={{ left: "100%", top: y(mid) }} />
      <span className={styles.point} data-way={way} style={{ left: `${SOON}%`, top: y(now + (mid - now) / 4) }} />
      <span className={styles.soon} data-over={mid < now || undefined} style={{ left: `${SOON}%`, top: y(now + (mid - now) / 4) }}>
        <b>{say(months3)}</b> in 3 months
      </span>
      <span className={styles.aim} data-way={way} style={{ top: at.aim }}>
        {say(mid)}
      </span>
      {([["High", high, at.high], ["Low", low, at.low]] as const).map(([name, n, top]) => (
        <span key={name} className={styles.side} style={{ top }}>
          {name} <b>{say(n)}</b>
        </span>
      ))}
    </>
  );
}
