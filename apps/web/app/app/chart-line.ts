/** The portfolio's line, cut where it crosses the value it started from. Only numbers and SVG paths, no color. */

/** Above the start, below it, or exactly on it. */
export type Side = "up" | "down" | "flat";
type Spot = { at: number; value: number };
export type Piece = { side: Side; spots: Spot[] };

/** The line in pieces, each on one side of `start` alone. Between two days it is straight, so where it crosses is known exactly. */
export function piecesOf(values: number[], start: number): Piece[] {
  const pieces: Piece[] = [];
  const add = (side: Side, from: Spot, to: Spot) => {
    const last = pieces[pieces.length - 1];
    if (last?.side === side) last.spots.push(to);
    else pieces.push({ side, spots: [from, to] });
  };
  for (let i = 1; i < values.length; i++) {
    const [a, b] = [values[i - 1] - start, values[i] - start];
    const [from, to] = [{ at: i - 1, value: values[i - 1] }, { at: i, value: values[i] }];
    const side = (n: number): Side => (n > 0 ? "up" : n < 0 ? "down" : "flat");
    if (a * b < 0) {
      const cross = { at: i - 1 + a / (a - b), value: start };
      add(side(a), from, cross);
      add(side(b), cross, to);
    } else add(side(a || b), from, to);
  }
  return pieces;
}

/** The box the line is drawn in. It is stretched to the width of the page, never in height. */
export const BOX = { width: 1000, height: 268 };
/** The highest and the lowest value are drawn here, and a line without any change there. */
const [TOP, BOTTOM, STILL] = [12, 246, 163.5];

/** The line over the days from the first value on: its paths by side, each with the area between it and the start, and the places of the days. */
export function drawLine(values: number[]) {
  const start = values[0];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = (at: number) => (BOX.width * at) / Math.max(1, values.length - 1);
  const y = (value: number) => (high === low ? STILL : TOP + ((high - value) / (high - low)) * (BOTTOM - TOP));
  const pieces = piecesOf(values, start);
  const path = ({ spots }: Piece) => spots.map((s, i) => `${i ? "L" : "M"}${x(s.at).toFixed(2)} ${y(s.value).toFixed(2)}`).join("");
  const base = y(start).toFixed(2);
  const sides = (["up", "down", "flat"] as const).flatMap((side) => {
    const own = pieces.filter((p) => p.side === side);
    const area = (p: Piece) => `${path(p)}L${x(p.spots[p.spots.length - 1].at).toFixed(2)} ${base}L${x(p.spots[0].at).toFixed(2)} ${base}Z`;
    return own.length > 0 ? [{ side, line: own.map(path).join(""), area: side === "flat" ? null : own.map(area).join("") }] : [];
  });
  return { sides, x, y, start: y(start), top: y(high), bottom: y(low) };
}

/** The small line of a stock in the table. */
export const LINE_BOX = { width: 92, height: 26 };
/** More points would not be seen. */
const LINE_POINTS = 30;

/** Closes as a drawing: scaled to its box between their own lowest and highest, and rounded, so no price can be read from it. */
export function lineOf(closes: number[]): string | undefined {
  if (closes.length < 2) return undefined;
  const count = Math.min(LINE_POINTS, closes.length);
  const some = Array.from({ length: count }, (_, i) => closes[Math.round((i * (closes.length - 1)) / (count - 1))]);
  const [low, high] = [Math.min(...some), Math.max(...some)];
  const y = (n: number) => (high === low ? LINE_BOX.height / 2 : 2 + ((high - n) / (high - low)) * (LINE_BOX.height - 4));
  return some.map((n, i) => `${i ? "L" : "M"}${(1 + (i * (LINE_BOX.width - 2)) / (count - 1)).toFixed(1)} ${y(n).toFixed(1)}`).join("");
}
