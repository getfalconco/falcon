/**
 * The items made of what companies told SEC: results, balance sheet, the sector, similar companies, and the formula's view of
 * the business. Nothing here takes a price, a split or a traded amount, and no function is handed one: a split is found by a
 * jump of the price, so shares stand as they were filed.
 *
 * The formula's view is counted anew with its own functions and fitted numbers, over every listed company with figures. In
 * price-forecast.ts who belongs to a group, and by what a company is measured, goes by the close as well.
 */

import { businessAt, grownOf, grows, growthGroups, marginsOf, middleOf, sameEnd, type Business, type Filings, type Fitted, type Grown, type Site } from "../price-forecast.ts";
import type { Item } from "./inputs.ts";

const DAY = 86_400_000;
const OLD_DAYS = 200;
/** A larger change of the number of shares in a year can be a split, and no price tells here. */
const [FEWER, MORE] = [0.67, 1.5];
const SHARES_STEP = 0.05;

export type Listed = { cik: number; name: string; ticker: string; sector: string; sic: number | null };
type Peer = Listed & { b: Business; lender: boolean; grown: Grown; at: number; url: string | null };
export type Universe = { peers: Map<number, Peer>; groups: ReturnType<typeof growthGroups> };

/** A report of lib/falcon/financials.ts as far as it is used here. */
export type FullRow = { figure: string; end: string; months: number; value: number; currency: string; at: number; form: string; url: string };
export type Full = { kind: "company" | "lender" | "fund"; foreign: boolean; rows: readonly FullRow[]; reports: ReadonlyArray<{ form: string; at: number; end: string; url: string }> };

export const dayOf = (at: number): string => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const percent = (n: number) => Math.round(n * 1000) / 10;
/** Four digits say all there is to say of a sum. */
const short = (n: number): number => Number(n.toPrecision(4));
const pageOf = (url: string) => /\/(\d{10}-\d{2}-\d{6})-index/.exec(url)?.[1] ?? null;

/** Every listed company with figures in dollars that are not old, as SEC had accepted them before `moment`. Pure. */
export function universeAt(listed: readonly Listed[], filings: ReadonlyMap<number, Filings>, moment: number, site: Pick<Site, "known">): Universe {
  const peers = new Map<number, Peer>();
  for (const l of listed) {
    const f = filings.get(l.cik);
    if (!f || f.kind === "fund" || f.foreign || (f.rows.findLast((r) => r.at < moment && r.figure !== "shares")?.currency ?? "USD") !== "USD") continue;
    const b = businessAt(f, moment, site.known);
    if (!b || moment - Date.parse(b.end) > OLD_DAYS * DAY) continue;
    const lender = f.kind === "lender";
    const report = f.reports.filter((r) => r.at < moment && r.end === b.end).at(-1);
    peers.set(l.cik, { ...l, b, lender, grown: grownOf(b, l.sector, lender), at: report?.at ?? 0, url: (report as { url?: string } | undefined)?.url ?? null });
  }
  return { peers, groups: growthGroups([...peers.values()].map((p) => p.grown)) };
}

/** What the formula expects of the business for the next 12 months. Null without two years of figures. Pure. */
export function formulaItem(u: Universe, cik: number, f: Full, params: Fitted, day: string, moment: number, site: Pick<Site, "known">): Item | null {
  const p = u.peers.get(cik);
  if (!p) return null;
  const { b, lender, grown } = p;
  const base = (lender ? b.profit : b.sales)[0];
  if (base === null || !(base > 0) || grown.own === null) return null;
  const { middle, jumps } = u.groups(grown);
  const ahead = base * Math.exp(grows(lender ? params.lenders : params.sales, grown.own, jumps, middle));
  const m = lender ? null : marginsOf(b);
  const margin = m && m.now + params.margin * (m.middle - m.now);
  const counts = site.known(f.rows.filter((r) => r.figure === "shares") as never, "shares", 0, moment);
  const last = counts.at(-1);
  const before = last && counts.filter((r) => Math.abs(Date.parse(r.end) + 365 * DAY - Date.parse(last.end)) <= 60 * DAY).at(-1);
  const change = last && before ? last.value / before.value : null;
  const shares = last && change !== null && change > FEWER && change < MORE ? last.value * Math.min(1 + SHARES_STEP, Math.max(1 - SHARES_STEP, change)) : null;
  const profit = lender ? ahead : margin === null ? null : ahead * margin;
  return {
    id: "formula", type: "formula", date: day, link: p.url, cik, about: "company", title: "Falcon's formula",
    data: {
      period_end: b.end, sales_last_12_months: b.sales[0] === null ? null : short(b.sales[0]), net_income_last_12_months: b.profit[0] === null ? null : short(b.profit[0]),
      sales_next_12_months: lender ? null : short(ahead), net_margin_next_12_months_percent: margin === null ? null : percent(margin), net_income_next_12_months: profit === null ? null : short(profit),
      shares_next: shares === null ? null : short(shares), profit_per_share_next_12_months: shares && profit !== null ? Number((profit / shares).toFixed(2)) : null,
    },
  };
}

const FEWEST = 10;
/** The middle of its sector, over all companies that are listed. Pure. */
export function sectorItem(u: Universe, cik: number, day: string): Item | null {
  const own = u.peers.get(cik);
  if (!own) return null;
  const same = [...u.peers.values()].filter((p) => p.sector === own.sector && p.lender === own.lender);
  if (same.length < FEWEST) return null;
  const growths = same.flatMap((p) => p.grown.own ?? []);
  const margins = same.flatMap((p) => (p.lender ? [] : (marginsOf(p.b)?.now ?? [])));
  return {
    id: "sector", type: "sector", date: day, link: "https://www.sec.gov/data-research/sec-markets-data/financial-statement-data-sets", cik: null, about: "market", title: `Companies of its sector (${own.sector})`,
    data: { name: own.sector, companies: same.length, middle_sales_growth_percent: own.lender || !growths.length ? null : percent(Math.exp(middleOf(growths)) - 1), middle_net_margin_percent: margins.length ? percent(middleOf(margins)) : null },
  };
}

const PEERS = 5;
/** The listed companies with SEC's same industry code whose sales, of lenders whose equity, are nearest to its own. Pure. */
export function similarItem(u: Universe, cik: number, day: string): Item | null {
  const own = u.peers.get(cik);
  const measure = (p: Peer) => (p.lender ? p.b.equity : p.b.sales[0]);
  const mine = own && measure(own);
  if (!own?.sic || !mine || mine <= 0) return null;
  const near = [...u.peers.values()]
    .filter((p) => p.cik !== cik && p.sic === own.sic && p.lender === own.lender && (measure(p) ?? 0) > 0)
    .map((p) => ({ p, far: Math.abs(Math.log(measure(p)! / mine)) }))
    .sort((a, b) => a.far - b.far || a.p.cik - b.p.cik)
    .slice(0, PEERS);
  if (!near.length) return null;
  return {
    id: "similar", type: "similar", date: day, link: near[0]!.p.url, cik: null, about: "market", title: "Similar companies",
    data: {
      companies: near.map(({ p }) => ({ name: p.name, report: p.url, period_end: p.b.end, sales_12_months: p.b.sales[0] === null ? null : short(p.b.sales[0]), sales_growth_percent: p.lender || p.grown.own === null ? null : percent(Math.exp(p.grown.own) - 1), net_margin_percent: p.lender ? null : ((m) => (m ? percent(m.now) : null))(marginsOf(p.b)) })),
    },
  };
}

const [REPORTS, SHEETS] = [6, 3];
/** The newest reports, each with its quarter or year and the same one a year before, and the newest balance sheets. Pure. */
export function reportItems(f: Full, cik: number, moment: number, site: Pick<Site, "known">): Item[] {
  const at = (figure: string, months: number, end: string, before = moment) => site.known(f.rows.filter((r) => r.figure === figure && r.months === months) as never, figure, months as 0, before).findLast((r) => sameEnd(r.end, end));
  const newest = new Map<string, Full["reports"][number]>();
  for (const r of f.reports) if (r.at < moment && !newest.has(r.end)) newest.set(r.end, r);
  const reports = [...newest.values()].sort((a, b) => (a.end < b.end ? 1 : -1));
  const yearBefore = (end: string) => new Date(Date.UTC(Number(end.slice(0, 4)) - 1, Number(end.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return reports.slice(0, REPORTS).flatMap((r, i): Item[] => {
    const key = pageOf(r.url) ?? r.end;
    const months = at("netIncome", 3, r.end) ? 3 : 12;
    const value = (figure: string, end = r.end, m = months) => at(figure, m, end)?.value ?? null;
    const base = { date: dayOf(r.at), link: r.url, cik, about: "company" as const };
    const currency = at("netIncome", months, r.end)?.currency ?? "USD";
    const ago = yearBefore(r.end);
    return [
      {
        ...base, id: `results-${key}`, type: "results", title: `${r.form}, period to ${r.end}`,
        data: {
          form: r.form, period_end: r.end, months, currency, sales: value("revenue"), sales_a_year_before: value("revenue", ago), gross_profit: value("grossProfit"), operating_income: value("operatingIncome"), net_income: value("netIncome"), net_income_a_year_before: value("netIncome", ago),
          profit_per_share: value("eps"), profit_per_share_a_year_before: value("eps", ago), operating_cash_flow: value("operatingCash"), capital_spending: value("capitalSpending"), free_cash_flow: value("freeCash"), written_off: value("impairment"),
          shares_as_filed: at("shares", 0, r.end)?.value ?? null,
        },
      },
      ...(i < SHEETS ? [{ ...base, id: `sheet-${key}`, type: "balance-sheet" as const, title: `Balance sheet of ${r.end}`, data: { form: r.form, period_end: r.end, currency, cash: value("cash", r.end, 0), debt: value("debt", r.end, 0), equity: value("equity", r.end, 0) } }] : []),
    ].filter((item) => Object.entries(item.data).some(([k, v]) => v !== null && !["form", "period_end", "months", "currency"].includes(k))) as unknown as Item[];
  });
}
