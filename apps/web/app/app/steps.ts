/** The bars of "Where the profit came from": each begins where the one before ended, and the last one is the total. */

/** `top` and `size` are shares of the picture's height, from its highest value down. */
export type Step = { top: number; size: number };

export function stepsOf(amounts: number[], total: number): { steps: Step[]; zero: number } {
  const ends: number[] = [0];
  for (const n of amounts) ends.push(ends[ends.length - 1] + n);
  // The amounts are rounded, so the total can be some dollars beside the last end.
  const [high, low] = [Math.max(total, ...ends), Math.min(total, ...ends)];
  const at = (n: number) => (high === low ? 0 : (high - n) / (high - low));
  const step = (a: number, b: number): Step => ({ top: at(Math.max(a, b)), size: Math.abs(at(a) - at(b)) });
  return { steps: [...amounts.map((_, i) => step(ends[i], ends[i + 1])), step(0, total)], zero: at(0) };
}
