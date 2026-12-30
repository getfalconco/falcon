/** What the Holdings tab of the Portfolio card shows (Holdings.tsx): its rows, their colors, and the ring. No drawing of React here. */
import type { Held, Overview } from "../overview";

/**
 * By size, never by the order that was chosen: a stock keeps its color when the rows are sorted. Every pair of them can be
 * told apart with red-green blindness too (all pairs, 8 or more in OKLab times 100). The rows beside the ring name each.
 */
export const COLORS = ["#2e93e8", "#007a60", "#6a55c8", "#86b84a", "#c4508f"];
export const CASH_COLOR = "#1f2f4d";
export const OTHER_COLOR = "#c6c6c0";

export const CASH = "cash";
export const OTHER = "other";

/** One of the ring. `ids`: the rows that it stands for. */
export type Slice = { id: string; name: string; amount: number; color: string; ids: string[] };
export type Row = { id: string; name: string; amount: number; /** None for what has no place in the ring. */ color?: string; /** None for the cash. */ held?: Held };

/** The largest with a color of their own, all others together, and the cash. What is below nothing has no place in a ring. */
export function slicesOf({ positions, cash }: Pick<Overview, "positions" | "cash">): Slice[] {
  const there = positions.filter((p) => p.part > 0).sort((a, b) => b.part - a.part);
  const one = (p: Held, color: string): Slice => ({ id: p.id, name: p.ticker, amount: p.part, color, ids: [p.id] });
  const rest = there.slice(COLORS.length);
  const slices = there.slice(0, COLORS.length).map((p, i) => one(p, COLORS[i]));
  if (cash > 0) slices.push({ id: CASH, name: "Cash", amount: cash, color: CASH_COLOR, ids: [CASH] });
  slices.sort((a, b) => b.amount - a.amount);
  if (rest.length === 1) slices.push(one(rest[0], OTHER_COLOR));
  if (rest.length > 1) slices.push({ id: OTHER, name: `${rest.length} others`, amount: rest.reduce((sum, p) => sum + p.part, 0), color: OTHER_COLOR, ids: rest.map((p) => p.id) });
  return slices;
}

export const SORTS = { value: "Value", name: "Name", profit: "Profit" } as const;
export type Sort = keyof typeof SORTS;

/** Every holding and the cash. Together they are the portfolio's value. The cash has a place by its size, and otherwise the last one. */
export function rowsOf({ positions, cash }: Pick<Overview, "positions" | "cash">, slices: Slice[], sort: Sort): Row[] {
  const color = new Map(slices.flatMap((s) => s.ids.map((id) => [id, s.color])));
  const rows = positions.map((held): Row => ({ id: held.id, name: held.name, amount: held.part, color: color.get(held.id), held }));
  const last: Row = { id: CASH, name: "Cash", amount: cash, color: color.get(CASH) };
  if (sort === "value") return [...rows, last].sort((a, b) => b.amount - a.amount);
  return [...rows.sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name, "en") : b.held!.profit - a.held!.profit)), last];
}

/** The ring, in the units of its drawing. */
export const RING = { size: 196, outer: 94, inner: 59 };
/** Between two slices, and how round their corners are. */
const [GAP, ROUND] = [1.75, 5];
/** A slice this small would not be seen. In degrees. */
const LEAST = 3.6;

export type Arc = Slice & { /** In degrees from the right, against the clock. */ from: number; to: number; /** None when it is the whole ring. */ path?: string; /** The width of the line around it, which makes its corners round. */ line: number };

/** The ring begins at the right and runs against the clock. A slice that would not be seen gets the least there is, and the others give it. */
export function arcsOf(slices: Slice[]): Arc[] {
  const all = slices.reduce((sum, s) => sum + s.amount, 0);
  if (slices.length === 1) return [{ ...slices[0], from: 0, to: 360, line: 0 }];
  const small = new Set(slices.filter((s) => (360 * s.amount) / all < LEAST));
  const large = slices.reduce((sum, s) => (small.has(s) ? sum : sum + s.amount), 0);
  let at = 0;
  return slices.map((s) => {
    const from = at;
    at += small.has(s) ? LEAST : ((360 - LEAST * small.size) * s.amount) / large;
    return { ...s, from, to: at, ...sliceOf(from, at) };
  });
}

/** A piece of the ring, smaller by half of its line on every side, so that the line around it makes it whole again. Its ends are straight, with the same gap from the inside to the outside. */
function sliceOf(from: number, to: number): { path: string; line: number } {
  const { size, outer, inner } = RING;
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const room = 2 * inner * Math.sin(Math.min(Math.PI, radians(to - from)) / 2) - GAP;
  const round = Math.max(0.4, Math.min(ROUND, room / 2 - 0.2));
  const place = (radius: number, end: 1 | -1) => {
    const angle = radians(end === 1 ? from : to) + end * Math.asin((GAP / 2 + round) / radius);
    return `${(size / 2 + radius * Math.cos(angle)).toFixed(2)} ${(size / 2 - radius * Math.sin(angle)).toFixed(2)}`;
  };
  const [r, R] = [inner + round, outer - round];
  const long = to - from > 180 ? 1 : 0;
  return { path: `M${place(R, 1)}A${R} ${R} 0 ${long} 0 ${place(R, -1)}L${place(r, -1)}A${r} ${r} 0 ${long} 1 ${place(r, 1)}Z`, line: 2 * round };
}

/** The slice at a point of the drawing, measured from its middle, or nothing beside the ring. */
export function sliceAt(arcs: Arc[], x: number, y: number): Arc | undefined {
  const far = Math.hypot(x, y);
  if (far < RING.inner - 3 || far > RING.outer + 3) return undefined;
  const angle = ((Math.atan2(-y, x) * 180) / Math.PI + 360) % 360;
  return arcs.find((a) => angle >= a.from && angle < a.to);
}
