/**
 * What a forecast starts from: the close, and what comes from prices. It is for the code: the dollars, the range of "nothing
 * new", the comparison and the reason to ask. The items made of it at the end are dropped by inputs.ts unless the setting is on.
 */

import { cutAt, printed, splitsBetween, type Firm, type Market } from "../market.ts";
import { falconForecast, forecastOf, inputsOn, REASONS, type By, type Params, type Sources } from "../price-forecast.ts";
import type { Size } from "../projection.ts";
import type { Item } from "./inputs.ts";

/** The formula's own forecast from the same close, kept next to the AI's. */
export type Formula = { months3: number; months12: number } | { none: string };
export type Start = { cik: number; ticker: string; name: string; day: string; close: number; size: Size; formula: Formula; prices: Item[]; /** Of the formula's price, for its item. */ formulaPrices: Item["data"]; firm: Firm };

/** No company, or no price to start from. */
const NEVER = new Set(["fund", "shell", "not traded"]);
const [MONTH, QUARTER, YEAR] = [21, 63, 252];
const share = (now: number, then: number) => (then > 0 ? Math.round((now / then - 1) * 1000) / 10 : null);

/** Every stock that a forecast can be made of on `day`, from what its close knew. */
export function startsOn(m: Market, day: string, s: Sources, params: Params, ciks: ReadonlySet<number>): Map<number, Start | { none: string }> {
  const known = cutAt(m, day);
  const last = known.days.length - 1;
  if (known.days[last] !== day) throw new Error(`the prices do not have ${day}`);
  const firms = new Map(known.firms.map((f) => [f.cik, f]));
  const model = falconForecast(params);
  const out = new Map<number, Start | { none: string }>();
  for (const i of inputsOn(known, last, s, params.margin)) {
    if (!ciks.has(i.cik)) continue;
    const firm = firms.get(i.cik)!;
    // From an older close it would not start at today's price.
    const close = printed(known, firm, last);
    if ((i.reason && NEVER.has(i.reason)) || !(close > 0)) {
      out.set(i.cik, { none: i.reason ? REASONS[i.reason] : "no price of that day" });
      continue;
    }
    const f = forecastOf(model, i, params.errors);
    const formula: Formula = "none" in f ? { none: REASONS[f.none] } : { months3: f.months3, months12: f.mid.price };
    const before = (n: number) => (last - n < firm.first || firm.breaks.some((d) => d > last - n) ? null : share(close, printed(known, firm, last - n) / splitsBetween(firm, last - n)));
    const value = i.shares ? i.shares.now * close : null;
    const by: Record<By, string> = { profit: "profit", sales: "sales", lender: "profit" };
    const market: Item = {
      id: "market", type: "market", date: day, link: null, cik: i.cik, about: "company", title: "Today's price",
      data: { close, change_1_month_percent: before(MONTH), change_3_months_percent: before(QUARTER), change_12_months_percent: before(YEAR), market_value: value && Number(value.toPrecision(3)), size: value ? i.size : null, dollars_traded_a_day: ((v) => (v > 0 ? Number(v.toPrecision(2)) : null))(known.typical[firm.start + firm.length - 1]!) },
    };
    out.set(i.cik, {
      cik: i.cik, ticker: firm.ticker, name: firm.name, day, close, size: i.size, formula, prices: [market], firm,
      formulaPrices: "none" in formula ? {} : { price_12_months: formula.months12, price_3_months: formula.months3, change_12_months_percent: share(formula.months12, close), price_to_profit: i.multiple && i.by !== "sales" ? Math.round(i.multiple.today * 10) / 10 : null, measured_by: by[i.by] },
    });
  }
  return out;
}

/** The slot for options data. There is none yet; what goes in here is marked "databento" in inputs.ts, so it needs the setting too. */
export const optionsItem = (): Item | null => null;

/** Adds what comes from prices. `inputOf` takes it out again unless the setting is on. Pure. */
export function withPrices(items: readonly Item[], s: Pick<Start, "prices" | "formulaPrices">): Item[] {
  const options = optionsItem();
  return [...items.map((i) => (i.type === "formula" ? { ...i, data: { ...i.data, ...s.formulaPrices } } : i)), ...s.prices, ...(options ? [options] : [])];
}
