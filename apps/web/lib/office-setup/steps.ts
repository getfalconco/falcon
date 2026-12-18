/**
 * The setup pass of a member's office (lib/office-setup/shared.ts): the
 * plan, the facts, each agent's prompt and schema, mock answers, and how an
 * answer is shown and checked. Pure (no network); the route
 * (app/api/office/setup/route.ts) calls the model and fetches the market tape.
 *
 * Reused from Falcon Fund (packages/engine/src/fund): the roster (who runs
 * each department, their model), facts ({F3} tokens, FactBook, renderFacts),
 * the compliance text checks and copy cleaning, and the price list for the
 * spend cap. The fund's prompts.ts is not imported (it pulls the sector file
 * reader); the rules below are its rules, reworded for one member's office.
 *
 * Numbers: every figure an agent sees is a fact computed here from the
 * member's holdings (or Macro's quotes); agents cite facts and write text.
 */

import industryFile from "../../../../packages/engine/data/company-industry.json";
import { sectorFor } from "../../scripts/sic-sectors.mjs";
import { analystFor, leadOf, type AgentSpec, type DepartmentId, type Effort } from "../../../../packages/engine/src/fund/roster.ts";
import { FactBook, factLines, renderFacts } from "../../../../packages/engine/src/fund/facts.ts";
import { textIssues } from "../../../../packages/engine/src/fund/compliance.ts";
import { cleanCopy } from "../../../../packages/engine/src/fund/copy.ts";
import type { Fact } from "../../../../packages/engine/src/fund/types.ts";
import { MAX_BRIEF_POSITIONS, type BriefPosition, type ComplianceNote, type PlanItem, type PriorWork, type Section, type SetupBrief } from "./shared";

/* ------------------------------------------------------------------ plan */

export type StepKind = "data" | "research" | "quant" | "macro" | "committee" | "pm" | "risk" | "trading" | "operations" | "ir" | "compliance";

/** The org chart's department names. */
export const DEPARTMENT_NAME: Record<StepKind, string> = {
  data: "Data",
  research: "Sector analysts",
  quant: "Quant research",
  macro: "Macro / strategy",
  committee: "Investment committee",
  pm: "Portfolio manager",
  risk: "Risk",
  trading: "Trading / execution",
  operations: "Operations",
  ir: "Investor relations",
  compliance: "Compliance",
};

/** Most sector analysts in one setup run (the sectors with the most weight; the rest are named to the PM). */
export const MAX_ANALYSTS = 3;

/**
 * The setup pass's budget per agent: the roster's model at medium effort
 * (low effort mostly skips thinking, and the screen shows it), with a much
 * smaller output ceiling than the house fund's daily run, so one run stays
 * well under the cap and each call well under the function's time limit.
 */
const BUDGET: Record<StepKind, { effort: Effort; maxTokens: number }> = {
  data: { effort: "medium", maxTokens: 4000 },
  research: { effort: "medium", maxTokens: 3500 },
  quant: { effort: "medium", maxTokens: 3000 },
  macro: { effort: "medium", maxTokens: 3000 },
  committee: { effort: "medium", maxTokens: 3000 },
  pm: { effort: "medium", maxTokens: 3500 },
  risk: { effort: "medium", maxTokens: 2500 },
  trading: { effort: "medium", maxTokens: 3000 },
  operations: { effort: "medium", maxTokens: 4000 },
  ir: { effort: "medium", maxTokens: 2500 },
  compliance: { effort: "medium", maxTokens: 3000 },
};

const ORDER: StepKind[] = ["data", "research", "quant", "macro", "committee", "pm", "risk", "trading", "operations", "ir", "compliance"];

export function kindOf(key: string): StepKind | null {
  const k = key.split(":")[0] as StepKind;
  return ORDER.includes(k) ? k : null;
}

/** The agent for a plan key with the setup budget, or null (research:none, an unknown sector). */
export function agentForKey(key: string): AgentSpec | null {
  const kind = kindOf(key);
  if (!kind) return null;
  const base = kind === "research" ? analystFor(key.slice("research:".length) || null) : leadOf(kind as DepartmentId);
  return base ? { ...base, ...BUDGET[kind] } : null;
}

const STOCK_KINDS = new Set(["stock", "adr", "option"]);
const FUND_KINDS = new Set(["etf", "fund"]);

type Industry = { companies: Record<string, [number | null, number | null]> };
const INDUSTRY = (industryFile as unknown as Industry).companies;

/** A ticker's GICS sector from its SEC SIC code (the Graph's mapping), or null. Pure. */
export function sectorOfTicker(ticker: string | null): string | null {
  if (!ticker) return null;
  const dashed = ticker.replace(/\./g, "-");
  const row = INDUSTRY[dashed] ?? INDUSTRY[ticker];
  return (sectorFor(dashed, row?.[0] ?? undefined) as string | null) ?? null;
}

/** The sector of a position (stocks, ADRs and options by their underlying), else null. */
export function sectorOfPosition(p: Pick<BriefPosition, "kind" | "ticker">): string | null {
  return STOCK_KINDS.has(p.kind) ? sectorOfTicker(p.ticker) : null;
}

/** Sectors by weight (then by count) over holdings and watched names. Pure. */
export function sectorsByWeight(brief: SetupBrief, watch: readonly string[]): { sector: string; weight: number; names: number }[] {
  const shape = portfolioShape(brief);
  const by = new Map<string, { weight: number; names: number }>();
  for (const h of shape.rows) {
    if (!h.sector) continue;
    const s = by.get(h.sector) ?? { weight: 0, names: 0 };
    s.weight += h.weight ?? 0;
    s.names += 1;
    by.set(h.sector, s);
  }
  for (const t of watch) {
    const sector = sectorOfTicker(t);
    if (!sector) continue;
    const s = by.get(sector) ?? { weight: 0, names: 0 };
    s.names += 1;
    by.set(sector, s);
  }
  return [...by.entries()].map(([sector, s]) => ({ sector, ...s })).sort((a, b) => b.weight - a.weight || b.names - a.names || a.sector.localeCompare(b.sector));
}

/** The run's agents in org-chart order. Pure. */
export function buildPlan(brief: SetupBrief, watch: readonly string[]): PlanItem[] {
  const item = (key: string, kind: StepKind, skipped?: string): PlanItem => {
    const a = skipped ? null : agentForKey(key);
    return { key, department: kind as DepartmentId, departmentName: DEPARTMENT_NAME[kind], agent: a ? { id: a.id, name: a.name, title: a.title } : null, ...(skipped ? { skipped } : {}) };
  };
  const sectors = sectorsByWeight(brief, watch)
    .filter((s) => analystFor(s.sector))
    .slice(0, MAX_ANALYSTS);
  const research = sectors.length
    ? sectors.map((s) => item(`research:${s.sector}`, "research"))
    : [item("research:none", "research", "No stocks to cover yet. The analysts start when you add holdings or names to watch.")];
  return [item("data", "data"), ...research, ...ORDER.slice(2).map((k) => item(k, k))];
}

/* ------------------------------------------------------------------ the portfolio, computed */

export type HoldingRow = BriefPosition & { label: string; sector: string | null; group: string; weight: number | null };

/** Watch lines of a member's office at setup (code constants, shown to agents as facts). */
export const WATCH_LINES = { position: 0.15, sector: 0.4 } as const;

/**
 * Weights and totals over the included positions: each position's share of
 * its currency group's gross value, for the largest group (the others carry
 * no weight). Pure.
 */
export function portfolioShape(brief: SetupBrief) {
  const groups = new Map<string, { gross: number; value: number; day: number; hasDay: boolean; n: number }>();
  for (const p of brief.positions) {
    const g = groups.get(p.currency ?? "USD") ?? { gross: 0, value: 0, day: 0, hasDay: false, n: 0 };
    g.n += 1;
    if (p.value !== null) {
      g.gross += Math.abs(p.value);
      g.value += p.value;
      if (p.dayChangePct !== null && p.dayChangePct > -100) {
        g.day += p.value - p.value / (1 + p.dayChangePct / 100);
        g.hasDay = true;
      }
    }
    groups.set(p.currency ?? "USD", g);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].gross - a[1].gross);
  const main = ordered[0] && ordered[0][1].gross > 0 ? ordered[0][0] : null;
  const mainGross = main ? groups.get(main)!.gross : 0;
  const rows: HoldingRow[] = brief.positions.map((p) => {
    const group = p.currency ?? "USD";
    return {
      ...p,
      label: p.kind === "option" ? p.symbol : (p.ticker ?? p.symbol),
      sector: sectorOfPosition(p),
      group,
      weight: main && group === main && p.value !== null ? (Math.abs(p.value) / mainGross) * 100 : null,
    };
  });
  rows.sort((a, b) => (b.weight ?? -1) - (a.weight ?? -1));
  const weights = rows.map((r) => (r.weight ?? 0) / 100).filter((w) => w > 0);
  const hhi = weights.reduce((s, w) => s + w * w, 0);
  const sectors = new Map<string, number>();
  for (const r of rows) {
    const bucket = r.sector ?? (FUND_KINDS.has(r.kind) ? "Funds and ETFs" : r.kind === "crypto" ? "Crypto" : "Other");
    sectors.set(bucket, (sectors.get(bucket) ?? 0) + (r.weight ?? 0));
  }
  const cash = new Map<string, number>();
  for (const a of brief.accounts) if (a.cash !== null) cash.set(a.currency ?? "USD", (cash.get(a.currency ?? "USD") ?? 0) + a.cash);
  return {
    main,
    totals: ordered.map(([currency, g]) => ({ currency, value: g.value, day: g.hasDay ? g.day : null, positions: g.n })),
    rows,
    top: weights[0] ?? null,
    top5: weights.length ? weights.slice(0, 5).reduce((s, w) => s + w, 0) : null,
    effectiveNames: hhi > 0 ? 1 / hhi : null,
    sectors: [...sectors.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]),
    cash,
  };
}

export type Book = {
  facts: Fact[];
  /** The holdings as prompt lines, citing facts. */
  holdings: string;
  /** Code's checks against the watch lines, citing facts. */
  checks: string[];
  /** The starting state as Operations records it, citing facts. */
  record: string;
  /** Sector and the tickers in it (for the analysts). */
  rows: HoldingRow[];
  shape: ReturnType<typeof portfolioShape>;
};

const MAX_ROW_FACTS = 30;

/** The run's facts from the brief: the same brief always gives the same ids. Pure. */
export function buildBook(brief: SetupBrief): Book {
  const book = new FactBook("F");
  const src = "your holdings";
  const at = brief.asOf;
  const shape = portfolioShape(brief);
  const money = (label: string, v: number, currency: string) => (currency === "USD" ? book.add(label, round2(v), "usd", src, at) : book.add(`${label} (${currency})`, round2(v), "level", src, at));
  const totalIds = shape.totals.map((t) => ({ t, value: money("Portfolio value", t.value, t.currency), day: t.day !== null ? money("Portfolio move today", t.day, t.currency) : null }));
  const positions = book.add("Positions", brief.positions.length, "count", src, at);
  const accounts = book.add("Accounts", brief.accounts.length, "count", src, at);
  const cashIds = [...shape.cash.entries()].map(([c, v]) => money("Cash across accounts", v, c));
  const mainTotal = shape.totals.find((t) => t.currency === shape.main);
  const mainCash = shape.main ? shape.cash.get(shape.main) : undefined;
  const cashShare = mainTotal && mainCash !== undefined && mainTotal.value + mainCash > 0 ? book.add("Cash share of value plus cash", mainCash / (mainTotal.value + mainCash), "pct", src, at) : null;
  const top = shape.top !== null ? book.add("Largest position weight", shape.top, "pct", "computed from your holdings", at) : null;
  const top5 = shape.top5 !== null ? book.add("Five largest positions weight", shape.top5, "pct", "computed from your holdings", at) : null;
  const eff = shape.effectiveNames !== null ? book.add("Effective number of positions (one over the sum of squared weights)", round2(shape.effectiveNames), "level", "computed from your holdings", at) : null;
  const posLine = book.add("Single-position watch line", WATCH_LINES.position, "pct", "Falcon office default", at);
  const secLine = book.add("Sector watch line", WATCH_LINES.sector, "pct", "Falcon office default", at);
  const sectorIds = new Map(shape.sectors.map(([s, w]) => [s, book.add(`${s} weight`, w / 100, "pct", "computed from your holdings", at)]));
  const bench = brief.benchmark ? book.add(`${brief.benchmark.symbol} change since ${brief.benchmark.from}`, brief.benchmark.changePct / 100, "ret", "Falcon prices", at) : null;

  const lines: string[] = [];
  const checks: string[] = [];
  shape.rows.forEach((r, i) => {
    const parts = [`${r.label}, ${r.name}, ${r.kind}${r.sector ? `, ${r.sector}` : ""}${r.currency && r.currency !== "USD" ? `, in ${r.currency}` : ""}`];
    if (i < MAX_ROW_FACTS) {
      const w = r.weight !== null ? book.add(`${r.label} weight`, r.weight / 100, "pct", src, at) : null;
      const v = r.value !== null ? money(`${r.label} value`, r.value, r.currency ?? "USD") : null;
      const d = r.dayChangePct !== null ? book.add(`${r.label} move today`, r.dayChangePct / 100, "ret", "quote", at) : null;
      const g = r.unrealizedPct !== null ? book.add(`${r.label} gain since cost`, r.unrealizedPct / 100, "ret", src, at) : null;
      const cites = [w && `weight {${w}}`, v && `value {${v}}`, d && `today {${d}}`, g && `since cost {${g}}`].filter(Boolean);
      parts.push(cites.length ? cites.join(", ") : "no value or price");
      if (w && r.weight !== null && r.weight / 100 > WATCH_LINES.position) checks.push(`${r.label} weight {${w}} is above the single-position watch line {${posLine}}.`);
    } else parts.push("smaller position, no figures listed");
    if (r.value === null) checks.push(`${r.label} has no current value (no quantity or price).`);
    lines.push(parts.join(": "));
  });
  for (const [s, w] of shape.sectors) {
    if (w / 100 > WATCH_LINES.sector && s !== "Funds and ETFs") checks.push(`${s} weight {${sectorIds.get(s)}} is above the sector watch line {${secLine}}.`);
  }
  if (!brief.positions.length) checks.push("No positions were loaded for the included accounts.");
  if (!checks.length) checks.push("Every position is within the watch lines and has a value.");

  const summary = [
    ...totalIds.map(({ t, value, day }) => `Value ${t.currency === "USD" ? "" : `in ${t.currency} `}{${value}}${day ? `, moved {${day}} today` : ""}.`),
    `Positions {${positions}} across accounts {${accounts}}.`,
    ...cashIds.map((id) => `Cash {${id}}.`),
    cashShare ? `Cash share {${cashShare}}.` : "",
    top ? `Largest position {${top}}, five largest {${top5}}, effective number of positions {${eff}}.` : "",
    `Watch lines: single position {${posLine}}, sector {${secLine}}.`,
    sectorIds.size ? `Sectors: ${[...sectorIds.entries()].map(([s, id]) => `${s} {${id}}`).join(", ")}.` : "",
    bench ? `Benchmark ${brief.benchmark!.symbol} {${bench}}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const record = `Prices as of ${at}. Accounts: ${brief.accounts.map((a) => (a.broker && a.broker !== a.name ? `${a.name} at ${a.broker}` : a.name)).join(", ") || "none"}. ${summary}`;

  return { facts: book.facts, holdings: [summary, "", ...lines].join("\n"), checks, record, rows: shape.rows, shape };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Adds market facts (Macro's tape) after the portfolio's, numbered on. Pure. */
export function withMarketFacts(base: readonly Fact[], market: readonly { label: string; value: number; unit: Fact["unit"]; source: string; asOf: string }[]): Fact[] {
  const out = [...base];
  for (const m of market) out.push({ id: `F${out.length + 1}`, ...m });
  return out;
}

/** Market facts the browser sent back: kept only when they continue the portfolio's numbering exactly. Pure. */
export function cleanMarketFacts(raw: unknown, base: readonly Fact[]): Fact[] {
  if (!Array.isArray(raw)) return [];
  const out: Fact[] = [];
  const units = new Set<Fact["unit"]>(["usd", "pct", "ret", "pp", "count", "x", "bps", "shares", "text", "date", "level"]);
  for (const [i, f] of raw.slice(0, 40).entries()) {
    if (!f || typeof f !== "object") break;
    const x = f as Record<string, unknown>;
    if (x.id !== `F${base.length + i + 1}` || typeof x.label !== "string" || (typeof x.value !== "number" && typeof x.value !== "string") || !units.has(x.unit as Fact["unit"])) break;
    if (typeof x.value === "number" && !Number.isFinite(x.value)) break;
    out.push({ id: x.id, label: x.label.slice(0, 120), value: typeof x.value === "string" ? x.value.slice(0, 80) : x.value, unit: x.unit as Fact["unit"], source: String(x.source ?? "quote").slice(0, 60), asOf: String(x.asOf ?? "").slice(0, 40) });
  }
  return out;
}

/** The market tape Macro reads: index, small caps, volatility, rates, dollar, oil, gold, and the member's sector ETFs. */
export const MACRO_SYMBOLS = ["SPY", "QQQ", "IWM", "^VIX", "^TNX", "DX-Y.NYB", "CL=F", "GC=F"] as const;
export const SECTOR_ETF: Record<string, string> = {
  "Communication Services": "XLC",
  "Consumer Discretionary": "XLY",
  "Consumer Staples": "XLP",
  Energy: "XLE",
  Financials: "XLF",
  "Health Care": "XLV",
  Industrials: "XLI",
  "Information Technology": "XLK",
  Materials: "XLB",
  "Real Estate": "XLRE",
  Utilities: "XLU",
};
const SYMBOL_NAME: Record<string, string> = {
  SPY: "S&P 500 ETF (SPY)",
  QQQ: "Nasdaq-100 ETF (QQQ)",
  IWM: "Russell 2000 ETF (IWM)",
  "^VIX": "VIX volatility index",
  "^TNX": "US 10-year Treasury yield index (^TNX)",
  "DX-Y.NYB": "US dollar index",
  "CL=F": "WTI crude oil future",
  "GC=F": "Gold future",
};

/** Quotes as facts: a level and a move for each symbol. Pure. */
export function marketFactsFrom(quotes: Readonly<Record<string, { price: number; changePct: number | null; at: number | null } | undefined>>, sectors: readonly string[], now: string) {
  const want = [...MACRO_SYMBOLS, ...sectors.map((s) => SECTOR_ETF[s]).filter((s): s is string => Boolean(s))];
  const out: { label: string; value: number; unit: Fact["unit"]; source: string; asOf: string }[] = [];
  for (const sym of want) {
    const q = quotes[sym];
    if (!q || !Number.isFinite(q.price)) continue;
    const name = SYMBOL_NAME[sym] ?? `${Object.keys(SECTOR_ETF).find((k) => SECTOR_ETF[k] === sym)} sector ETF (${sym})`;
    const asOf = q.at ? new Date(q.at).toISOString() : now;
    out.push({ label: `${name} level`, value: round2(q.price), unit: "level", source: "quote", asOf });
    if (q.changePct !== null && Number.isFinite(q.changePct)) out.push({ label: `${name} move today`, value: q.changePct / 100, unit: "ret", source: "quote", asOf });
  }
  return out;
}

/* ------------------------------------------------------------------ the member's settings */

export type SetupProfile = { lines: string[]; watch: string[]; morningNote: string | null };

const LABELS: Record<string, Record<string, string>> = {
  holding: { days_weeks: "Days or weeks", months: "Months", years: "Years" },
  instruments: { stocks: "Stocks", etfs: "ETFs", options: "Options" },
  benchmark: { sp500: "S&P 500", bist100: "BIST 100", gold: "Gold", try_inflation: "Inflation in TRY", usd_cash: "USD cash" },
  topics: {
    earnings: "Earnings and guidance",
    filings: "SEC filings and insider trades",
    macro: "Fed and macro",
    options: "Options activity",
    supply_chain: "Suppliers and competitors",
    alt_data: "Alternative data",
  },
  alerts: { critical: "Only critical", important: "Important", everything: "Everything" },
  language: { en: "English", tr: "Turkish" },
  length: { short: "Short", detailed: "Detailed" },
};

const pick = (group: string, v: unknown) => (typeof v === "string" ? LABELS[group]?.[v] : undefined);
const pickAll = (group: string, v: unknown) => (Array.isArray(v) ? v.map((x) => pick(group, x)).filter((x): x is string => Boolean(x)) : []);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The member's settings (AnalystSetupV1) as plain lines; unknown values are dropped. Pure. */
export function cleanSetup(raw: unknown): SetupProfile {
  const s = obj(raw);
  const inv = obj(s.investing);
  const w = obj(s.watching);
  const n = obj(s.notes);
  const watch = (Array.isArray(obj(s.portfolio).watch) ? (obj(s.portfolio).watch as unknown[]) : [])
    .filter((t): t is string => typeof t === "string" && /^[A-Z][A-Z0-9.-]{0,11}$/.test(t))
    .slice(0, 20);
  const time = typeof n.morningNote === "string" && /^\d{2}:\d{2}$/.test(n.morningNote) ? n.morningNote : null;
  const zone = typeof n.timeZone === "string" && /^[A-Za-z_]+(?:\/[A-Za-z_+-]+){0,2}$/.test(n.timeZone) ? n.timeZone : null;
  const currency = inv.currency === "USD" || inv.currency === "TRY" ? inv.currency : null;
  const lines = [
    pick("holding", inv.holding) && `Usually holds a stock for: ${pick("holding", inv.holding)}`,
    pickAll("instruments", inv.instruments).length && `Trades: ${pickAll("instruments", inv.instruments).join(", ")}`,
    pick("benchmark", inv.benchmark) && `Compares returns to: ${pick("benchmark", inv.benchmark)}`,
    currency && `Shows returns in: ${currency}`,
    pickAll("topics", w.topics).length && `Topics to watch: ${pickAll("topics", w.topics).join(", ")}`,
    w.explainTerms === true && "Wants finance terms explained the first time they come up",
    time && `Morning note at ${time}${zone ? ` (${zone})` : ""}`,
    pick("alerts", n.alerts) && `Alert level: ${pick("alerts", n.alerts)}`,
    pick("language", n.language) && `Language: ${pick("language", n.language)}`,
    pick("length", n.length) && `Note length: ${pick("length", n.length)}`,
  ].filter((x): x is string => typeof x === "string" && x.length > 0);
  return { lines, watch, morningNote: time };
}

/** The brief as the browser sent it, checked and clipped. Pure. */
export function cleanBrief(raw: unknown): SetupBrief {
  const b = obj(raw);
  const num = (v: unknown, max = 1e13) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max ? v : null);
  const text = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n) : "");
  const cur = (v: unknown) => (typeof v === "string" && /^[A-Z]{3}$/.test(v) ? v : null);
  const positions = (Array.isArray(b.positions) ? b.positions : []).slice(0, MAX_BRIEF_POSITIONS).flatMap((x): BriefPosition[] => {
    const p = obj(x);
    const symbol = text(p.symbol, 32);
    if (!symbol) return [];
    const ticker = typeof p.ticker === "string" && /^[A-Z][A-Z0-9.-]{0,11}$/.test(p.ticker) ? p.ticker : null;
    return [
      {
        ticker,
        symbol,
        name: text(p.name, 80) || symbol,
        kind: ["stock", "etf", "fund", "adr", "option", "crypto", "future", "other"].includes(String(p.kind)) ? String(p.kind) : "other",
        value: num(p.value),
        dayChangePct: num(p.dayChangePct, 1000),
        unrealizedPct: num(p.unrealizedPct, 1e5),
        currency: cur(p.currency),
      },
    ];
  });
  const accounts = (Array.isArray(b.accounts) ? b.accounts : []).slice(0, 20).map((x) => {
    const a = obj(x);
    return { name: text(a.name, 60) || "Account", broker: text(a.broker, 60) || null, cash: num(a.cash), currency: cur(a.currency) };
  });
  const bm = obj(b.benchmark);
  const benchmark =
    typeof bm.symbol === "string" && /^[A-Z^.=-]{1,12}$/.test(bm.symbol) && typeof bm.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(bm.from) && num(bm.changePct, 1000) !== null
      ? { symbol: bm.symbol, from: bm.from, changePct: bm.changePct as number }
      : null;
  const asOf = typeof b.asOf === "string" && Number.isFinite(Date.parse(b.asOf)) ? new Date(b.asOf).toISOString() : new Date().toISOString();
  return { accounts, positions, benchmark, asOf };
}

/* ------------------------------------------------------------------ prompts */

export const SETUP_RULES = `You work in a member's own Falcon office: language model agents organized like an investment firm, set up for one private investor (the member) and their real portfolio. This is the setup pass: the office reads the member's holdings and settings for the first time and writes its first view. Nothing is traded. The member reads what you write.

Rules for every answer:

1. Numbers. Never write a figure of your own: no prices, percentages, returns, counts, dollar amounts, ratios or computed dates. Every figure comes from the FACTS list in the request. Cite a fact as {F3}, exactly like that, and the page shows the computed value in its place. Return facts show their own sign (+2.10% or -2.10%), so write "moved {F4}", not "fell {F4}".
2. Time. You only know what this request gives you, stamped with the time of the run. Do not use your memory of prices, results or events.
3. Sources. Use only the holdings, settings, facts and earlier desks' notes given here. Say when something you would need is not given.
4. Copy. Plain, specific English. No em dashes or en dashes (use commas, colons, or the word "to"), no middle dots, no bullet characters inside text, no emojis, no hype and no "AI" labels. Short sentences. Write for an informed private investor.
5. Honesty. This is a first look with thin data: say so where it matters. Doing nothing is a valid decision; say why.
6. Scope. You do not give personal financial advice and you place no orders. Say what the office will watch and why.
7. Output. Answer only with the JSON object the schema describes. Be brief: a few sentences per text field. Keep "reasoning" to the points that drove your answer, in one or two short paragraphs.`;

const ROLE: Record<StepKind, string> = {
  data: `Code has read the member's holdings from the accounts they included and priced them. You check that pack and brief the desks: what is in it, what is missing or stale (positions without a value or without a move today, accounts without a cash figure, holdings no desk covers), and which holdings deserve the desks' attention first. Report gaps exactly as you see them; do not invent new ones.`,
  research: `You read the member's holdings in your sector and the names they watch there. For each, write a short note: what the position is to this portfolio and what you will watch for it (earnings, guidance, filings, the news types that move it), and whether it needs a closer look (keep, watch or review). There is no news in this pass, so claim none. Write an idea only when the holdings themselves suggest one to research next (a heavy weight, a large gain or loss since cost); give its thesis and what would prove it wrong.`,
  quant: `Code computed the portfolio's shape: concentration, sector weights, each holding's move today and gain since cost, and the benchmark. You read those results and the analysts' ideas. For each idea give a verdict: supports, mixed, contradicts or insufficient. No backtest ran in this setup pass, so an idea that rests on history is insufficient until one does; say which test would settle it. Then say in plain words what the figures show about the portfolio's shape.`,
  macro: `You read the market tape (index, small caps, volatility, rates, dollar, oil, gold and the sector ETFs of the member's holdings, all given as facts) and the member's sector mix. Set one stance for this member's office (risk_on, neutral or risk_off), summarize the tape, give a tilt for the member's sectors where there is a clear reason, and name the risks that would change your view. A stance is a view, not a forecast of a number. If the tape is missing, say so and stay neutral.`,
  committee: `You chair this member's investment committee. Read the member's settings (holding period, what they trade, benchmark, currency, topics), the office's watch lines and code's checks against them (given as facts), and the desks' notes. Write the committee's first minutes: the ground rules the Portfolio manager follows for this member, in words that cite the watch lines as facts, and pointed questions the PM must answer about positions out of line with the member's settings. You set no numbers; code keeps the watch lines.`,
  pm: `You run this member's office. Read the desks' notes, the quant review, the macro view and the committee's ground rules. Write the office's first view of the portfolio: which holdings to keep, watch or review, and why, and answer the committee's questions. This is setup: propose no trades and no weights. When something looks out of line, say what the office will watch and what would make you raise it with the member.`,
  risk: `Code has checked the member's portfolio against the office's watch lines (single position, sector, cash, missing prices) and shows the results. Read them with the Portfolio manager's first view. Decide: approve (the first view stands) or stop (something must be raised with the member before the office goes further), with specific reasons. Do not invent checks.`,
  trading: `At setup the office places no orders, and none were approved for you. Confirm there is nothing to execute. Then say what you will watch when orders come later: liquidity of the member's names, option expiries, the trading hours of their markets. Orders are paper orders only, and only after Risk and Compliance.`,
  operations: `Code recorded the member's starting state (value, positions, accounts, cash and the time of the prices) and ran the checks below. Write the opening record: what was recorded and from which accounts, and any gap a later reconciliation must close, exactly as the checks found it.`,
  ir: `Write the member's short welcome: what their office is now, what the desks found in this first look, what the office will watch, and what happens next (the morning note at the time they chose). Second person, plain language, under 150 words. No promises, no predictions, no marketing.`,
  compliance: `Code checked every step of this run as it landed (figures without a fact, facts that do not exist, copy rules, names outside the member's holdings) and its findings are listed. Review the whole record: anything that reads as personal advice or a promise, a claim the inputs do not support, a figure without a fact, an order at setup. Record findings as info, warning or breach, and write a short summary for the member's file.`,
};

/** The rules, who the agent is, its role (and a sector analyst's coverage). Pure. */
export function systemFor(kind: StepKind, agent: AgentSpec): string {
  const sector = kind === "research" && agent.coverage?.length ? ` You cover ${agent.coverage.join(" and ")} for this member: ${agent.focus ?? "the companies in it"}.` : "";
  return `${SETUP_RULES}\n\nYou are ${agent.name}, ${agent.title}. ${ROLE[kind]}${sector}`;
}

const s = { type: "string" } as const;
const sArr = { type: "array", items: { type: "string" } } as const;
const o = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items: unknown) => ({ type: "array", items });
const en = (values: readonly string[]) => ({ type: "string", enum: [...values] });

export const SCHEMAS: Record<StepKind, Record<string, unknown>> = {
  data: o({ summary: s, gaps: sArr, focus: arr(o({ holding: s, why: s })), reasoning: s }),
  research: o({
    holdings: arr(o({ ticker: s, stance: en(["keep", "watch", "review"]), note: s })),
    ideas: arr(o({ ticker: s, direction: en(["long", "short"]), thesis: s, kill_criteria: s })),
    message_to_pm: s,
    reasoning: s,
  }),
  quant: o({ reviews: arr(o({ ticker: s, verdict: en(["supports", "mixed", "contradicts", "insufficient"]), note: s })), portfolio_shape: s, tests_to_run: sArr, reasoning: s }),
  macro: o({ stance: en(["risk_on", "neutral", "risk_off"]), summary: s, tilts: arr(o({ sector: s, tilt: en(["overweight", "neutral", "underweight"]), why: s })), risks: sArr, reasoning: s }),
  committee: o({ minutes: s, ground_rules: sArr, questions_for_pm: sArr, reasoning: s }),
  pm: o({ first_view: s, focus: arr(o({ ticker: s, action: en(["keep", "watch", "review"]), why: s })), message_to_risk: s, reasoning: s }),
  risk: o({ decision: en(["approve", "stop"]), summary: s, flags: sArr, reasoning: s }),
  trading: o({ summary: s, will_watch: sArr, reasoning: s }),
  operations: o({ record: s, issues: sArr, reasoning: s }),
  ir: o({ title: s, welcome: s, reasoning: s }),
  compliance: o({ findings: arr(o({ severity: en(["info", "warning", "breach"]), text: s })), summary: s, reasoning: s }),
};

const PRIOR_CHARS = 3500;
const PRIOR_TOTAL = 18_000;

/** Earlier desks' answers as the next agent reads them (with fact tokens), newest last, clipped. Pure. */
export function priorBlock(prior: readonly PriorWork[], plan: readonly string[]): string {
  let left = PRIOR_TOTAL;
  const out: string[] = [];
  for (const p of prior) {
    if (!plan.includes(p.key) || left <= 0) continue;
    const a = agentForKey(p.key);
    const kind = kindOf(p.key)!;
    const head = `## ${DEPARTMENT_NAME[kind]}${a ? ` (${a.name}, ${a.title})` : ""}`;
    const body = p.raw.slice(0, Math.min(PRIOR_CHARS, left));
    left -= body.length;
    out.push(`${head}\n${body}`);
  }
  return out.join("\n\n");
}

export type StepInput = {
  key: string;
  brief: SetupBrief;
  profile: SetupProfile;
  book: Book;
  /** All facts the agent may cite (the portfolio's, then any market facts). */
  facts: Fact[];
  prior: readonly PriorWork[];
  plan: readonly string[];
  runAt: string;
};

/** The user message of a step. Pure. */
export function userFor(kind: StepKind, x: StepInput): string {
  const parts: string[] = [`RUN: setup pass started ${x.runAt}. Member's prices as of ${x.brief.asOf}.`];
  parts.push(`MEMBER SETTINGS:\n${x.profile.lines.length ? x.profile.lines.join("\n") : "None given."}`);
  parts.push(`FACTS (cite as {F#}):\n${factLines(x.facts)}`);
  if (kind === "research") {
    const sector = x.key.slice("research:".length);
    const rows = x.book.rows.filter((r) => r.sector === sector);
    const own = x.book.holdings.split("\n").filter((l) => rows.some((r) => l.startsWith(`${r.label},`)));
    const watched = x.profile.watch.filter((t) => sectorOfTicker(t) === sector);
    parts.push(`YOUR SECTOR: ${sector}\nHOLDINGS IN IT:\n${own.join("\n") || "None."}\nWATCHED NAMES IN IT: ${watched.join(", ") || "None."}`);
    parts.push(`WHOLE PORTFOLIO, FOR CONTEXT:\n${x.book.holdings.split("\n")[0]}`);
  } else {
    parts.push(`HOLDINGS (largest first):\n${x.book.holdings}`);
    parts.push(`WATCH LIST: ${x.profile.watch.map((t) => `${t}${sectorOfTicker(t) ? ` (${sectorOfTicker(t)})` : ""}`).join(", ") || "None."}`);
  }
  if (kind === "committee" || kind === "risk" || kind === "pm") parts.push(`CODE CHECKS AGAINST THE WATCH LINES:\n${x.book.checks.join("\n")}`);
  if (kind === "operations") parts.push(`STARTING STATE (recorded by code):\n${x.book.record}\nCHECKS:\n${x.book.checks.join("\n")}`);
  if (kind === "pm" || kind === "committee") {
    const covered = x.plan.filter((k) => k.startsWith("research:") && k !== "research:none").map((k) => k.slice(9));
    const uncovered = [...new Set(x.book.rows.map((r) => r.sector).filter((sct): sct is string => Boolean(sct) && !covered.includes(sct!)))];
    if (uncovered.length) parts.push(`SECTORS NO ANALYST COVERED IN THIS PASS: ${uncovered.join(", ")}`);
  }
  if (kind === "compliance") {
    const notes = x.prior.flatMap((p) => codeChecks(p.key, p.raw, x.facts, x.book, x.profile.watch).filter((n) => n.severity !== "ok").map((n) => `${p.key}: ${n.text}`));
    parts.push(`CODE FINDINGS ON EARLIER STEPS:\n${notes.join("\n") || "None."}`);
  }
  const prior = priorBlock(x.prior, x.plan);
  parts.push(`EARLIER DESKS IN THIS RUN:\n${prior || "None yet."}`);
  parts.push(`TASK: ${TASK[kind]}`);
  return parts.join("\n\n");
}

const TASK: Record<StepKind, string> = {
  data: "Brief the desks on this member's data pack.",
  research: "Write your notes on the member's names in your sector.",
  quant: "Review the analysts' ideas and describe the portfolio's shape.",
  macro: "Give this member's office its market view.",
  committee: "Write the committee's first minutes for this member.",
  pm: "Write the office's first view of this member's portfolio. No trades.",
  risk: "Approve or stop the first view, with reasons.",
  trading: "Confirm there is nothing to execute at setup and say what you will watch.",
  operations: "Write the opening record of this member's office.",
  ir: "Write the member's welcome.",
  compliance: "Review the whole run and record your findings.",
};

/* ------------------------------------------------------------------ answers */

type J = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v : []);

/** An answer as labelled sections, figures still as tokens. Pure. */
export function sectionsOf(kind: StepKind, a: J): Section[] {
  const items = (v: unknown, f: (x: J) => string) => list(v).map((x) => f(obj(x))).filter(Boolean);
  const out: Section[] = [];
  const push = (label: string, text: string | string[]) => {
    if (Array.isArray(text)) {
      if (text.length) out.push({ label, items: text });
    } else if (text) out.push({ label, text });
  };
  switch (kind) {
    case "data":
      push("Summary", str(a.summary));
      push("Gaps", list(a.gaps).map(str).filter(Boolean));
      push("Look first at", items(a.focus, (x) => `${str(x.holding)}: ${str(x.why)}`));
      break;
    case "research":
      push("Holdings", items(a.holdings, (x) => `${str(x.ticker)}, ${str(x.stance)}: ${str(x.note)}`));
      push("Ideas", items(a.ideas, (x) => `${str(x.ticker)} ${str(x.direction)}: ${str(x.thesis)} Wrong if: ${str(x.kill_criteria)}`));
      push("To the PM", str(a.message_to_pm));
      break;
    case "quant":
      push("Idea reviews", items(a.reviews, (x) => `${str(x.ticker)}, ${str(x.verdict)}: ${str(x.note)}`));
      push("Portfolio shape", str(a.portfolio_shape));
      push("Tests to run", list(a.tests_to_run).map(str).filter(Boolean));
      break;
    case "macro":
      push("Stance", str(a.stance).replace("_", " "));
      push("Summary", str(a.summary));
      push("Tilts", items(a.tilts, (x) => `${str(x.sector)}, ${str(x.tilt)}: ${str(x.why)}`));
      push("Risks", list(a.risks).map(str).filter(Boolean));
      break;
    case "committee":
      push("Minutes", str(a.minutes));
      push("Ground rules", list(a.ground_rules).map(str).filter(Boolean));
      push("Questions for the PM", list(a.questions_for_pm).map(str).filter(Boolean));
      break;
    case "pm":
      push("First view", str(a.first_view));
      push("Focus", items(a.focus, (x) => `${str(x.ticker)}, ${str(x.action)}: ${str(x.why)}`));
      push("To Risk", str(a.message_to_risk));
      break;
    case "risk":
      push("Decision", str(a.decision) === "stop" ? "Stop" : str(a.decision) ? "Approve" : "");
      push("Summary", str(a.summary));
      push("Flags", list(a.flags).map(str).filter(Boolean));
      break;
    case "trading":
      push("Summary", str(a.summary));
      push("Will watch", list(a.will_watch).map(str).filter(Boolean));
      break;
    case "operations":
      push("Record", str(a.record));
      push("Issues", list(a.issues).map(str).filter(Boolean));
      break;
    case "ir":
      push(str(a.title) || "Welcome", str(a.welcome));
      break;
    case "compliance":
      push("Summary", str(a.summary));
      push("Findings", items(a.findings, (x) => `${str(x.severity)}: ${str(x.text)}`));
      break;
  }
  return out;
}

/** Sections as one text, for the agents after this one. Pure. */
export function rawOf(sections: readonly Section[]): string {
  return sections.map((x) => (x.items ? `${x.label}:\n${x.items.map((i) => `- ${i}`).join("\n")}` : `${x.label}: ${x.text}`)).join("\n");
}

/** Figures in, copy rules applied: what the page shows. Pure. */
export function showText(text: string, facts: readonly Fact[]): string {
  return cleanCopy(renderFacts(text, facts).text);
}

export function renderSections(sections: readonly Section[], facts: readonly Fact[]): Section[] {
  return sections.map((x) => (x.items ? { label: x.label, items: x.items.map((i) => showText(i, facts)) } : { label: x.label, text: showText(x.text ?? "", facts) }));
}

/** Tickers named in an answer's ticker fields that are neither held nor watched. Pure. */
function strangers(raw: string, book: Book, watch: readonly string[]): string[] {
  const known = new Set([...book.rows.flatMap((r) => [r.label, r.ticker ?? "", r.symbol]), ...watch].filter(Boolean));
  const named = [...raw.matchAll(/^- ([A-Z][A-Z0-9.-]{0,11}),/gm)].map((m) => m[1]!);
  return [...new Set(named.filter((t) => !known.has(t)))];
}

/**
 * Code's compliance checks on one step's text, shown beside it: unknown
 * facts, figures without a fact, copy rules (the fund's textIssues), names
 * outside the member's holdings and watch list. Pure.
 */
export function codeChecks(key: string, raw: string, facts: readonly Fact[], book: Book, watch: readonly string[]): ComplianceNote[] {
  const kind = kindOf(key);
  // Position symbols and names are names, not figures (an option's carry its date and strike).
  const symbols = [...new Set(book.rows.flatMap((r) => [r.symbol, r.name]))].filter((sym) => /\d/.test(sym)).sort((a, b) => b.length - a.length);
  const text = symbols.reduce((t, sym) => t.split(sym).join("the position"), raw);
  const out: ComplianceNote[] = textIssues(text, facts, [], key).map((i) => ({ severity: i.severity, text: i.detail.charAt(0).toUpperCase() + i.detail.slice(1) + "." }));
  const odd = strangers(raw, book, watch);
  if (odd.length) out.push({ severity: "flag", text: `Names ${odd.join(", ")}, which are not in the holdings or watch list.` });
  if (kind === "trading") out.push({ severity: "ok", text: "No orders at setup: none were approved and none were sent." });
  if (!out.some((n) => n.severity !== "ok")) out.unshift({ severity: "ok", text: "Every figure cites a fact and the copy rules hold." });
  return out;
}

/* ------------------------------------------------------------------ mock answers (tests and the free sample run) */

/** A canned answer for a step, citing the run's first facts. Pure. */
export function mockAnswer(kind: StepKind, x: StepInput): J {
  const first = x.book.rows[0];
  const t = first?.label ?? "your largest holding";
  const reasoning = "Sample run: no model was called. This text stands in for the agent's own account of its reasoning.";
  switch (kind) {
    case "data":
      return { summary: `The pack holds {F1} of value across the included accounts.`, gaps: ["Sample run: gaps are listed here."], focus: first ? [{ holding: t, why: "The largest weight in the portfolio." }] : [], reasoning };
    case "research":
      return { holdings: first ? [{ ticker: t, stance: "watch", note: "Sample note on what the analyst will watch." }] : [], ideas: [], message_to_pm: "Nothing for you yet in this sample.", reasoning };
    case "quant":
      return { reviews: [], portfolio_shape: "Sample: the shape of the portfolio is described here.", tests_to_run: ["Sample test to run."], reasoning };
    case "macro":
      return { stance: "neutral", summary: "Sample market summary.", tilts: [], risks: ["Sample risk."], reasoning };
    case "committee":
      return { minutes: "Sample minutes.", ground_rules: ["Sample ground rule."], questions_for_pm: [], reasoning };
    case "pm":
      return { first_view: "Sample first view. No trades at setup.", focus: first ? [{ ticker: t, action: "watch", why: "Largest weight." }] : [], message_to_risk: "Nothing to approve.", reasoning };
    case "risk":
      return { decision: "approve", summary: "Sample: the first view stands.", flags: x.book.checks.slice(0, 2), reasoning };
    case "trading":
      return { summary: "Nothing to execute at setup.", will_watch: ["Sample: liquidity of the member's names."], reasoning };
    case "operations":
      return { record: "Sample opening record.", issues: [], reasoning };
    case "ir":
      return { title: "Welcome to your office", welcome: "Sample welcome. Your office has read your portfolio and will watch it from here.", reasoning };
    case "compliance":
      return { findings: [{ severity: "info", text: "Sample run: no model output to review." }], summary: "Sample summary.", reasoning };
  }
}

/** Sentences the sample run streams as thinking. Pure. */
export function mockThinking(kind: StepKind): string[] {
  return [`Reading what the ${DEPARTMENT_NAME[kind].toLowerCase()} desk needs from the member's portfolio. `, "Checking which facts apply. ", "Writing the answer in the schema."];
}
