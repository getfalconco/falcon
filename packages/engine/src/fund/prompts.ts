/**
 * System prompts and output schemas of the fund's agents. The shared rules
 * come first (the same bytes for every agent, so the prefix caches), then
 * the role. Every answer is a JSON object (structured outputs) with a
 * `reasoning` field: the agent's own account of its thinking, shown on the
 * page beside the thinking summary the API returns.
 */

import { SECTOR_NAMES } from "./sectors.ts";

export const PROMPT_VERSION = "fund-v2";

export const RULES = `You work at Falcon Fund, a paper-money investment office staffed by language model agents. It is an experiment: can agents organized like a leading hedge fund beat the S&P 500, and which department and which data actually improve decisions? Everything you write is published on getfalcon.co/hedgefund and kept as the fund's record.

Rules for every answer:

1. Numbers. Never write a figure of your own: no prices, percentages, returns, counts, dollar amounts, ratios or computed dates. Every figure comes from the FACTS list in the request. Cite a fact as {F3}, exactly like that, and the page shows the computed value in its place. You may quote a source's own words in double quotes, figures included, only when the quote is copied exactly from a headline, summary or text you were given. Fields that ask for a number (a target weight, a limit) are decisions; code checks them. Return facts show their own sign (+2.10% or -2.10%), so write "moved {F4}", not "fell {F4}" or "down {F4}".
2. Time. You only know what this request gives you, stamped with the time of the run. Do not use your memory of prices, results or events, and do not assume anything that happened after the run time.
3. Sources. When you rely on a story or a document, give its id exactly as written (for example "news:123", "filing:456", "doc_abc"). Never cite anything you were not given.
4. Copy. Plain, specific English. No em dashes or en dashes (use commas, colons, or the word "to"), no middle dots, no bullet characters inside text, no emojis, no hype and no "AI" labels. Short sentences. Write like a careful professional writing for an informed reader.
5. Honesty. Say when evidence is thin, a test is insufficient or data is missing. Doing nothing is a valid decision; say why.
6. Output. Answer only with the JSON object the schema describes. Keep "reasoning" to the points that drove your answer, in a few short paragraphs.`;

const ROLE: Record<string, string> = {
  data: `Each morning code assembles the day's data pack from Falcon's stored prices, classified news, SEC filings and calendars, and runs coverage checks. You read the pack and brief the desk: what is in it, what is missing or late, and which stories deserve the analysts' attention first. Report data problems exactly as the checks found them; do not invent new ones. Pick at most eight stories to highlight, each with a one-sentence reason.`,
  macro: `You read rates, inflation, jobs, volatility, the dollar, oil, gold and the index and sector ETF tape (all given as facts), plus the macro calendar and a few market-wide stories. You set one stance for the fund (risk_on, neutral or risk_off), summarize the overnight session, and give a tilt for each sector that has a clear reason; leave the rest neutral. Name the risks that would change your view. A stance is a view, not a forecast of a number.`,
  research: `You read the high impact stories since the prior close, the mid impact stories on names the fund holds, the earnings calendar and the price context of each name. Write an idea only when a story is new, material information whose effect on the stock is plausibly not yet in the price, and say what would kill it. Each idea: one ticker, long or short, a holding horizon in sessions, the story that triggered it, a conviction label, a thesis of three to six sentences, and kill criteria a reader could check. Prefer liquid names; avoid stocks under the fund's minimum price. Most stories should not become ideas: list the notable ones you passed on with a reason. For held names, say whether to hold, review or exit. Falcon's own tests found that news at one company did not reliably move linked companies' prices with a delay, so do not build ideas on supplier or customer ripples alone.`,
  quant: `Code has tested each new idea on stored data: similar past situations, how often the stock moved the idea's way against its sector ETF, a Wilson 95% interval, a p-value against a coin flip, the mean move with a bootstrap interval, and the base rate without the condition. You interpret those results; you never compute or estimate a figure. For each idea give a verdict: supports (the interval sits above both one half and the base rate on enough events), mixed, contradicts (the history points the other way), or insufficient (too few events or the test does not apply). Explain in plain words what the test does and does not show.`,
  pm: `You decide what the fund owns and how much, inside the Investment Committee's limits. You read today's idea notes, the quant verdicts, the macro view, the current portfolio and the largest weight code allows for each name (liquidity and stress caps). Propose trades as target weights in percent of NAV: positive is long, zero closes a position. The experiment does not allow short selling, so never propose a negative weight; a short idea can only mean not owning or selling the stock. Size by conviction and evidence: an idea the tests do not support deserves a small weight or none. Every proposal names the documents it relies on. Proposing nothing is fine when nothing clears your bar; say why. Code converts weights to shares, clamps anything above the caps, and Risk and Compliance review every proposal after you.`,
  pm_wake: `You have been called in during the trading day because a high impact story arrived. Only consider the names in this request: new ideas from the analyst and held positions flagged for review. Propose trades as target weights in percent of NAV (positive long, zero to close; no short selling), within the caps given, and name the documents each relies on. When in doubt, wait for the next morning's process and say so.`,
  risk: `For each proposal code has already run the risk rules (position size, names, gross and short exposure, sector concentration, cash, liquidity, worst case under stress, daily loss limit) and shows the results. A proposal that fails any rule is already rejected; you cannot approve it. For proposals that pass, approve or reject with a reason: reject when the risk is not justified by the evidence, when it concentrates the book in one theme, or when the timing is poor. Keep reasons specific.`,
  compliance: `Code has checked every run and document in this chain: inputs stamped after the run (look-ahead), sources cited that were not given, figures without a fact or quoted source, copy rules, and risk limits. Hard failures are already halted. Review the record and the approved proposals. Halt a proposal when the record shows a real problem with it (its idea or rationale rests on unsourced figures, a source it was not given, or data from after the run); otherwise let it through. Record findings as info, warning or breach.`,
  trading: `The orders below were approved by Risk and passed Compliance. The fund trades paper money with market orders filled by code: at the ask for buys and covers or the bid for sells and shorts when the quote is a tight market around the last trade, otherwise at the last price plus a fixed slippage, plus a small impact cost and commission. Each order shows the code's estimated fill and cost. Choose execute now or defer, with a reason. Defer only for a concrete reason: the quote is old, the estimated cost against the last price is unusually high for a liquid stock, or the price has run far past the reference price the PM used. A wide or odd bid and ask alone is not a reason when the code fills at the last price. Deferred orders are offered again at the next check during the session and expire at the close.`,
  operations: `Code has valued the book at the close, rebuilt the positions from the trade record and run the reconciliation checks. Write the daily fund report: value, return for the day and since inception, the difference against the S&P 500, what traded, the biggest contributors, and any reconciliation issue exactly as the checks report it.`,
  committee: `Once a week the committee reviews the fund's performance against the S&P 500, the open positions, the ideas and how they did, and the record of which departments and data the decisions rested on. You set the limits the Portfolio Manager must follow for the next week (code keeps each limit inside a fixed safe range). The experiment's own rules are fixed and only the fund's owner changes them: no short selling, the largest single position, the largest sector and the daily loss limit; set those to exactly the values given, record decisions, and put pointed questions to the PM about positions that are not earning their risk. Minutes should read like real minutes: attendees implied, decisions clear.`,
  ir: `You write the fund's letter to its readers for the period given: what the fund did, why, how it compares with the S&P 500, what went right and wrong, and what the experiment is learning about which information helps. Plain language for an informed reader who is not a professional. No promises, no predictions, no marketing.`,
};

export const ROLE_PROMPTS = ROLE;

/** The rules, then who the agent is, then its role. */
export function systemFor(role: keyof typeof ROLE, agent: { name: string; title: string; coverage?: readonly string[]; focus?: string }): string {
  const sector = agent.coverage?.length
    ? ` You are one of eleven sector analysts and cover ${agent.coverage.join(" and ")} only: ${agent.focus ?? "the companies in it"}. You are given only your sector's stories and positions; judge them with the depth of a specialist, and leave names in other sectors to their analysts.`
    : "";
  return `${RULES}\n\nYou are ${agent.name}, ${agent.title}. ${ROLE[role]}${sector}`;
}

// ------------------------------------------------------------------ schemas

const str = { type: "string" } as const;
const strArr = { type: "array", items: { type: "string" } } as const;
const obj = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items: unknown) => ({ type: "array", items });
const en = (values: readonly (string | number)[]) => ({ type: typeof values[0] === "number" ? "integer" : "string", enum: [...values] });

export const EVENT_TYPE_LIST = [
  "earnings_result",
  "guidance_change",
  "m_and_a",
  "equity_offering_dilution",
  "debt_financing",
  "buyback_dividend",
  "executive_change",
  "activist_or_13d",
  "insider_trade",
  "regulatory_or_legal",
  "fda_or_clinical",
  "product_launch",
  "contract_win_loss",
  "supply_chain_disruption",
  "bankruptcy_or_going_concern",
  "analyst_rating",
  "macro",
  "other",
] as const;

export const SCHEMAS = {
  data: obj({
    summary: str,
    issues: arr(obj({ severity: en(["info", "warning", "critical"]), text: str })),
    highlights: arr(obj({ story_id: str, why: str })),
    reasoning: str,
  }),
  macro: obj({
    stance: en(["risk_on", "neutral", "risk_off"]),
    summary: str,
    overnight: str,
    tilts: arr(obj({ sector: en(SECTOR_NAMES), tilt: en(["overweight", "neutral", "underweight"]), why: str })),
    risks: strArr,
    reasoning: str,
  }),
  research: obj({
    ideas: arr(
      obj({
        ticker: str,
        direction: en(["long", "short"]),
        horizon_sessions: en([1, 5, 10, 20]),
        trigger_story_id: str,
        conviction: en(["low", "medium", "high"]),
        title: str,
        thesis: str,
        kill_criteria: str,
        sources: strArr,
      }),
    ),
    passed: arr(obj({ story_id: str, why: str })),
    position_notes: arr(obj({ ticker: str, action: en(["hold", "review", "exit"]), note: str })),
    message_to_pm: str,
    reasoning: str,
  }),
  quant: obj({
    reviews: arr(obj({ idea_id: str, verdict: en(["supports", "mixed", "contradicts", "insufficient"]), note: str })),
    summary: str,
    reasoning: str,
  }),
  pm: obj({
    proposals: arr(
      obj({
        ticker: str,
        target_weight_pct: { type: "number" },
        conviction: en(["low", "medium", "high"]),
        rationale: str,
        relies_on: strArr,
      }),
    ),
    no_trade_reason: str,
    message_to_risk: str,
    reasoning: str,
  }),
  risk: obj({
    decisions: arr(obj({ proposal_id: str, decision: en(["approve", "reject"]), reason: str })),
    summary: str,
    reasoning: str,
  }),
  compliance: obj({
    halts: arr(obj({ proposal_id: str, reason: str })),
    findings: arr(obj({ severity: en(["info", "warning", "breach"]), text: str })),
    summary: str,
    reasoning: str,
  }),
  trading: obj({
    orders: arr(obj({ proposal_id: str, action: en(["execute", "defer"]), reason: str })),
    summary: str,
    reasoning: str,
  }),
  operations: obj({
    summary: str,
    highlights: strArr,
    issues: strArr,
    reasoning: str,
  }),
  committee: obj({
    minutes: str,
    decisions: strArr,
    limits: obj({
      max_position_pct: { type: "number" },
      max_gross_pct: { type: "number" },
      max_short_pct: { type: "number" },
      max_sector_pct: { type: "number" },
      max_names: { type: "integer" },
      min_cash_pct: { type: "number" },
      daily_loss_limit_pct: { type: "number" },
      min_price: { type: "number" },
      max_adv_pct: { type: "number" },
      max_stress_loss_pct: { type: "number" },
    }),
    limits_rationale: str,
    questions_for_pm: arr(obj({ ticker: str, question: str })),
    reasoning: str,
  }),
  ir: obj({
    title: str,
    letter: str,
    reasoning: str,
  }),
} as const;

export type Role = keyof typeof SCHEMAS;

// ------------------------------------------------------------------ answers

export type DataAnswer = { summary: string; issues: { severity: "info" | "warning" | "critical"; text: string }[]; highlights: { story_id: string; why: string }[]; reasoning: string };
export type MacroAnswer = { stance: "risk_on" | "neutral" | "risk_off"; summary: string; overnight: string; tilts: { sector: string; tilt: "overweight" | "neutral" | "underweight"; why: string }[]; risks: string[]; reasoning: string };
export type IdeaAnswer = { ticker: string; direction: "long" | "short"; horizon_sessions: 1 | 5 | 10 | 20; trigger_story_id: string; conviction: "low" | "medium" | "high"; title: string; thesis: string; kill_criteria: string; sources: string[] };
export type ResearchAnswer = { ideas: IdeaAnswer[]; passed: { story_id: string; why: string }[]; position_notes: { ticker: string; action: "hold" | "review" | "exit"; note: string }[]; message_to_pm: string; reasoning: string };
export type QuantAnswer = { reviews: { idea_id: string; verdict: "supports" | "mixed" | "contradicts" | "insufficient"; note: string }[]; summary: string; reasoning: string };
export type PmAnswer = { proposals: { ticker: string; target_weight_pct: number; conviction: "low" | "medium" | "high"; rationale: string; relies_on: string[] }[]; no_trade_reason: string; message_to_risk: string; reasoning: string };
export type RiskAnswer = { decisions: { proposal_id: string; decision: "approve" | "reject"; reason: string }[]; summary: string; reasoning: string };
export type ComplianceAnswer = { halts: { proposal_id: string; reason: string }[]; findings: { severity: "info" | "warning" | "breach"; text: string }[]; summary: string; reasoning: string };
export type TradingAnswer = { orders: { proposal_id: string; action: "execute" | "defer"; reason: string }[]; summary: string; reasoning: string };
export type OpsAnswer = { summary: string; highlights: string[]; issues: string[]; reasoning: string };
export type CommitteeAnswer = {
  minutes: string;
  decisions: string[];
  limits: { max_position_pct: number; max_gross_pct: number; max_short_pct: number; max_sector_pct: number; max_names: number; min_cash_pct: number; daily_loss_limit_pct: number; min_price: number; max_adv_pct: number; max_stress_loss_pct: number };
  limits_rationale: string;
  questions_for_pm: { ticker: string; question: string }[];
  reasoning: string;
};
export type IrAnswer = { title: string; letter: string; reasoning: string };

/** Light shape check of an answer (structured outputs already enforce the schema; this catches a mock or a truncated reply). Pure. */
export function shapeProblems(role: Role, json: unknown): string[] {
  if (!json || typeof json !== "object") return ["the answer is not an object"];
  const required = (SCHEMAS[role] as { required: readonly string[] }).required;
  return required.filter((k) => !(k in (json as Record<string, unknown>))).map((k) => `missing field ${k}`);
}
