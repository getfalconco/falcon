/**
 * What the AI said, checked, and made into dollars by code. An answer that breaks a rule is rejected as a whole and kept
 * as rejected: it is never repaired, cut or asked for again.
 */

import { shownPrice } from "../price-forecast.ts";
import type { Size } from "../projection.ts";
import type { Input } from "./inputs.ts";
import { MOST_REASONS } from "./request.ts";

export type Horizon = "months3" | "months12";
export const SESSIONS: Readonly<Record<Horizon, 63 | 252>> = { months3: 63, months12: 252 };

/** Outside of these a number is a mistake and no view, in percent. */
export const LIMITS: Readonly<Record<Horizon, { least: number; most: number }>> = { months3: { least: -60, most: 100 }, months12: { least: -80, most: 200 } };
const [LOWEST, HIGHEST] = [-95, 400];
const LONGEST_REASON = 400;

/**
 * How far off the last close was as a forecast, the middle over 17 months from August 2024 on, by size:
 * research/forecast/final.json, price, size, lastClose. The 12 months are "not tested enough", and there is nothing better.
 */
export const CLOSE_ERRORS: Readonly<Record<Horizon, Readonly<Record<Size, number>>>> = {
  months3: { large: 0.0987, mid: 0.1211, small: 0.1395, tiny: 0.1873 },
  months12: { large: 0.1986, mid: 0.2293, small: 0.2855, tiny: 0.3914 },
};
/** Half of the outcomes were nearer than the middle error. 60 of 100, as Low and High mean it, are within 1.25 times that when errors are spread as usual. */
const TO_60 = 1.25;

export type Reason = { text: string; sources: string[] };
export type Said = { change: number; low: number; high: number; reasons: Reason[]; /** The AI found nothing: the numbers are the code's. */ nothingNew: boolean };
export type Checked = { months3: Said; months12: Said } | { rejected: string };

const round = (n: number) => Math.round(n * 10) / 10;
/** Nothing new: no change, with the range that such forecasts had. Pure. */
export function noChange(horizon: Horizon, size: Size): Said {
  const wide = TO_60 * Math.log(1 + CLOSE_ERRORS[horizon][size]);
  return { change: 0, low: round(100 * (Math.exp(-wide) - 1)), high: round(100 * (Math.exp(wide) - 1)), reasons: [], nothingNew: true };
}

const keysAre = (v: object, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

/** `size`: of the company by market value. It stays in the code. Pure. */
export function check(text: string, input: Input, size: Size): Checked {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { rejected: "not JSON" };
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) || !keysAre(v, ["months3", "months12"])) return { rejected: "not the asked shape" };
  const items = new Map(input.items.map((i) => [i.id, i]));
  const of = (h: Horizon): Said | string => {
    const x = (v as Record<Horizon, unknown>)[h];
    if (x === null) return noChange(h, size);
    if (typeof x !== "object" || Array.isArray(x) || !keysAre(x!, ["reasons", "change", "low", "high"])) return "not the asked shape";
    const { change, low, high, reasons } = x as Record<string, unknown>;
    if (![change, low, high].every((n) => typeof n === "number" && Number.isFinite(n))) return "a number is missing";
    const [c, l, m] = [change, low, high] as [number, number, number];
    const { least, most } = LIMITS[h];
    if (c < least || c > most || l < LOWEST || m > HIGHEST) return "a number outside of the limits";
    if (!(l < m)) return "low is not below high";
    if (l > c || c > m) return "the change is not between low and high";
    if (!Array.isArray(reasons)) return "not the asked shape";
    if (!reasons.length) return "numbers without a reason";
    if (reasons.length > MOST_REASONS) return `more than ${MOST_REASONS} reasons`;
    const out: Reason[] = [];
    for (const r of reasons as unknown[]) {
      if (typeof r !== "object" || r === null || !keysAre(r, ["text", "sources"])) return "not the asked shape";
      const { text: words, sources } = r as { text: unknown; sources: unknown };
      if (typeof words !== "string" || !words.trim() || words.length > LONGEST_REASON) return "a reason without words, or too long";
      if (!Array.isArray(sources) || !sources.length) return "a reason without a source";
      for (const id of sources as unknown[]) {
        const item = typeof id === "string" ? items.get(id) : undefined;
        if (!item) return "a source that is not in the input";
        if (item.date > input.day) return "a source from after the forecast";
        if (item.about === "company" ? item.cik !== input.company.cik : item.cik !== null) return "a source of another company";
      }
      out.push({ text: words.trim(), sources: [...new Set(sources as string[])] });
    }
    return { change: c, low: l, high: m, reasons: out, nothingNew: false };
  };
  const [three, twelve] = [of("months3"), of("months12")];
  if (typeof three === "string") return { rejected: `3 months: ${three}` };
  if (typeof twelve === "string") return { rejected: `12 months: ${twelve}` };
  return { months3: three, months12: twelve };
}

/** A percent change as a price, written as the forecast's other prices are. Pure. */
export const dollars = (percent: number, close: number): number => shownPrice(close * (1 + percent / 100), close);
