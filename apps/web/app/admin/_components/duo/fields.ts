/**
 * Labels, help and editors for every Falcon Duo setting, by its path in
 * DuoConfig (packages/engine/src/office/duo-config.ts). Bounds are the ones
 * normalizeDuoConfig enforces; they are shown in the help, and the save
 * checks them again.
 */

import { DUO_DOC_KINDS, DUO_EFFORTS, DUO_MODELS, pctWord } from "@/lib/admin/duo/shared";

export type FieldKind = "bool" | "int" | "number" | "pct" | "seconds" | "time" | "select" | "text" | "textarea" | "prompt" | "weekdays" | "kinds" | "tickers";

export type FieldMeta = {
  label: string;
  help: string;
  kind: FieldKind;
  unit?: string;
  step?: number;
  max?: number;
  options?: { id: string; label: string }[];
  width?: number;
  onText?: string;
  offText?: string;
};

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const MODEL_LABEL: Record<string, string> = {
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-haiku-5-5": "Claude Haiku 5.5",
};
export const EFFORT_LABEL: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
export const DOC_KIND_LABEL: Record<string, string> = {
  event_note: "Event note",
  test_report: "Test report",
  data_pack: "Data pack",
  macro_view: "Macro view",
};

const MODEL_OPTIONS = DUO_MODELS.map((m) => ({ id: m, label: `${MODEL_LABEL[m] ?? m} (${m})` }));
const EFFORT_OPTIONS = DUO_EFFORTS.map((e) => ({ id: e, label: EFFORT_LABEL[e] ?? e }));

const agentFields = (key: "build" | "decision" | "compliance", who: string): Record<string, FieldMeta> => ({
  [`agents.${key}.model`]: { label: "Model", help: `The model ${who} calls. Prices per model are in the engine's llm.ts.`, kind: "select", options: MODEL_OPTIONS, width: 320 },
  [`agents.${key}.effort`]: { label: "Effort", help: "How much the model thinks before it answers. Higher effort costs more output tokens and time.", kind: "select", options: EFFORT_OPTIONS, width: 180 },
  [`agents.${key}.maxTokens`]: { label: "Max output tokens", help: "Output token ceiling for one call, thinking included. 500 to 64,000.", kind: "int", unit: "tokens" },
  [`agents.${key}.system`]: { label: "System prompt", help: "The agent's instructions. {{placeholders}} are filled in by code at the call. At most 30,000 characters, may not be empty.", kind: "prompt", max: 30_000 },
  [`agents.${key}.extraInstructions`]: { label: "Extra instructions", help: "Appended to the end of the user material, after the data. Empty adds nothing. At most 10,000 characters.", kind: "prompt", max: 10_000 },
});

export const FIELDS: Record<string, FieldMeta> = {
  /* switches */
  "switches.master": {
    label: "Master switch",
    help: "Falcon Duo as a whole: queue, schedule, triggers and rounds. Follow OFFICE_TWIN uses the Netlify environment flag; On or Off overrides it.",
    kind: "select",
    options: [
      { id: "env", label: "Follow OFFICE_TWIN" },
      { id: "on", label: "On (override)" },
      { id: "off", label: "Off (override)" },
    ],
  },
  "switches.builds": { label: "Build rounds", help: "First rounds for books that are not built yet. Off: started books wait unbuilt.", kind: "bool" },
  "switches.eventRounds": { label: "Event rounds", help: "Decision rounds set off when new research clears on a name a book holds.", kind: "bool" },
  "switches.weeklyReview": { label: "Weekly review", help: "The scheduled weekly decision round for every built book.", kind: "bool" },
  "switches.newBuys": { label: "New buys in decision rounds", help: "Lets decision rounds buy names from the candidates. Off: only names already held may be trimmed, exited or added to.", kind: "bool" },
  "switches.styleBlend": { label: "Style blend in the build", help: "Scales the build back toward the member's copy where it would move the risk outside the band or shift sectors too far.", kind: "bool" },
  "switches.riskBandInRounds": { label: "Risk band in decision rounds", help: "Drops decision-round orders that would take the portfolio's risk outside the band around the copy's.", kind: "bool" },
  "switches.keepThesisNames": { label: "Keep names with a member thesis", help: "Never sells in full a name the member gave a reason for, unless the member's own sell rule fired.", kind: "bool" },
  "switches.compliance": {
    label: "Trade document compliance",
    help: "Model: code checks first, then the compliance agent reads the wording. Code: code checks only, no model call.",
    kind: "select",
    options: [
      { id: "model", label: "Model (code, then the compliance agent)" },
      { id: "code", label: "Code checks only" },
    ],
    width: 320,
  },
  "switches.feedPosts": { label: "Feed posts", help: "One feed post per trade in decision rounds, and one post for the whole build.", kind: "bool" },

  /* agents */
  ...agentFields("build", "the build round"),
  ...agentFields("decision", "decision rounds"),
  ...agentFields("compliance", "the compliance review"),

  /* prompts */
  "prompts.reasonRule": { label: "Reason rule", help: "Inserted as {{reason_rule}}: how every trade reason must be written. At most 4,000 characters, may not be empty.", kind: "prompt", max: 4000 },
  "prompts.styleRule": { label: "Style rule", help: "Inserted as {{style_rule}}: the member's style line. May use {{asset_kinds}} and {{risk_band_pct}}. At most 4,000 characters.", kind: "prompt", max: 4000 },

  /* schedule */
  "schedule.buildStart": { label: "Build window start", help: "New York time on NYSE session days. Build jobs are queued from this time.", kind: "time" },
  "schedule.endBeforeCloseMin": { label: "End before the close", help: "Build and review windows close this many minutes before the market close (early closes included). 0 to 390.", kind: "int", unit: "minutes" },
  "schedule.reviewWeekdays": { label: "Weekly review days", help: "New York weekdays the weekly review runs on. None: no scheduled review.", kind: "weekdays" },
  "schedule.reviewStart": { label: "Review window start", help: "New York time the weekly review jobs are queued from.", kind: "time" },
  "schedule.reviewNextDayOnHoliday": { label: "Move review after a holiday", help: "When a review day is a market holiday, review on the next session day instead.", kind: "bool" },
  "schedule.eventTriggerKinds": { label: "Event trigger kinds", help: "Kinds of cleared shared documents whose arrival queues an event round for the books that hold their tickers.", kind: "kinds" },
  "schedule.researchKinds": { label: "Research kinds read", help: "Kinds of research a decision round reads on its names.", kind: "kinds" },

  /* inputs */
  "inputs.reviewLookbackDays": { label: "Review lookback", help: "Days of research the weekly review reads. 1 to 60.", kind: "int", unit: "days" },
  "inputs.reviewDocLimit": { label: "Review documents", help: "Research documents the weekly review reads at most. 1 to 50.", kind: "int", unit: "documents" },
  "inputs.buildResearchDays": { label: "Build research lookback", help: "Days of cleared shared research the build reads. 1 to 90.", kind: "int", unit: "days" },
  "inputs.buildDocLimit": { label: "Build documents", help: "Research documents the build reads at most. 1 to 50.", kind: "int", unit: "documents" },
  "inputs.buildMacroDays": { label: "Build macro lookback", help: "Days back the build looks for a macro view. 1 to 60.", kind: "int", unit: "days" },
  "inputs.riskBriefDays": { label: "Risk brief lookback", help: "Days back a round looks for the member's risk brief. 1 to 90.", kind: "int", unit: "days" },
  "inputs.decisionDocChars": { label: "Decision document length", help: "Characters of each research document a decision round shows the model. 200 to 10,000.", kind: "int", unit: "characters" },
  "inputs.buildDocChars": { label: "Build document length", help: "Characters of each research document the build shows. 200 to 10,000.", kind: "int", unit: "characters" },
  "inputs.buildMacroChars": { label: "Build macro view length", help: "Characters of the macro view the build shows. 200 to 10,000.", kind: "int", unit: "characters" },
  "inputs.factsPerDoc": { label: "Facts per document", help: "Facts of each document the model may cite as {F12}. 0 to 60.", kind: "int", unit: "facts" },
  "inputs.decisionMacro": { label: "Macro view", help: "Today's macro view in the decision round's material.", kind: "bool", onText: "Included", offText: "Left out" },
  "inputs.decisionRiskBrief": { label: "Member's risk brief", help: "The member's latest risk brief in the decision round's material.", kind: "bool", onText: "Included", offText: "Left out" },
  "inputs.decisionResearch": { label: "Research", help: "Research on the book's names in the decision round's material.", kind: "bool", onText: "Included", offText: "Left out" },
  "inputs.buildMacro": { label: "Macro view", help: "The latest macro view in the build's material.", kind: "bool", onText: "Included", offText: "Left out" },
  "inputs.buildResearch": { label: "Research", help: "Recent research in the build's material.", kind: "bool", onText: "Included", offText: "Left out" },

  /* limits */
  "limits.tradesPerDay": { label: "Trades a day", help: "Decision-round fills a book may make in one New York day. The database's fill guard reads this too. 0 to 20.", kind: "int", unit: "trades" },
  "limits.tradesPerWeek": { label: "Trades a week", help: "Decision-round fills in any 7 days. The database's fill guard reads this too. 0 to 100.", kind: "int", unit: "trades" },
  "limits.maxPositionPct": { label: "Position cap", help: "Largest share of the book one name may reach. 2% to 100%.", kind: "pct" },
  "limits.maxSectorPct": { label: "Sector cap", help: "Largest share of the book one sector may reach (funds count by their sector). 5% to 100%.", kind: "pct" },
  "limits.buildMinNames": { label: "Fewest names in the build", help: "The build must answer with at least this many names. 1 to 50, not more than the most.", kind: "int", unit: "names" },
  "limits.buildMaxNames": { label: "Most names in the build", help: "The build may answer with at most this many names. 1 to 60.", kind: "int", unit: "names" },
  "limits.buildMaxFills": { label: "Build fills a day", help: "Fills the build round may make on its day; the database's ceiling. 1 to 200.", kind: "int", unit: "fills" },
  "limits.minTradePct": { label: "Smallest trade, share of book", help: "Orders smaller than this share of the book are dropped. 0% to 10%.", kind: "pct", step: 0.1 },
  "limits.minTradeUsd": { label: "Smallest trade, dollars", help: "And never below this many dollars. 0 to 10,000.", kind: "number", unit: "USD" },

  /* sizing */
  "sizing.decision.small": { label: "Small", help: "Share of the book a decision-round size word small moves. 0.1% to 50%.", kind: "pct", step: 0.5 },
  "sizing.decision.medium": { label: "Medium", help: "Share of the book medium moves.", kind: "pct", step: 0.5 },
  "sizing.decision.large": { label: "Large", help: "Share of the book large moves.", kind: "pct", step: 0.5 },
  "sizing.buildUnits.small": { label: "Small", help: "Units a build weight word small gets, water-filled under the caps. 0.1 to 20.", kind: "number", unit: "units", step: 0.5 },
  "sizing.buildUnits.standard": { label: "Standard", help: "Units standard gets.", kind: "number", unit: "units", step: 0.5 },
  "sizing.buildUnits.core": { label: "Core", help: "Units core gets.", kind: "number", unit: "units", step: 0.5 },
  "sizing.cash.low": { label: "Low cash", help: "Share of the book kept in cash when the build says low. 0% to 90%.", kind: "pct" },
  "sizing.cash.medium": { label: "Medium cash", help: "Share in cash for medium.", kind: "pct" },
  "sizing.cash.high": { label: "High cash", help: "Share in cash for high.", kind: "pct" },

  /* style */
  "style.riskBand": { label: "Risk band", help: "The plan's volatility stays within this share of the copy's (20%: within a fifth either way). 1% to 500%.", kind: "pct" },
  "style.sectorShift": { label: "Sector shift", help: "At most this share of the book moves between sector groups in the build. 0% to 100%.", kind: "pct" },

  /* candidates */
  "candidates.buildStocks": { label: "Build stock candidates", help: "Largest US stocks by market value offered to the build, in the member's kinds of assets. Funds and held names come on top. 0 to 500.", kind: "int", unit: "stocks" },
  "candidates.roundStocks": { label: "Decision round stock candidates", help: "Stocks offered to a decision round. 0 to 300.", kind: "int", unit: "stocks" },
  "candidates.coreFunds": { label: "Core funds", help: "Funds always offered when they have data. Tickers only, at most 100.", kind: "tickers" },

  /* execution */
  "execution.maxQuoteAgeMin": { label: "Oldest quote to trade on", help: "Quotes older than this at the fill are not traded on; the order is skipped. 1 to 1,440 minutes.", kind: "int", unit: "minutes" },
  "execution.buildStepMs": { label: "Build step time", help: "Time a build's decision step needs. Runners with shorter steps leave builds waiting. 30 to 600 seconds.", kind: "seconds" },
  "execution.fillMinMs": { label: "Time left to start a fill", help: "A fill step starts another order only with this much time left; otherwise it continues in the next step. 5 to 120 seconds.", kind: "seconds" },

  /* copy */
  "copy.displayName": { label: "Product name", help: "The name members read everywhere, and {{duo}} in the prompts. At most 60 characters.", kind: "text", max: 60 },
  "copy.buildPostTitle": { label: "Build post title", help: "Title of the feed post after the build. {{duo}} allowed. At most 120 characters.", kind: "text", max: 120 },
  "copy.buildPostOutro": { label: "Build post closing line", help: "The last line of the build's feed post. At most 400 characters.", kind: "textarea", max: 400 },
};

/** A value as the page shows it ("25%", "10:00", "Wednesday"). */
export function fmtValue(meta: FieldMeta, v: unknown): string {
  if (v === undefined) return "none";
  switch (meta.kind) {
    case "bool":
      return v ? (meta.onText ?? "On") : (meta.offText ?? "Off");
    case "pct":
      return pctWord(Number(v));
    case "seconds":
      return `${Number(v) / 1000} seconds`;
    case "int":
    case "number":
      return `${Number(v).toLocaleString("en-US")}${meta.unit ? ` ${meta.unit}` : ""}`;
    case "select":
      return meta.options?.find((o) => o.id === v)?.label ?? String(v);
    case "weekdays":
      return Array.isArray(v) && v.length ? (v as number[]).map((d) => WEEKDAYS[d]).join(", ") : "none";
    case "kinds":
      return Array.isArray(v) && v.length ? (v as string[]).map((k) => DOC_KIND_LABEL[k] ?? k).join(", ") : "none";
    case "tickers":
      return Array.isArray(v) ? `${v.length} funds` : String(v);
    case "prompt":
    case "textarea":
    case "text": {
      const s = String(v);
      return s.length > 80 ? `${s.slice(0, 80)}... (${s.length} characters)` : s || "(empty)";
    }
    default:
      return String(v);
  }
}

/** Every path a section edits, for the change counts in the sub-nav. */
export const SECTION_PREFIX: Record<string, string[]> = {
  switches: ["switches."],
  agents: ["agents."],
  prompts: ["prompts."],
  schedule: ["schedule."],
  inputs: ["inputs."],
  limits: ["limits."],
  sizing: ["sizing."],
  style: ["style."],
  candidates: ["candidates."],
  execution: ["execution."],
  copy: ["copy."],
};

export { DUO_DOC_KINDS };
