"use client";

import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { fullDate, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import { SawError } from "../usage/Usage";
import { amount, level, lowUnder, price, squaresOf, stepOf } from "./bars";
import type { Shown } from "./Chart";
import { Dates, Levels, useWidth, wordsOf } from "./Simple";
import styles from "./company.module.css";
import { averageOf, rsiOf, type Daily } from "./daily";
import { LANES, heightOf, type Tool } from "./setting";

const LONGEST = 15_000;
const { prices: PRICES, volume: VOLUME } = LANES;
/** With a few days a candle does not become a wall. In pixels. */
const WIDEST = 28;
/** So far apart are two squares at least: 11 for the square and 3 for the white around it. */
const APART = 14;

/** "2.3 million" */
const pieces = (n: number) => amount(n).slice(1);

/** The candles of a company, read once when they are `wanted`. Null until they are there; what failed is asked for again the next time. */
export function useDaily(cik: string, wanted: boolean): Daily | "failed" | null {
  const [read, setRead] = useState<{ cik: string; daily: Daily | "failed" } | null>(null);
  const daily = read?.cik === cik ? read.daily : null;
  const isThere = daily !== null && daily !== "failed";
  useEffect(() => {
    if (!wanted || isThere) return;
    setRead(null);
    const setDaily = (daily: Daily | "failed") => setRead({ cik, daily });
    const gone = new AbortController();
    fetch(`/company/candles?cik=${encodeURIComponent(cik)}`, { signal: AbortSignal.any([gone.signal, AbortSignal.timeout(LONGEST)]) })
      .then(async (r) => setDaily(r.ok ? await r.json() : "failed"))
      .catch(() => !gone.signal.aborted && setDaily("failed"));
    return () => gone.abort();
  }, [cik, wanted, isThere]);
  return daily;
}

type Props = { name: string; /** The first of the candles that is drawn. */ first: number; off: Tool[]; shown: (Shown & { day: string })[] };

export default function Technical({ daily, ...props }: Props & { daily: Daily | "failed" | null }) {
  const high = { "--high": `${heightOf(!props.off.includes("volume"), !props.off.includes("rsi"))}px` } as CSSProperties;
  if (daily === null) return <div className={styles.waiting} style={high} role="status" aria-label="Loading the candles" />;
  if (daily === "failed" || daily.days.length < 2)
    return (
      <div className={styles.nothing} style={high}>
        {daily === "failed" && <SawError />}
        <p>{daily === "failed" ? "Could not read the candles" : "No daily candles of this company"}</p>
      </div>
    );
  return <Candles {...props} daily={daily} />;
}

function Candles({ daily, name, first, off, shown }: Props & { daily: Daily }) {
  const [at, setAt] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  const [drawing, wide] = useWidth();
  // Over all days there are, also those before the range.
  const lines = useMemo(() => ({ a50: averageOf(daily.close, 50), a200: averageOf(daily.close, 200), rsi: rsiOf(daily.close) }), [daily]);

  const count = daily.days.length - first;
  const { days, open, high, low, close, volume } = Object.fromEntries(Object.entries(daily).map(([key, values]) => [key, values.slice(first)])) as Daily;
  /** A line that begins after the first day is not drawn at all. */
  const of = (line: "a50" | "a200" | "rsi") => (!off.includes(line) && lines[line][first] !== null ? (lines[line].slice(first) as number[]) : null);
  const [a50, a200, rsi, volumes] = [of("a50"), of("a200"), of("rsi"), !off.includes("volume")];

  const volumeTop = PRICES + LANES.first;
  const rsiTop = volumeTop + (volumes ? VOLUME + LANES.gap : 0);
  const height = heightOf(volumes, rsi !== null);
  const seen = [...high, ...low, ...(a50 ?? []), ...(a200 ?? [])];
  const [bottom, top] = [seen.reduce((a, b) => Math.min(a, b)) * 0.992, seen.reduce((a, b) => Math.max(a, b)) * 1.008];
  const slot = 1000 / count;
  const thick = Math.min(slot * 0.66, (1000 * WIDEST) / wide);
  const middle = (i: number) => ((i + 0.5) * slot).toFixed(2);
  const y = (n: number) => ((top - n) / (top - bottom)) * PRICES;
  const yRsi = (n: number) => rsiTop + 8 + ((100 - n) / 100) * 76;
  const step = stepOf(top - bottom, 6);
  const ticks = Array.from({ length: Math.floor(top / step) - Math.ceil(bottom / step) + 1 }, (_, i) => (Math.ceil(bottom / step) + i) * step);
  const busiest = volume.reduce((a, b) => Math.max(a, b), 1);
  const rose = (i: number) => close[i] >= open[i];
  const each = (up: boolean, draw: (i: number) => string) => days.map((_, i) => (rose(i) === up ? draw(i) : "")).join("");
  const box = (i: number, top: number, height: number) => `M${((i + 0.5) * slot - thick / 2).toFixed(2)} ${top.toFixed(1)}h${thick.toFixed(2)}v${height.toFixed(1)}h${(-thick).toFixed(2)}Z`;
  const wick = (i: number) => `M${middle(i)} ${y(high[i]).toFixed(1)}V${y(low[i]).toFixed(1)}`;
  const body = (i: number) => box(i, y(Math.max(open[i], close[i])), Math.max(1.4, y(Math.min(open[i], close[i])) - y(Math.max(open[i], close[i]))));
  const bar = (i: number) => box(i, volumeTop + VOLUME * (1 - volume[i] / busiest), VOLUME * (volume[i] / busiest));
  const path = (values: number[], y: (n: number) => number) => values.map((n, i) => `${i ? "L" : "M"}${middle(i)} ${y(n).toFixed(1)}`).join("");

  const here = Math.min(at ?? count - 1, count - 1);
  const place = new Map(days.map((day, i) => [day, i]));
  const marks = shown.flatMap((m) => (place.has(m.day) ? [{ ...m, i: place.get(m.day)! }] : []));
  const happened = marks.find((m) => m.i === here);
  const words = happened && [...happened.filed.map((f) => f.title), ...happened.trades.map((t) => t.text)].join(", ");
  const facts: [string, string, string?][] = [["Open", price(open[here])], ["High", price(high[here])], ["Low", price(low[here])], ["Close", price(close[here]), rose(here) ? shared.gain : shared.loss], ["Volume", pieces(volume[here])]];

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setByKey(false);
    setAt(Math.max(0, Math.min(count - 1, Math.floor(((e.clientX - left) / width) * count))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next = { ArrowLeft: here - 1, ArrowRight: here + 1, PageUp: here - 21, PageDown: here + 21, Home: 0, End: count - 1, ArrowUp: marks.findLast((m) => m.i < here)?.i, ArrowDown: marks.find((m) => m.i > here)?.i }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setByKey(true);
    setAt(Math.max(0, Math.min(count - 1, next)));
  };

  return (
    <div className={styles.plot} data-technical>
      <div>
        <p className={styles.facts}>
          <b>{fullDate(days[here])}</b>
          {facts.map(([name, value, tone]) => (
            <span key={name}>
              {name} <i className={tone}>{value}</i>
            </span>
          ))}
          {words && <span data-words>{words}</span>}
        </p>
        <div
          ref={drawing}
          className={styles.candles}
          style={{ height }}
          tabIndex={0}
          role="application"
          aria-label={`Daily candles of ${name} from ${fullDate(days[0])} to ${fullDate(days[count - 1])}, from ${price(low.reduce((a, b) => Math.min(a, b)))} to ${price(high.reduce((a, b) => Math.max(a, b)))}, change ${percent(close[count - 1] / close[0] - 1, { plus: true, decimals: 1 })}. Left and right go from day to day, up and down from filing to filing.`}
          onPointerMove={(e) => e.pointerType === "mouse" && point(e)}
          onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
          onClick={(e) => e.detail > 0 && point(e as unknown as PointerEvent<HTMLDivElement>)}
          onKeyDown={onKeyDown}
        >
          <svg viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" aria-hidden>
            <path className={styles.grid} d={ticks.map((t) => `M0 ${y(t).toFixed(1)}H1000`).join("")} />
            {volumes && (
              <>
                <path className={styles.volumeUp} d={each(true, bar)} />
                <path className={styles.volumeDown} d={each(false, bar)} />
              </>
            )}
            {a200 && <path className={styles.a200} d={path(a200, y)} />}
            {a50 && <path className={styles.a50} d={path(a50, y)} />}
            <path className={styles.wickUp} d={each(true, wick)} />
            <path className={styles.wickDown} d={each(false, wick)} />
            <path className={styles.bodyUp} d={each(true, body)} />
            <path className={styles.bodyDown} d={each(false, body)} />
            {rsi && (
              <>
                <path className={styles.band} d={`M0 ${yRsi(70)}H1000V${yRsi(30)}H0Z`} />
                <path className={styles.edges} d={`M0 ${yRsi(70)}H1000M0 ${yRsi(30)}H1000`} />
                <path className={styles.rsi} d={path(rsi, yRsi)} />
              </>
            )}
          </svg>
          {volumes && (
            <span className={styles.lane} style={{ top: volumeTop - 16 }}>
              Volume
            </span>
          )}
          {rsi && (
            <span className={styles.lane} style={{ top: rsiTop - 12 }}>
              RSI {rsi[here].toFixed(0)}
            </span>
          )}
          {squaresOf(marks, (m) => ({ x: ((m.i + 0.5) / count) * wide, y: y(lowUnder(low, m.i, APART, wide / count)) + 12 }), APART).map(({ of, ...at }) => (
            <button key={of[0].day} type="button" className={styles.flag} data-own={of.some((m) => m.trades.length > 0) || undefined} title={wordsOf(of)} aria-label={wordsOf(of)} style={{ left: `${(100 * at.x) / wide}%`, top: at.y }} onClick={(e) => e.detail === 0 && (setByKey(true), setAt(of[0].i))} />
          ))}
          {at !== null && <span className={styles.cross} style={{ left: `${((here + 0.5) / count) * 100}%` }} />}
        </div>
        <Dates days={days} width={100} />
        <span className={shared.announced} aria-live="polite">
          {byKey && `${fullDate(days[here])}: ${facts.map(([name, value]) => `${name} ${value}`).join(", ")}${words ? `, ${words}` : ""}`}
        </span>
      </div>
      <Levels height={height} at={[...ticks.map((t) => ({ top: y(t) / height, text: level(t, step) })), ...(rsi ? [70, 30].map((n) => ({ top: yRsi(n) / height, text: String(n) })) : [])]} />
    </div>
  );
}
