"use client";

import Calendar01Icon from "@hugeicons/core-free-icons/Calendar01Icon";
import FullScreenIcon from "@hugeicons/core-free-icons/FullScreenIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import ChartMenu from "./ChartMenu";
import { tradeKey } from "./TradeLog";
import TradeMarkers, { MoneySign, type Mark } from "./TradeMarkers";
import { PERIODS, barOver, grab, inOrder, indexAt, pointsOf, sameRange, type Period, type Range, type Step } from "./chart-range";
import { changeOf, holdingSeries, placesIn, portfolioSeries, selectionSeries, type SeriesPoint } from "./chart-series";
import { MOST_COMPARED, NO_FILTERS, TRADE_KINDS, assetOf, changesOf, filterOptions, filtered, groupNear, heldWithin, markedTrades, matches, placeLabels, type Choices, type Marked, type TradeKind } from "./choices";
import { direction, fullDate, fullTime, money, percent, shortDate, shortTime, type Holding, type Portfolio } from "./portfolio";
import styles from "./portfolio.module.css";
import { useEscape } from "./useEscape";
import { useLoadingDots, type Cause, type Stage } from "./useLoadingDots";

type Unit = "usd" | "percent";

/** Room for the value labels on the right, at least, and the times below. */
const AXIS_WIDTH = 60;
const AXIS_HEIGHT = 30;
const TAG_HEIGHT = 17;
const DATE_TAG_WIDTH = 92;
/** The bar over a picked range, and a row in it for each compared line. */
const BAR_HEIGHT = 54;
const BAR_ROW = 21;
/** Below this many pixels a press is a click, not a drag. */
const DRAG_FROM = 4;
/** Trades closer together than this are one marker, and this far from its middle the pointer is on it. */
const MARK_ROOM = 19;
const MARK_REACH = 11;
/** A compared line's label: its name over its value. */
const LABEL_HEIGHT = 28;
/** A week of opens and closes. */
const MOST_DOTS = 12;
/** By their order in the menu. Neither green nor red. */
const COMPARE_COLORS = ["#2f6db0", "#8f6714", "#7d5ba6"];
/** How far from an end of the range a press still takes hold of it. */
const REACH = 8;

/** 17 Nov 2026 */
const boxDate = (date: string) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The first round step (1, 2, 2.5 or 5 times a power of ten) that splits the range into about seven. */
function valueStep(range: number) {
  const rough = range / 7;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
}

/** What a label needs on the axis. */
const LABEL_ROOM = 56;
/** The first step in trading days (then weeks, months and years of them) that leaves room for its labels. */
const dateStep = (pixelsPerDay: number) => [1, 2, 5, 10, 21, 42, 63, 126].find((n) => n * pixelsPerDay >= LABEL_ROOM) ?? 252;

/** What the chart shows, and its `name`. Another `key` (another period or selection) is a new chart; the same key with other points is newer data. */
type View = {
  key: string;
  name: string;
  points: SeriesPoint[];
  step: Step;
  marked: Marked[];
  /** Prices at the points. */
  compared: { name: string; short: string; color: string; values: (number | null)[] }[];
};

type PlotProps = { wanted: View; loading: boolean; unit: Unit; width: number; height: number; onOpenTrade: (key: string) => void };

function Plot({ wanted, loading, unit, width, height, onOpenTrade }: PlotProps) {
  // What is drawn: it follows what is wanted once the loading state has covered the old chart.
  const [view, setView] = useState(wanted);
  const [play, setPlay] = useState<{ run: number; cause: Cause; stage: Stage }>({ run: 0, cause: "first", stage: "loading" });
  const canvas = useRef<HTMLCanvasElement>(null);
  const { points, step: interval, marked, compared } = view;
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  // The range stays put when the unit or the size changes: it holds points of the data, not pixels.
  const [range, setRange] = useState<Range | null>(null);
  const [dragging, setDragging] = useState(false);
  const [announced, setAnnounced] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const focusedByKey = useRef(false);
  /** The press that may become a drag. */
  const press = useRef<{ pointer: number; x: number; range: Range; moved: boolean; mark?: Mark } | null>(null);
  /** The marker under the pointer or the keyboard, and the group that was opened, by their first trades. */
  const [near, setNear] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  /** With newer data the range stays on its two moments while both are still there; a new chart closes it. */
  const swap = () => {
    setView(wanted);
    setHover(null);
    setNear(null);
    setOpened(null);
    const times = (list: SeriesPoint[]) => list.map((p) => p.at);
    if (range) setRange(view.key === wanted.key ? sameRange(range, times(view.points), times(wanted.points)) : null);
  };
  const outdated = wanted !== view;
  if (play.stage === "still" || play.stage === "in") {
    if (loading || wanted.key !== view.key) {
      setPlay({ run: play.run + 1, cause: loading ? "refresh" : "change", stage: "out" });
      setHover(null);
      setNear(null);
      setOpened(null);
      setDragging(false);
    } else if (outdated) swap();
  }
  const covered = play.stage === "out" || play.stage === "loading";

  // Without a series only the grid around zero is drawn, and the pointer does nothing.
  const drawn = points.length > 1;
  const intraday = interval !== "day";
  const last = Math.max(0, points.length - 1);
  /** With few prices each one gets a dot: the line between two of them only joins them. */
  const dotted = drawn && last <= MOST_DOTS;
  /** The first point with anything to show. Both units count from there. */
  const begin = Math.max(0, points.findIndex((p) => p.profit !== null));
  const values = points.map((_, i) => (i < begin ? 0 : changeOf(points, unit, begin, i)));
  const moment = (i: number) => (intraday ? fullTime(points[i].at) : fullDate(points[i].date));
  const label = (n: number) => (unit === "usd" ? money(n) : percent(n));
  const signed = (n: number) => (unit === "usd" ? money(n, { plus: true }) : percent(n, { plus: true }));
  const color = (n: number) => `var(--${direction(signed(n))}-line)`;

  // Values: whole steps around the data and zero, with a tenth of the spread to spare.
  // Compared lines are changes since the left edge, which only a percentage can show.
  const lines =
    unit === "percent" && drawn
      ? compared.flatMap(({ values, ...line }) => {
          const changes = changesOf(values);
          return changes ? [{ ...line, changes, last: changes.findLastIndex((n) => n !== null) }] : [];
        })
      : [];
  const others = lines.flatMap((l) => l.changes.filter((n): n is number => n !== null));
  const flat = values.every((n) => n === 0);
  const around = unit === "usd" ? 100 : 0.01;
  const still = flat && lines.length === 0;
  const low = still ? -around : Math.min(0, ...values, ...others);
  const high = still ? around : Math.max(0, ...values, ...others);
  const spread = high - low;
  const step = valueStep(spread);
  const from = Math.floor((low - spread * 0.1) / step);
  const to = Math.ceil((high + spread * 0.1) / step);
  // A long amount needs more: ten pixels before it and some seven for each character.
  const axisWidth = Math.max(AXIS_WIDTH, 14 + 7.2 * label(values[last] ?? 0).length, lines.length === 0 ? 0 : width < 520 ? 66 : 112);
  const plotWidth = width - axisWidth;
  const plotHeight = height - AXIS_HEIGHT;
  const top = 22;
  const bottom = plotHeight - 10;
  const y = (n: number) => bottom - ((n / step - from) / (to - from)) * (bottom - top);
  const valueTicks = Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
  const tickLabel = (n: number) => (unit === "usd" && step >= 1 ? money(n, { decimals: 0 }) : label(n));

  // Time: every point takes the same room, so nights, weekends and holidays take none. After the last one, a gap for its label.
  const perPoint = (plotWidth - 1) / (Math.max(1, last) * 1.08);
  const x = (i: number) => 1 + i * perPoint;
  const dayStarts = points.map((_, i) => i).filter((i) => i > 0 && points[i].date !== points[i - 1].date);
  const dayWidth = (last * perPoint) / Math.max(1, dayStarts.length);
  // A date where a day begins; with room to spare, times between them.
  const withTimes = intraday && dayWidth >= 3 * LABEL_ROOM;
  const timeTicks: { i: number; text: string }[] = [];
  dayStarts.forEach((day, n) => {
    if ((n + 1) % dateStep(dayWidth) === 0) timeTicks.push({ i: day, text: shortDate(points[day].date) });
    if (!withTimes) return;
    const next = dayStarts[n + 1] ?? Infinity;
    const every = Math.ceil(LABEL_ROOM / perPoint);
    for (let i = day + every; i <= last && (next - i) * perPoint >= LABEL_ROOM; i += every) timeTicks.push({ i, text: points[i].time });
  });
  // The bold date on the left: with times, that of the first whole day, not of the close before it.
  const firstLabel = withTimes ? dayStarts[0] : 0;

  const zero = y(0);
  const end = drawn ? { x: x(last), y: y(values[last]), value: values[last] } : null;
  const line = values.map((n, i) => (i < begin ? "" : `${i > begin ? "L" : "M"}${x(i).toFixed(2)} ${y(n).toFixed(2)}`)).join("");
  const area = `${line}L${x(last).toFixed(2)} ${zero}L${x(begin).toFixed(2)} ${zero}Z`;

  useLoadingDots(
    canvas,
    { curve: { width: plotWidth, height: plotHeight, perPoint, begin, ys: drawn ? values.slice(begin).map(y) : [], zero }, stage: play.stage, loading, outdated },
    play,
    { swap, setStage: (stage) => setPlay((p) => ({ ...p, stage })) },
  );

  // The names of the compared lines at the right, clear of each other and of the two tags.
  const tags = [{ y: zero, height: TAG_HEIGHT }, ...(end ? [{ y: end.y, height: TAG_HEIGHT }] : [])];
  const labelled = lines.map((l) => ({ ...l, end: { x: x(l.last), y: y(l.changes[l.last]!) } }));
  const labelAt = placeLabels(labelled.map((l) => ({ y: l.end.y, height: LABEL_HEIGHT })), tags, 0, plotHeight);

  const marks = groupNear(marked, (m) => x(m.index), MARK_ROOM).map((group): Mark => ({ key: tradeKey(group[0].trade), x: x(group[0].index), y: y(values[group[0].index]), trades: group.map((m) => m.trade) }));
  const markAt = (p: { x: number; y: number }) => marks.find((m) => Math.hypot(m.x - p.x, m.y - p.y) <= MARK_REACH);
  const activate = (mark: Mark) => (mark.trades.length === 1 ? onOpenTrade(mark.key) : setOpened(mark.key));
  const closeMark = () => {
    // The keyboard goes back to the marker it opened.
    if (box.current!.querySelector("[data-opened]")?.contains(document.activeElement)) box.current!.querySelector<HTMLElement>(`[data-mark="${opened}"]`)?.focus();
    setOpened(null);
  };
  useEscape(opened !== null, closeMark);

  const picked = range && range.from !== range.to ? inOrder(range) : null;
  const change = ({ from, to }: Range) => changeOf(points, unit, from, to);
  const result = picked ? change(picked) : 0;
  const barHeight = BAR_HEIGHT + BAR_ROW * lines.length;
  /** Each compared line over the same range. */
  const beside = picked
    ? lines.map(({ name, color, changes }) => {
        const [a, b] = [changes[picked.from], changes[picked.to]];
        return { name, color, text: a === null || b === null ? "No data" : percent((1 + b) / (1 + a) - 1, { plus: true }) };
      })
    : [];
  const boxWidth = plotWidth < 300 ? 70 : 86;
  const bar = picked && barOver(x(picked.from), x(picked.to), boxWidth, 2 * boxWidth + 76, plotWidth);
  const ends = picked ? [picked.from, picked.to] : [];
  /** The plot without the range, which is drawn on its own. */
  const rest = picked ? [[0, x(picked.from)], [x(picked.to), plotWidth]] : [[0, plotWidth]];
  // The time under the crosshair or the end being dragged, kept inside the plot; the labels under it give way.
  const timed = !picked ? hover : dragging && range ? range.to : null;
  const dateTag = timed === null ? null : Math.max(0, Math.min(plotWidth - DATE_TAG_WIDTH, x(timed) - DATE_TAG_WIDTH / 2));
  const underTag = (left: number, right: number) => dateTag !== null && right > dateTag - 4 && left < dateTag + DATE_TAG_WIDTH + 4;

  const nearest = (px: number) => Math.max(begin, indexAt(px, perPoint, last));
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const announce = (r: Range) => {
    const { from, to } = inOrder(r);
    setAnnounced(`${moment(from)} to ${moment(to)}: ${signed(change({ from, to }))}`);
  };
  const close = () => {
    setRange(null);
    setAnnounced("");
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    const p = at(e);
    if (!drawn || covered || e.button !== 0 || press.current || p.x > plotWidth || p.y > plotHeight) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const mark = markAt(p);
    const held = picked && !mark && grab(picked, p.x, x, REACH);
    setOpened(null);
    const here = nearest(p.x);
    press.current = { pointer: e.pointerId, x: p.x, range: held || { from: here, to: here }, moved: Boolean(held), mark };
    if (held) {
      setRange(held);
      setDragging(true);
      setAnnounced("");
    }
    // A tap that closes a range leaves no crosshair behind.
    setHover(range || mark ? null : here);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (covered) press.current = null;
    if (!drawn || covered) return;
    const p = at(e);
    const start = press.current;
    if (!start) {
      setNear(markAt(p)?.key ?? null);
      return setHover(nearest(p.x));
    }
    if (start.pointer !== e.pointerId || (!start.moved && Math.abs(p.x - start.x) < DRAG_FROM)) return;
    if (!start.moved) {
      start.moved = true;
      setHover(null);
      setNear(null);
      setDragging(true);
      setAnnounced("");
    }
    start.range = { from: start.range.from, to: nearest(p.x) };
    setRange(start.range);
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    const start = press.current;
    if (start?.pointer !== e.pointerId) return;
    press.current = null;
    setDragging(false);
    // From the press itself: the last move may not be drawn yet.
    if (start.mark && !start.moved) activate(start.mark);
    else if (start.moved && start.range.from !== start.range.to) announce(start.range);
    else close();
  };
  const cancel = (e: PointerEvent<SVGSVGElement>) => {
    // The browser took the press to scroll the page.
    if (press.current?.pointer !== e.pointerId) return;
    press.current = null;
    setDragging(false);
    setHover(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!drawn || covered || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const next = (i: number) => Math.max(begin, Math.min(last, i + (e.key === "ArrowLeft" ? -1 : 1)));
    if (e.shiftKey) {
      const { from, to } = range ?? { from: hover ?? last, to: hover ?? last };
      setHover(null);
      setRange({ from, to: next(to) });
    } else if (!picked) {
      const i = hover === null ? last : next(hover);
      setHover(i);
      setAnnounced(`${moment(i)}: ${signed(values[i])}`);
    }
  };

  useEscape(range !== null, () => {
    if (press.current) return;
    close();
    // After a mouse press this key would draw the keyboard's focus frame around the chart.
    if (!focusedByKey.current) box.current!.blur();
  });

  return (
    <div
      ref={box}
      className={styles.view}
      data-stage={play.stage}
      aria-busy={covered}
      tabIndex={drawn ? 0 : undefined}
      role={drawn ? "application" : undefined}
      aria-label={drawn ? "Performance chart. The left and right arrows read it, with Shift they pick a range, Escape closes it." : undefined}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.key === "Shift" && picked && announce(picked)}
      onFocus={(e) => (focusedByKey.current = e.currentTarget.matches(":focus-visible"))}
      onBlur={() => setHover(null)}
    >
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={
          end
            ? `${view.name} from ${moment(begin)} to ${moment(last)}: from ${label(Math.min(0, ...values))} to ${label(Math.max(0, ...values))}, now ${signed(end.value)}.${lines.map((l) => ` ${l.name} ${percent(l.changes[l.last]!, { plus: true })}.`).join("")}`
            : `${view.name}: no data yet.`
        }
        data-dragging={dragging || undefined}
        data-near={near !== null || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        // The crosshair of a tap stays after the finger is lifted.
        onPointerLeave={(e) => {
          setNear(null);
          if (e.pointerType !== "touch") setHover(null);
        }}
      >
        <defs>
          {/* The two halves meet at the zero line, so the color changes exactly where the line crosses it. */}
          <clipPath id={`${id}up`}>
            {rest.map(([left, right]) => (
              <rect key={left} x={left} y="0" width={right - left} height={zero} />
            ))}
          </clipPath>
          <clipPath id={`${id}down`}>
            {rest.map(([left, right]) => (
              <rect key={left} x={left} y={zero} width={right - left} height={plotHeight - zero} />
            ))}
          </clipPath>
          <linearGradient id={`${id}upFill`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={y(high)} y2={zero}>
            <stop offset="0" stopColor="var(--gain-line)" stopOpacity="0.32" />
            <stop offset="1" stopColor="var(--gain-line)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}downFill`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={y(low)} y2={zero}>
            <stop offset="0" stopColor="var(--loss-line)" stopOpacity="0.32" />
            <stop offset="1" stopColor="var(--loss-line)" stopOpacity="0" />
          </linearGradient>
          {picked && (
            <>
              <clipPath id={`${id}range`}>
                <rect x={x(picked.from)} y="0" width={x(picked.to) - x(picked.from)} height={plotHeight} />
              </clipPath>
              <linearGradient id={`${id}rangeFill`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={barHeight} y2={plotHeight}>
                <stop offset="0" stopColor={color(result)} stopOpacity="0.34" />
                <stop offset="1" stopColor={color(result)} stopOpacity="0.06" />
              </linearGradient>
            </>
          )}
        </defs>

        <g className={styles.grid}>
          {valueTicks.map((n) => n !== 0 && <line key={n} x1="0" x2={plotWidth} y1={y(n)} y2={y(n)} />)}
          {timeTicks.map(({ i }) => (
            <line key={i} x1={x(i)} x2={x(i)} y1="0" y2={plotHeight} />
          ))}
        </g>

        {drawn &&
          (["up", "down"] as const).map((half) => (
            <g key={half} clipPath={`url(#${id}${half})`} opacity={picked ? 0.35 : undefined}>
              <path className={styles.late} d={area} fill={`url(#${id}${half}Fill)`} />
              <path d={line} fill="none" stroke={flat ? "var(--flat-line)" : half === "up" ? "var(--gain-line)" : "var(--loss-line)"} strokeWidth="2" strokeLinejoin="round" />
            </g>
          ))}
        {picked && (
          <g clipPath={`url(#${id}range)`}>
            <path d={`${line}L${x(last).toFixed(2)} ${plotHeight}L${x(begin).toFixed(2)} ${plotHeight}Z`} fill={`url(#${id}rangeFill)`} />
            <path d={line} fill="none" stroke={color(result)} strokeWidth="2" strokeLinejoin="round" />
          </g>
        )}
        {labelled.map((l, i) => (
          <g key={l.name} className={styles.compared} style={{ color: l.color }}>
            <path d={l.changes.map((n, i) => (n === null ? "" : `${i > 0 && l.changes[i - 1] !== null ? "L" : "M"}${x(i).toFixed(2)} ${y(n).toFixed(2)}`)).join("")} opacity={picked ? 0.45 : undefined} />
            <path d={`M${l.end.x + 4} ${l.end.y}L${plotWidth + 6} ${labelAt[i]}`} strokeDasharray="2 3" opacity="0.6" />
            <text x={plotWidth + 10} y={labelAt[i] - 2}>
              {width < 520 ? l.short : l.name}
            </text>
            <text x={plotWidth + 10} y={labelAt[i] + 11}>
              {percent(l.changes[l.last]!, { plus: true })}
            </text>
          </g>
        ))}
        <line className={styles.zeroLine} x1="0" x2={plotWidth} y1={zero} y2={zero} />
        {dotted && values.slice(begin, last).map((n, i) => <circle key={i} cx={x(begin + i)} cy={y(n)} r="2.75" fill={color(n)} opacity={picked ? 0.35 : undefined} />)}

        {end && (
          <>
            <line className={styles.endLine} x1={end.x + 6} x2={plotWidth} y1={end.y} y2={end.y} />
            <g opacity={picked ? 0.35 : undefined}>
              <circle cx={end.x} cy={end.y} r="8" fill={color(end.value)} opacity="0.18" />
              <circle cx={end.x} cy={end.y} r="4" fill={color(end.value)} />
            </g>
            {/* On a narrow chart it would sit on the line; the tag beside it says the same. */}
            {lines.length === 0 && plotWidth - end.x >= signed(end.value).length * 7 + 14 && (
              <text className={styles[`${direction(signed(end.value))}Text`]} x={plotWidth - 6} y={end.y - 7} textAnchor="end">
                {signed(end.value)}
              </text>
            )}
          </>
        )}

        {/* A tick's label gives way to the two tags. */}
        {valueTicks.map(
          (n) =>
            n !== 0 &&
            !(end && Math.abs(y(n) - end.y) < 14) &&
            labelAt.every((at) => Math.abs(y(n) - at) >= LABEL_HEIGHT / 2 + 7) && (
              <text key={n} className={styles.axisText} x={plotWidth + 10} y={y(n) + 4}>
                {tickLabel(n)}
              </text>
            ),
        )}
        {[
          { y: zero, text: drawn ? tickLabel(0) : label(0), className: styles.zeroTag, shown: !end || Math.abs(zero - end.y) >= TAG_HEIGHT },
          { y: end?.y ?? 0, text: label(end?.value ?? 0), className: styles.endTag, shown: end !== null },
        ].map(
          (tag) =>
            tag.shown && (
              <g key={tag.className} className={tag.className}>
                <rect x={plotWidth} y={tag.y - TAG_HEIGHT / 2} width={axisWidth} height={TAG_HEIGHT} rx="2" />
                <text x={plotWidth + 10} y={tag.y + 4}>
                  {tag.text}
                </text>
              </g>
            ),
        )}

        {drawn && !underTag(x(firstLabel) - (withTimes ? 22 : 0), x(firstLabel) + (withTimes ? 22 : 44)) && (
          <text className={styles.dateText} x={x(firstLabel) - (withTimes ? 0 : 1)} y={height - 6} textAnchor={withTimes ? "middle" : "start"}>
            {shortDate(points[firstLabel].date)}
          </text>
        )}
        {timeTicks.map(
          ({ i, text }) =>
            // Room for the first date on the left.
            x(i) - x(firstLabel) >= (withTimes ? LABEL_ROOM : 68) &&
            !underTag(x(i) - 21, x(i) + 21) && (
              <text key={i} className={styles.axisText} x={x(i)} y={height - 6} textAnchor="middle">
                {text}
              </text>
            ),
        )}

        {!picked && hover !== null && (
          <g>
            <line className={styles.crosshair} x1={x(hover)} x2={x(hover)} y1="0" y2={plotHeight} />
            <circle className={styles.hoverDot} cx={x(hover)} cy={y(values[hover])} r="4.5" fill={color(values[hover])} />
          </g>
        )}

        {ends.map((i) => (
          <g key={i} className={styles.rangeEdge}>
            <line x1={x(i)} x2={x(i)} y1={barHeight} y2={plotHeight} stroke={color(result)} />
            <circle className={styles.hoverDot} cx={x(i)} cy={y(values[i])} r="4.5" fill={color(result)} />
            <rect className={styles.grip} x={x(i) - 2.5} y={(barHeight + plotHeight) / 2 - 13} width="5" height="26" rx="2" />
            <rect className={styles.reach} x={x(i) - REACH} y="0" width={2 * REACH} height={plotHeight} />
          </g>
        ))}
        {timed !== null && dateTag !== null && (
          <g className={styles.timeTag}>
            <rect x={dateTag} y={plotHeight} width={DATE_TAG_WIDTH} height={AXIS_HEIGHT} rx="2" />
            <text x={dateTag + DATE_TAG_WIDTH / 2} y={height - 10} textAnchor="middle">
              {intraday ? shortTime(points[timed].at) : fullDate(points[timed].date)}
            </text>
          </g>
        )}
      </svg>
      <canvas ref={canvas} className={styles.dots} style={{ width: plotWidth, height: plotHeight }} aria-hidden />
      <TradeMarkers marks={covered ? [] : marks} near={dragging ? null : near} opened={opened} width={plotWidth} onNear={setNear} onActivate={activate} onClose={() => setOpened(null)} onOpenTrade={onOpenTrade} />
      {picked && bar && (
        <div className={styles.rangeBar} style={{ left: bar.left, width: bar.width, height: barHeight }}>
          <div className={styles.rangeMain}>
            {ends.map((i) => (
              <div key={i} className={styles.rangeEnd} style={{ width: boxWidth }}>
                <strong>{label(values[i])}</strong>
                <span>{boxDate(points[i].date)}</span>
                {intraday && <span>{points[i].time}</span>}
              </div>
            ))}
            <div className={`${styles.rangeChange} ${styles[direction(signed(result))]}`}>{signed(result)}</div>
          </div>
          {beside.map(({ name, color, text }) => (
            <div key={name} className={styles.rangeBeside}>
              <span style={{ color }}>{name}</span>
              <b>{text}</b>
            </div>
          ))}
        </div>
      )}
      <p className={styles.announced} aria-live="polite">
        {announced}
      </p>
    </div>
  );
}

type Props = {
  portfolio: Portfolio;
  loading: boolean;
  /** The only one shown, if any. The filters then wait. */
  holding?: Holding;
  onDeselect: () => void;
  choices: Choices;
  onChoose: (choices: Choices) => void;
  onOpenTrade: (key: string) => void;
};

const MENUS = ["types", "sectors", "trades", "compare"] as const;
const DIRECTIONS = { long: "Long", short: "Short" };
/** Trims sell part of a long, or buy back part of a short. */
const KIND_WAYS: Record<TradeKind, ("in" | "out")[]> = { Buys: ["out"], Sells: ["in"], Shorts: ["in"], Covers: ["out"], Trims: ["in", "out"] };

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

export default function PerformanceChart({ portfolio, loading, holding, onDeselect, choices, onChoose, onOpenTrade }: Props) {
  const section = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [unit, setUnit] = useState<Unit>("percent");
  const { points } = portfolio;
  // All of it at first, so the chart ends on the portfolio return in the strip above.
  const [chosen, setChosen] = useState<Period>("MAX");
  const periods = useMemo(() => new Map(PERIODS.map((name) => [name, pointsOf(name, points)])), [points]);
  const period = periods.get(chosen) ? chosen : periods.get("MAX") ? "MAX" : "1D";
  const shown = periods.get(period) ?? null;
  const { holdings, trades, benchmarks } = portfolio;
  const inPeriod = shown?.points ?? points;
  const place = useMemo(() => placesIn(points), [points]);
  const compared = useMemo(() => benchmarks.map(({ values, bySector, ...rest }, i) => ({ ...rest, color: COMPARE_COLORS[i % COMPARE_COLORS.length], values: inPeriod.map((p) => ((holding && bySector?.[holding.sector]) || values)[place(p)]) })), [benchmarks, inPeriod, place, holding]);
  const limited = filtered(choices);
  /** Those the filters let through that were held at some time in this period. */
  const selection = useMemo(() => {
    const [first, last] = [inPeriod[0], inPeriod[inPeriod.length - 1]];
    return limited && first ? holdings.filter((h) => matches(choices, assetOf(h)) && heldWithin(h, first, last)) : [];
  }, [limited, choices, holdings, inPeriod]);
  const noMatch = !holding && limited && inPeriod.length > 0 && selection.length === 0;
  const wanted = useMemo<View>(() => {
    const kept = holding ? trades.filter((t) => t.signal.id === holding.signal.id) : trades.filter((t) => matches(choices, assetOf(t)));
    return {
      key: `${period} ${holding?.signal.id ?? ""}`,
      name: holding ? `${holding.signal.company}, profit on our position` : limited ? "Profit of the filtered positions as part of the whole portfolio" : "Portfolio performance",
      points: holding ? holdingSeries(inPeriod, points, holding) : noMatch ? [] : limited ? selectionSeries(inPeriod, points, selection) : portfolioSeries(inPeriod),
      step: shown?.step ?? "day",
      marked: noMatch ? [] : markedTrades(kept, choices.trades, inPeriod),
      compared: compared.filter((c) => choices.compare.includes(c.name)),
    };
  }, [period, shown, points, inPeriod, trades, holding, choices, limited, selection, noMatch, compared]);

  const [menu, setMenu] = useState<(typeof MENUS)[number] | null>(null);
  const options = useMemo(() => filterOptions(portfolio), [portfolio]);
  const has = holdings.length > 0;
  const open = { all: holdings.filter((h) => !h.closed).length, some: holdings.filter((h) => !h.closed && matches(choices, assetOf(h))).length };
  const closedToo = selection.filter((h) => h.closed).length;
  const opener = (name: (typeof MENUS)[number]) => ({ open: menu === name, onOpen: (on: boolean) => setMenu((now) => (on ? name : now === name ? null : now)) });
  // Drawn in the browser only, at the size it really has, so nothing is ever stretched.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // iPhones have no fullscreen for pages.
  const [canExpand, setCanExpand] = useState(true);

  useEffect(() => {
    setCanExpand(document.fullscreenEnabled);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // On a phone the open rail hides the page. A hidden chart has no size, and keeps its last one.
      if (width > 0 && height > 0) setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const toggleFullscreen = () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : section.current!.requestFullscreen();
    // The browser may refuse; the chart then stays as it is.
    change.catch(() => {});
  };

  return (
    <section className={styles.chart} ref={section} aria-label="Performance">
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <ChartMenu
            {...opener("types")}
            name="Type of asset"
            groups={[
              { label: "Type", options: options.types.map(({ name, open }) => ({ id: name, name, on: choices.types.includes(name), aside: open })) },
              { label: "Direction", options: options.directions.map(({ name, open }) => ({ id: name, name: DIRECTIONS[name], on: choices.directions.includes(name), aside: open })) },
            ]}
            onToggle={(id) => onChoose(id === "long" || id === "short" ? { ...choices, directions: toggled(choices.directions, id) } : { ...choices, types: toggled<string>(choices.types, id) as Choices["types"] })}
            onClear={() => onChoose({ ...choices, types: [], directions: [] })}
          />
          <ChartMenu
            {...opener("sectors")}
            name="Sectors"
            groups={[{ label: "Sector", options: options.sectors.map(({ name, weight }) => ({ id: name, name, on: choices.sectors.includes(name), aside: percent(weight) })) }]}
            onToggle={(id) => onChoose({ ...choices, sectors: toggled(choices.sectors, id) })}
            onClear={() => onChoose({ ...choices, sectors: [] })}
          />
          <ChartMenu
            {...opener("trades")}
            name="Trades"
            all="Show all"
            groups={[
              {
                label: "Trades",
                options: has
                  ? TRADE_KINDS.map((name) => ({ id: name, name, on: choices.trades.includes(name), aside: KIND_WAYS[name].filter((way) => name !== "Trims" || trades.some((t) => t.action === "Trim" && (t.signal.direction === "long") === (way === "in"))).map((way) => <MoneySign key={way} way={way} />) }))
                  : [],
              },
            ]}
            onToggle={(id) => onChoose({ ...choices, trades: toggled<string>(choices.trades, id) as TradeKind[] })}
            onAll={(on) => onChoose({ ...choices, trades: on ? [...TRADE_KINDS] : [] })}
            onClear={() => onChoose({ ...choices, trades: [] })}
          />
          <ChartMenu
            {...opener("compare")}
            name="Compare"
            note={portfolio.benchmarkNote}
            groups={[
              {
                label: "Compare with",
                options: compared.map(({ name, color, values }) => {
                  const on = choices.compare.includes(name);
                  const off = !changesOf(values) ? "No data for this range" : !on && choices.compare.length >= MOST_COMPARED ? `${MOST_COMPARED} at most` : undefined;
                  return { id: name, name, on, off, aside: <span className={styles.swatch} style={{ background: color }} /> };
                }),
              },
            ]}
            onToggle={(id) => {
              // They are percentages, so choosing one shows percentages.
              if (!choices.compare.includes(id)) setUnit("percent");
              onChoose({ ...choices, compare: toggled(choices.compare, id) });
            }}
            onClear={() => onChoose({ ...choices, compare: [] })}
          />
        </div>
        <div className={styles.toolbarGroup}>
          <div className={styles.joined} role="group" aria-label="Unit">
            <button type="button" aria-pressed={unit === "usd"} onClick={() => setUnit("usd")}>
              USD
            </button>
            <button type="button" aria-pressed={unit === "percent"} onClick={() => setUnit("percent")}>
              %
            </button>
          </div>
          <div className={styles.joined} role="group" aria-label="Range">
            {PERIODS.map((name) => (
              <button key={name} type="button" aria-pressed={name === period} disabled={!periods.get(name)} onClick={() => setChosen(name)}>
                {name}
              </button>
            ))}
          </div>
          <button type="button" className={styles.calendar} aria-label="Choose dates">
            <HugeiconsIcon icon={Calendar01Icon} size={14} strokeWidth={1.75} />
          </button>
          <button type="button" className={styles.expand} aria-label="Fullscreen" disabled={!canExpand} onClick={toggleFullscreen}>
            <HugeiconsIcon icon={FullScreenIcon} size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
      {holding && (
        <p className={styles.showing}>
          <span>
            {limited && "Filters paused. "}
            Showing what {holding.signal.company} earned{unit === "percent" && ", as a share of its value at the start of the range"}
          </span>
          <button type="button" onClick={onDeselect}>
            Clear
          </button>
        </p>
      )}
      {!holding && limited && (
        <p className={styles.showing}>
          <span>
            Showing {open.some} of {open.all} positions
            {closedToo > 0 && ` and ${closedToo} closed`}
            {unit === "percent" && !noMatch && ", as a share of the whole portfolio"}
          </span>
          <button type="button" onClick={() => onChoose({ ...choices, ...NO_FILTERS })}>
            Clear
          </button>
        </p>
      )}
      <div className={styles.plot} ref={box}>
        {size && <Plot wanted={wanted} loading={loading} unit={unit} width={size.width} height={size.height} onOpenTrade={onOpenTrade} />}
        {noMatch && <p className={styles.noMatch}>
            <span>No positions match these filters</span>
          </p>}
      </div>
      {shown && (
        <p className={styles.interval}>
          Interval: {period === "1D" ? "previous close, open and close" : shown.step === "half" ? "each open and close" : "each close"}
          {shown.step !== "day" && ", New York time"}. Last close {fullDate(points[points.length - 1].date)}. Dividends are not counted.
        </p>
      )}
    </section>
  );
}
