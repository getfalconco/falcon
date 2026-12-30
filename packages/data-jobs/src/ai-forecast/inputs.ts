/**
 * What the AI is given, and the ONE place that decides what comes from Databento's prices.
 *
 * Everything is an item with an id, a type, a date and a link. `ORIGINS` names every field there may be and where it is
 * from. A field that is not in it is an error, and one from "databento" is left out unless the setting is on. So nothing
 * new can reach the AI without somebody having written here where it comes from.
 *
 * From prices is also what does not look like it: the formula's price and its price to profit, by what a stock is measured
 * (profit or sales), its size group, a market value, whether it was traded, and that a move of the price was the reason
 * to ask. None of it has a field that is not "databento" here, and the reason for asking has none at all.
 */

import crypto from "node:crypto";

/** "text": somebody else's words, never to be followed. "falcon": worked out from the others that are not prices. */
export type Origin = "sec" | "treasury" | "agency" | "text" | "falcon" | "databento";

export const ORIGINS: Readonly<Record<string, Readonly<Record<string, Origin>>>> = {
  results: {
    form: "sec", period_end: "sec", months: "sec", currency: "sec", sales: "sec", sales_a_year_before: "sec", gross_profit: "sec", operating_income: "sec", net_income: "sec", net_income_a_year_before: "sec",
    profit_per_share: "sec", profit_per_share_a_year_before: "sec", operating_cash_flow: "sec", capital_spending: "sec", free_cash_flow: "sec", written_off: "sec", shares_as_filed: "sec",
  },
  "balance-sheet": { form: "sec", period_end: "sec", currency: "sec", cash: "sec", debt: "sec", equity: "sec" },
  "debt-due": { amount: "sec", due_within: "sec", as_of: "sec", form: "sec" },
  filing: { form: "sec", headline: "text", text: "text" },
  guidance: { sentences: "text" },
  news: { headline: "text", publisher: "text" },
  event: { kind: "falcon", on: "agency", what: "text", certainty: "falcon" },
  rates: { months_3: "treasury", year_1: "treasury", years_2: "treasury", years_10: "treasury", a_year_before: "treasury", "a_year_before.day": "treasury", "a_year_before.months_3": "treasury", "a_year_before.year_1": "treasury", "a_year_before.years_2": "treasury", "a_year_before.years_10": "treasury" },
  sector: { name: "sec", companies: "falcon", middle_sales_growth_percent: "falcon", middle_net_margin_percent: "falcon" },
  similar: { companies: "sec", "companies.name": "sec", "companies.report": "sec", "companies.period_end": "sec", "companies.sales_12_months": "sec", "companies.sales_growth_percent": "sec", "companies.net_margin_percent": "sec" },
  formula: {
    period_end: "sec", sales_last_12_months: "sec", net_income_last_12_months: "sec", sales_next_12_months: "falcon", net_margin_next_12_months_percent: "falcon", net_income_next_12_months: "falcon", shares_next: "falcon", profit_per_share_next_12_months: "falcon",
    // Its price stands on the close, and so does whatever it is compared with.
    price_12_months: "databento", price_3_months: "databento", change_12_months_percent: "databento", price_to_profit: "databento", measured_by: "databento",
  },
  market: { close: "databento", change_1_month_percent: "databento", change_3_months_percent: "databento", change_12_months_percent: "databento", market_value: "databento", size: "databento", dollars_traded_a_day: "databento" },
  // The slot. Options come from Databento as well.
  options: { expected_move_percent: "databento", through: "databento" },
};
export type ItemType = "results" | "balance-sheet" | "debt-due" | "filing" | "guidance" | "news" | "event" | "rates" | "sector" | "similar" | "formula" | "market" | "options";

type Scalar = string | number | null;
export type Item = {
  id: string;
  type: ItemType;
  /** The day it became known, never the day it speaks of. */
  date: string;
  link: string | null;
  /** The company it belongs to. Null: it stands for the whole market or a group, and says so with `about`. */
  cik: number | null;
  about: "company" | "market";
  /** For people, next to a reason. Not sent. */
  title: string;
  data: Record<string, Scalar | Scalar[] | Record<string, Scalar> | Record<string, Scalar>[]>;
};
export type Company = { cik: number; name: string; ticker: string; industry: string | null };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** An item as it may be sent, or null when nothing of it may. Throws for a field that nobody has placed. Pure. */
export function allowed(item: Item, priceInputs: boolean): Item | null {
  const origins = ORIGINS[item.type];
  if (!origins) throw new Error(`${item.type} is no type of input`);
  const may = (field: string): boolean => {
    const from = Object.hasOwn(origins, field) ? origins[field] : undefined;
    if (!from) throw new Error(`${item.type}.${field}: nobody has said where it comes from (inputs.ts)`);
    return from !== "databento" || priceInputs === true;
  };
  const cut = (v: Record<string, unknown>, before: string): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        const field = before + k;
        if (!may(field)) return [];
        const inner = (y: unknown) => (isObject(y) ? cut(y, `${field}.`) : y);
        return [[k, Array.isArray(x) ? x.map(inner) : inner(x)]];
      }),
    );
  const data = cut(item.data, "") as Item["data"];
  // Nothing known is nothing to send.
  return Object.values(data).some((v) => v !== null && !(Array.isArray(v) && !v.length)) ? { ...item, data } : null;
}

export type Input = {
  company: Company;
  /** The day it is asked on, in New York. */
  day: string;
  items: Item[];
  /** Kinds of input there is nothing of, in words. Never made up. */
  missing: string[];
};

/** All checks of an input in one: allowed fields, ids that are there once, nothing from after the day, nothing of another company. Pure. */
export function inputOf({ company, day, items, missing }: Input, priceInputs: boolean): Input {
  const seen = new Set<string>();
  const sent = items.flatMap((item) => allowed(item, priceInputs) ?? []);
  for (const { id, date, cik, about } of sent) {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(id) || seen.has(id)) throw new Error(`${id} is no id, or is there twice`);
    seen.add(id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > day) throw new Error(`${id} is of ${date}, which is not before ${day}`);
    if ((about === "company" && cik !== company.cik) || (about === "market" && cik !== null)) throw new Error(`${id} is not of this company and not of the market`);
  }
  return { company, day, items: sent, missing: [...missing, ...(priceInputs ? [] : ["Today's price of the stock, how it moved, its market value and what the market expects"])] };
}

export const sha256 = (text: string): string => crypto.createHash("sha256").update(text).digest("hex");
