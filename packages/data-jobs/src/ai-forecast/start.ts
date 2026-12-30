/**
 * What a forecast starts from: the close, and what comes from prices. It is for the code: the dollars, the range of "nothing
 * new", the comparison and the reason to ask. The items made of it at the end are dropped by inputs.ts unless the setting is on.
 */

import { cutAt, printed, splitsBetween, type Firm, type Market } from "../market.ts";
import { businessAt, falconForecast, forecastOf, inputsOn, REASONS, sharesAt, tradedOn, type By, type Params, type Reason, type Sources } from "../price-forecast.ts";
import type { Size } from "../projection.ts";
import type { Item } from "./inputs.ts";

/** The formula's own forecast from the same close, kept next to the AI's. */
export type Formula = { months3: number; months12: number } | { none: string };
export type Start = { cik: number; ticker: string; name: string; day: string; close: number; size: Size; formula: Formula; prices: Item[]; /** Of the formula's price, for its item. */ formulaPrices: Item["data"]; firm: Firm };

/** No company, no price to start from, or no number of shares to rely on. */
const NEVER: ReadonlySet<Reason> = new Set(["fund", "shell", "not traded", "few prices", "shares", "old shares"]);
/**
 * The owner's rule: no price forecast when the number of shares may be out of date (mayBeOld). Then nobody is asked, so no
 * question tells it either. inputsOn has reasons that come before this one, and some of those are none here: so each stock is
 * asked by itself. `m` ends with the day. Null: the number stands.
 */
function unsure(m: Market, f: Firm, close: number, s: Sources): Reason | null {
  const day = m.days.length - 1;
  const moment = s.closes[day]! * 1000;
  const own = s.filings.get(f.cik);
  const b = own && businessAt(own, moment, s.site.known);
  if (!own || !b) return "shares";
  const traded = tradedOn(m, f, day, close);
  if (Number.isNaN(traded)) return "few prices";
  const splits = { days: m.days, splits: f.splits, breaks: f.breaks };
  const shares = sharesAt(own, b.end, m.days[day]!, moment, s.site, splits, traded);
  return !shares ? "shares" : s.site.mayBeOld(own.rows, m.days[day]!, moment, splits, traded, shares.worked) ? "old shares" : null;
}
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
    const none = i.reason && NEVER.has(i.reason) ? i.reason : close > 0 ? unsure(known, firm, close, s) : null;
    if (none || !(close > 0)) {
      out.set(i.cik, { none: none ? REASONS[none] : "no price of that day" });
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
