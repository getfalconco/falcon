/**
 * Falcon Fund: the departments and the agents who staff them.
 *
 * Pure data, shared by the engine (src/fund) and the website
 * (apps/web/app/hedgefund). Adding staff is a config change: append an agent
 * with the department it belongs to. Departments with one output per slot
 * (Data, Macro, PM, Risk, Trading, Operations, IR, Committee, Compliance) are
 * run by their first agent; every Research agent runs the analyst slot over
 * its own `coverage` (sector names, see sectors.ts; none means all sectors),
 * and every Quant agent tests the ideas of the analysts it is paired with
 * (all of them while there is one quant).
 */

import { ACTIVE_SECTORS } from "./config.ts";

export type DepartmentId =
  | "data"
  | "research"
  | "quant"
  | "macro"
  | "pm"
  | "committee"
  | "risk"
  | "trading"
  | "operations"
  | "ir"
  | "compliance";

export type Department = {
  id: DepartmentId;
  name: string;
  /** One line: what the department is for. */
  purpose: string;
  /** What it reads. */
  inputs: string[];
  /** What it writes. */
  outputs: string[];
};

export const DEPARTMENTS: readonly Department[] = [
  {
    id: "data",
    name: "Data",
    purpose: "Collects prices, news, filings and calendars, flags missing or wrong data, and prepares the day's data pack every morning.",
    inputs: ["Falcon prices (daily bars, live quotes)", "Classified news and SEC filings", "Earnings and macro calendars"],
    outputs: ["Data pack", "Data quality flags"],
  },
  {
    id: "research",
    name: "Research",
    purpose: "Eleven sector analysts, one per GICS sector, follow the companies in their sector, read news and earnings, and write investment ideas. An analyst works only on days its sector has news, earnings or a held position.",
    inputs: ["Data pack", "High and mid impact stories", "Held positions"],
    outputs: ["Idea notes: ticker, direction, rationale, sources, what would kill the idea"],
  },
  {
    id: "quant",
    name: "Quant Research",
    purpose: "Tests whether an idea worked in similar past situations. The test is run by code on stored data; the quant reads the result.",
    inputs: ["Idea notes", "Price history", "Past classified stories and their measured outcomes", "Past earnings reactions"],
    outputs: ["Test report: similar past events, hit rate, confidence interval"],
  },
  {
    id: "macro",
    name: "Macro / Strategy",
    purpose: "Forms the general market view and which sectors have a tailwind or a headwind.",
    inputs: ["Rates, inflation and employment (FRED)", "Index and sector ETF returns", "Volatility, dollar, oil and gold quotes", "Macro calendar"],
    outputs: ["Macro view: stance and sector tilts"],
  },
  {
    id: "pm",
    name: "Portfolio Management",
    purpose: "Compares the ideas and decides how much capital goes into which, within the committee's limits.",
    inputs: ["Idea notes", "Test reports", "Macro view", "Committee limits", "Current portfolio"],
    outputs: ["Trade proposals: action, target weight, rationale, the notes it relies on"],
  },
  {
    id: "committee",
    name: "Investment Committee",
    purpose: "Meets once a week, sets the limits the PM must follow, approves big decisions and questions bad positions.",
    inputs: ["Weekly performance", "Open positions", "Decision lineage"],
    outputs: ["Meeting minutes", "Limits"],
  },
  {
    id: "risk",
    name: "Risk",
    purpose: "Checks position size, sector concentration, worst case and the daily loss limit, then approves or rejects each proposal.",
    inputs: ["Trade proposals", "Current portfolio", "Committee limits", "Price history"],
    outputs: ["Approve or reject, with reasons"],
  },
  {
    id: "trading",
    name: "Trading / Execution",
    purpose: "Sends approved trades to the paper trading system and decides when and with which order type.",
    inputs: ["Approved trades", "Live quotes"],
    outputs: ["Execution record: price, time, cost"],
  },
  {
    id: "operations",
    name: "Operations",
    purpose: "Books the trades, values the portfolio at the close, computes the fund's daily value and checks the records agree.",
    inputs: ["Execution records", "Closing prices"],
    outputs: ["Daily fund report: value, return, difference against the S&P 500"],
  },
  {
    id: "ir",
    name: "Investor Relations",
    purpose: "Writes the weekly and monthly letters that explain in plain language what the fund did.",
    inputs: ["Daily and weekly reports"],
    outputs: ["Investor letter"],
  },
  {
    id: "compliance",
    name: "Compliance",
    purpose: "Watches every step: no look-ahead data, no limit exceeded, no unsourced number. Can halt a trade.",
    inputs: ["Every output and document"],
    outputs: ["Compliance record", "Trade halts"],
  },
];

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type AgentSpec = {
  id: string;
  name: string;
  department: DepartmentId;
  title: string;
  /** Model id (see llm.ts MODEL_PRICES). */
  model: string;
  effort: Effort;
  /** Output token ceiling per call. */
  maxTokens: number;
  /** Sectors covered (Research only); none means all. */
  coverage?: string[];
  /** What a sector analyst follows and watches (put in its prompt). */
  focus?: string;
  /** Short profile shown on the page. */
  bio: string;
};

export const MODEL_OPUS = "claude-opus-5-5";
export const MODEL_SONNET = "claude-sonnet-5-5";
export const MODEL_HAIKU = "claude-haiku-5-5";

/**
 * One agent per department, except Research: one Sector Analyst per GICS
 * sector (since 2026-12-17; Theo Marsh covered all sectors on day 1 and took
 * Industrials). Names are invented. Models by need:
 * Opus where ideas are born and capital is committed (Research, PM,
 * Committee), Sonnet for reading and judgment over computed reports (Quant,
 * Macro, Risk, IR, Compliance: its look-ahead, source and limit checks run in
 * code, the agent reads the code's report and decides), Haiku for summaries of
 * computed records (Data, Trading, Operations). Since 2026-12-17.
 */
export const AGENTS: readonly AgentSpec[] = [
  {
    id: "nora-vale",
    name: "Nora Vale",
    department: "data",
    title: "Head of Data",
    model: MODEL_HAIKU,
    effort: "low",
    maxTokens: 6000,
    bio: "Builds the morning data pack from Falcon's prices, classified news, filings and calendars, and says plainly what is missing or late.",
  },
  {
    id: "maya-lindqvist",
    name: "Maya Lindqvist",
    department: "research",
    title: "Sector Analyst, Communication Services",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Communication Services"],
    focus: "telecom carriers, media, entertainment and the large internet platforms; watches subscriber numbers, advertising demand, content costs and spectrum or licensing news",
    bio: "Covers Communication Services: telecom carriers, media, entertainment and the large internet platforms. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "diego-alvarez",
    name: "Diego Alvarez",
    department: "research",
    title: "Sector Analyst, Consumer Discretionary",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Consumer Discretionary"],
    focus: "retailers, carmakers, homebuilders, restaurants, travel and leisure; watches same-store sales, orders and deliveries, housing data and how stretched the consumer is",
    bio: "Covers Consumer Discretionary: retailers, carmakers, homebuilders, restaurants, travel and leisure. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "hannah-weiss",
    name: "Hannah Weiss",
    department: "research",
    title: "Sector Analyst, Consumer Staples",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Consumer Staples"],
    focus: "food, beverage, household products, tobacco and grocery; watches pricing against volume, input costs and private-label share",
    bio: "Covers Consumer Staples: food, beverage, household products, tobacco and grocery. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "kofi-mensah",
    name: "Kofi Mensah",
    department: "research",
    title: "Sector Analyst, Energy",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Energy"],
    focus: "oil and gas producers, refiners, pipelines and oilfield services; watches oil and gas prices, production guidance, capital spending and refining margins",
    bio: "Covers Energy: oil and gas producers, refiners, pipelines and oilfield services. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "priya-raman",
    name: "Priya Raman",
    department: "research",
    title: "Sector Analyst, Financials",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Financials"],
    focus: "banks, insurers, asset managers, exchanges and payment companies; watches net interest margin, credit quality, capital return and deal activity",
    bio: "Covers Financials: banks, insurers, asset managers, exchanges and payment companies. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "lena-novak",
    name: "Lena Novak",
    department: "research",
    title: "Sector Analyst, Health Care",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Health Care"],
    focus: "drug makers, biotech, medical devices, insurers and providers; watches trial readouts, FDA decisions, reimbursement and patent cliffs",
    bio: "Covers Health Care: drug makers, biotech, medical devices, insurers and providers. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "theo-marsh",
    name: "Theo Marsh",
    department: "research",
    title: "Sector Analyst, Industrials",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Industrials"],
    focus: "aerospace and defense, machinery, transport, building products and business services; watches orders and backlog, contract awards, margins and freight volumes",
    bio: "Covers Industrials: aerospace and defense, machinery, transport, building products and business services. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "arjun-mehta",
    name: "Arjun Mehta",
    department: "research",
    title: "Sector Analyst, Information Technology",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Information Technology"],
    focus: "semiconductors, hardware, software and IT services; watches demand signals from AI and data centers, chip supply, bookings and guidance",
    bio: "Covers Information Technology: semiconductors, hardware, software and IT services. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "sofia-brandt",
    name: "Sofia Brandt",
    department: "research",
    title: "Sector Analyst, Materials",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Materials"],
    focus: "chemicals, metals and mining, steel, packaging and construction materials; watches commodity prices, capacity, tariffs and end-market demand",
    bio: "Covers Materials: chemicals, metals and mining, steel, packaging and construction materials. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "daniel-cho",
    name: "Daniel Cho",
    department: "research",
    title: "Sector Analyst, Real Estate",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Real Estate"],
    focus: "REITs and real estate services; watches occupancy, rents, funding costs and transactions",
    bio: "Covers Real Estate: REITs and real estate services. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "grace-holloway",
    name: "Grace Holloway",
    department: "research",
    title: "Sector Analyst, Utilities",
    model: MODEL_OPUS,
    effort: "medium",
    maxTokens: 16000,
    coverage: ["Utilities"],
    focus: "electric, gas and water utilities and independent power producers; watches rate cases, power demand from data centers, fuel costs and regulation",
    bio: "Covers Utilities: electric, gas and water utilities and independent power producers. Runs only on days with news, earnings or a held position in the sector, and writes an idea only when a story is new information, naming what would prove it wrong.",
  },
  {
    id: "iris-kato",
    name: "Iris Kato",
    department: "quant",
    title: "Quant Researcher",
    model: MODEL_SONNET,
    effort: "medium",
    maxTokens: 12000,
    bio: "Reads the computed tests of each idea: how often similar past setups went the idea's way, and how wide the uncertainty is.",
  },
  {
    id: "elena-ruiz",
    name: "Elena Ruiz",
    department: "macro",
    title: "Macro Strategist",
    model: MODEL_SONNET,
    effort: "medium",
    maxTokens: 12000,
    bio: "Summarizes rates, inflation, jobs, volatility and the index tape into one stance and a short list of sector tilts.",
  },
  {
    id: "marcus-hale",
    name: "Marcus Hale",
    department: "pm",
    title: "Portfolio Manager",
    model: MODEL_OPUS,
    effort: "high",
    maxTokens: 24000,
    bio: "Decides what the fund owns and how much, inside the committee's limits. Every proposal names the notes and tests it rests on.",
  },
  {
    id: "ruth-okafor",
    name: "Ruth Okafor",
    department: "committee",
    title: "Chair, Investment Committee",
    model: MODEL_OPUS,
    effort: "high",
    maxTokens: 16000,
    bio: "Chairs the weekly meeting: sets the limits, reviews what worked and questions positions that are not earning their risk.",
  },
  {
    id: "victor-stein",
    name: "Victor Stein",
    department: "risk",
    title: "Chief Risk Officer",
    model: MODEL_SONNET,
    effort: "medium",
    maxTokens: 10000,
    bio: "Reviews every proposal against the limits and the computed worst case. Can reject, never loosen a limit.",
  },
  {
    id: "sam-reyes",
    name: "Sam Reyes",
    department: "trading",
    title: "Execution Trader",
    model: MODEL_HAIKU,
    effort: "low",
    maxTokens: 4000,
    bio: "Places the approved paper orders and records the price, time and cost of every fill.",
  },
  {
    id: "june-park",
    name: "June Park",
    department: "operations",
    title: "Head of Operations",
    model: MODEL_HAIKU,
    effort: "low",
    maxTokens: 6000,
    bio: "Values the book at the close, reconciles cash and positions, and writes the daily fund report.",
  },
  {
    id: "clara-bennett",
    name: "Clara Bennett",
    department: "ir",
    title: "Investor Relations",
    model: MODEL_SONNET,
    effort: "medium",
    maxTokens: 10000,
    bio: "Writes the weekly and monthly letters in plain language: what the fund did, why, and how it compares with the S&P 500.",
  },
  {
    id: "owen-shah",
    name: "Owen Shah",
    department: "compliance",
    title: "Chief Compliance Officer",
    model: MODEL_SONNET,
    effort: "medium",
    maxTokens: 12000,
    bio: "Checks every step for look-ahead data, broken limits and numbers without a source, and halts any trade that fails.",
  },
];

export function agentById(id: string): AgentSpec | undefined {
  return AGENTS.find((a) => a.id === id);
}

export function agentsOf(dep: DepartmentId): AgentSpec[] {
  return AGENTS.filter((a) => a.department === dep);
}

/** The agent who runs a single-output department (its first agent). Throws when the department has nobody. */
export function leadOf(dep: DepartmentId): AgentSpec {
  const a = AGENTS.find((x) => x.department === dep);
  if (!a) throw new Error(`department ${dep} has no agent`);
  return a;
}

/** The Research analyst who covers a sector (null for an unknown sector or one nobody covers). */
export function analystFor(sector: string | null): AgentSpec | null {
  if (!sector) return null;
  return AGENTS.find((a) => a.department === "research" && a.coverage?.includes(sector)) ?? null;
}

/**
 * When Research was split into sector analysts. Before it one generalist
 * (Theo Marsh, now the Industrials analyst) covered every sector: day 1's
 * ideas (ESLT, CTAS, MRNA on 2026-12-17) are his as a generalist and count
 * on their own row, not under Industrials. His last generalist run started at
 * 15:51 UTC; the split went live that evening.
 */
export const RESEARCH_SPLIT_AT = "2026-12-17T17:00:00.000Z";

/** The attribution row of the day-1 generalist. */
export const GENERALIST_ROW = { id: "generalist-day-1", label: "Generalist, day 1" } as const;

/** Whether a Research document was written by the day-1 generalist (before the split). Pure. */
export function byGeneralist(doc: { agentId: string; at: string }): boolean {
  return doc.at < RESEARCH_SPLIT_AT && AGENTS.find((a) => a.id === doc.agentId)?.department === "research";
}

/** Whether an agent works: everyone outside Research, and the analysts of the active sectors (config.ts ACTIVE_SECTORS). Pure. */
export function isActiveAgent(a: AgentSpec, active: readonly string[] = ACTIVE_SECTORS): boolean {
  if (a.department !== "research" || !a.coverage?.length) return true;
  return a.coverage.some((s) => active.includes(s));
}

export function departmentById(id: DepartmentId): Department {
  return DEPARTMENTS.find((d) => d.id === id)!;
}
