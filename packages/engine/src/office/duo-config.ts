/**
 * Falcon Duo's editable settings (the Twin's working mechanism), stored in
 * public.office_config under key "duo" and edited from the admin's Falcon
 * Duo page (apps/web/app/admin/(panel)/duo). Every field has a default equal
 * to what the code did before this file existed, so an empty table changes
 * nothing. Stored values are merged over the defaults and checked by
 * normalizeDuoConfig (unknown keys dropped, numbers clamped, enums checked);
 * a bad stored value falls back to its default, never breaks a round.
 *
 * Prompts are templates: {{name}} is replaced at the call (renderDuoTemplate);
 * DUO_PLACEHOLDERS lists what each prompt may use. An unknown placeholder is
 * left as written and reported by normalizeDuoConfig as a warning.
 *
 * Pure apart from loadDuoConfig / saveDuoConfig (the database).
 */

import type { Db } from "./db.ts";

/* ------------------------------------------------------------------ types */

export const DUO_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type DuoEffort = (typeof DUO_EFFORTS)[number];

/** Models the admin can pick (llm.ts MODEL_PRICES has their prices). */
export const DUO_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;

export type DuoAgentConfig = {
  model: string;
  effort: DuoEffort;
  /** Output token ceiling per call. */
  maxTokens: number;
  /** System prompt template. */
  system: string;
  /** Text appended to the end of the user material (empty: nothing). */
  extraInstructions: string;
};

/** "env": follow the OFFICE_TWIN environment flag; "on" / "off": override it. */
export type DuoMasterMode = "env" | "on" | "off";

export type DuoConfig = {
  switches: {
    /** Falcon Duo as a whole (queue, schedule, triggers, rounds). */
    master: DuoMasterMode;
    /** First (build) rounds for books not built yet. */
    builds: boolean;
    /** Decision rounds set off by new research on a held name. */
    eventRounds: boolean;
    /** The weekly review rounds. */
    weeklyReview: boolean;
    /** New buys of candidates in decision rounds (off: only held names may change). */
    newBuys: boolean;
    /** Scale the build back toward the member's style (risk band, sector shift). */
    styleBlend: boolean;
    /** Drop decision-round orders that take the risk outside the band. */
    riskBandInRounds: boolean;
    /** Never sell in full a name the member gave a reason for (active thesis, rule not fired). */
    keepThesisNames: boolean;
    /** Trade documents' compliance: "model" (code, then the compliance agent) or "code" (code checks only). */
    compliance: "model" | "code";
    /** One feed post per trade (decision rounds) and one for the build. */
    feedPosts: boolean;
  };
  agents: {
    /** The first round: improves the whole copy at once. */
    build: DuoAgentConfig;
    /** Decision rounds (event and weekly review). */
    decision: DuoAgentConfig;
    /** Reviews each trade document before the member sees it (when switches.compliance is "model"). */
    compliance: DuoAgentConfig;
  };
  prompts: {
    /** {{reason_rule}}: how every reason must be written. */
    reasonRule: string;
    /** {{style_rule}}: the member's style line ({{asset_kinds}} inside). */
    styleRule: string;
  };
  schedule: {
    /** Build window start, New York "HH:MM", on NYSE session days. */
    buildStart: string;
    /** Build and review windows end this many minutes before the close. */
    endBeforeCloseMin: number;
    /** Weekly review weekdays (0 Sunday ... 6 Saturday, New York). */
    reviewWeekdays: number[];
    /** Weekly review window start, New York "HH:MM". */
    reviewStart: string;
    /** When a review weekday is a market holiday, review on the next session day. */
    reviewNextDayOnHoliday: boolean;
    /** Kinds of cleared shared documents whose arrival queues an event round. */
    eventTriggerKinds: string[];
    /** Kinds of research a decision round reads on its names. */
    researchKinds: string[];
  };
  inputs: {
    /** Days of research the weekly review reads. */
    reviewLookbackDays: number;
    /** Research documents the weekly review reads at most. */
    reviewDocLimit: number;
    /** Days of research the build reads. */
    buildResearchDays: number;
    /** Research documents the build reads at most. */
    buildDocLimit: number;
    /** Days back the build looks for a macro view. */
    buildMacroDays: number;
    /** Days back a round looks for the member's risk brief. */
    riskBriefDays: number;
    /** Characters of each document a decision round shows. */
    decisionDocChars: number;
    /** Characters of each document the build shows (macro view: buildMacroChars). */
    buildDocChars: number;
    buildMacroChars: number;
    /** Facts of each document the model may cite. */
    factsPerDoc: number;
    /** Sections in the decision round's material. */
    decisionMacro: boolean;
    decisionRiskBrief: boolean;
    decisionResearch: boolean;
    /** Sections in the build's material. */
    buildMacro: boolean;
    buildResearch: boolean;
  };
  limits: {
    tradesPerDay: number;
    tradesPerWeek: number;
    /** Fractions of the book. */
    maxPositionPct: number;
    maxSectorPct: number;
    buildMinNames: number;
    buildMaxNames: number;
    /** Build fills a day at most (the database's ceiling). */
    buildMaxFills: number;
    /** Smallest trade: this share of the book, at least minTradeUsd. */
    minTradePct: number;
    minTradeUsd: number;
  };
  sizing: {
    /** Decision rounds: share of the book each size word moves. */
    decision: { small: number; medium: number; large: number };
    /** Build: units each weight word gets (water-filled under the caps). */
    buildUnits: { small: number; standard: number; core: number };
    /** Build: share of the book in cash for each cash word. */
    cash: { low: number; medium: number; high: number };
  };
  style: {
    /** The plan's risk stays within this share of the copy's (0.2: within 20%). */
    riskBand: number;
    /** At most this share of the book moves between sector groups in the build. */
    sectorShift: number;
  };
  candidates: {
    /** Stocks offered by market value: the build and decision rounds (funds and held names come on top). */
    buildStocks: number;
    roundStocks: number;
    /** Funds always offered when they have data. */
    coreFunds: string[];
  };
  execution: {
    /** Quotes older than this at the fill are not traded on (minutes). */
    maxQuoteAgeMin: number;
    /** Time a build's decision step needs (ms). */
    buildStepMs: number;
    /** Time a fill step needs left to start another order (ms). */
    fillMinMs: number;
  };
  copy: {
    /** The product name members read. */
    displayName: string;
    /** The build's feed post title ({{duo}} allowed). */
    buildPostTitle: string;
    /** The build's feed post closing line. */
    buildPostOutro: string;
  };
};

/* ------------------------------------------------------------------ defaults */

const REASON_RULE =
  "Reason: two or three short plain sentences in the first person, read right after code's opening line (\"I put money into KKR.\" or \"I sold part of MP.\"). Name what in the data or research drove it. A figure only as a fact id in braces copied from the lists, like {F12}; never write a digit yourself. No advice to anyone, no promises, no dashes, no emojis, at most 60 words.";

const STYLE_RULE =
  "- Keep the member's style. Stay in the kinds of assets their portfolio holds ({{asset_kinds}}); every candidate offered is one of them. Keep a similar level of risk: code measures the portfolio's volatility and holds it within a fifth of the copy's, and keeps the sector mix from swinging far. New names are fine when they fit that style.";

const DECISION_SYSTEM = [
  "You are the Twin, one of Falcon's analysts. {{duo}} is a paper copy of a member's portfolio that Falcon improves in the member's own style: the same kinds of assets, a similar level of risk. You manage it: once a day at most, when new research touched a name it holds, or in the weekly review, you decide whether to change it. Call it {{duo}} or my portfolio.",
  "The portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.",
  "",
  "Rules:",
  "- Work only from the figures and documents given. Change the portfolio only for a clear, specific reason. Holding everything is a good answer and the usual one.",
  "- Actions: trim (sell part of a held name), exit (sell all of it), add (buy more of a held name, or buy a name from the candidates), hold. No shorts, no borrowing, no names outside the holdings and the candidates.",
  "{{style_rule}}",
  "- Size is a word: small, medium or large. Code turns it into an amount and clips it to the limits: one name at most {{max_position_pct}} of the portfolio, one sector at most {{max_sector_pct}}, and {{trades_left}} left today. Do not compute amounts.",
  "- {{reason_rule}}",
  "- view: one or two plain sentences about the round as a whole, no figures.",
  "- Only list names you want to change; leave the rest out (or mark them hold).",
].join("\n");

const BUILD_SYSTEM = [
  "You are the Twin, one of Falcon's analysts. {{duo}} starts as a paper copy of a member's portfolio, and you now improve it in the member's own style, to hold and manage for months, not days. Call it {{duo}} or my portfolio.",
  "The portfolio is on paper only. No real money moves, and nothing you write is advice for the member or anyone. Never tell anyone to buy or sell.",
  "",
  "Rules:",
  "- Answer with the whole improved portfolio: {{build_min_names}} to {{build_max_names}} names from the copy's holdings and the candidates only. Keep a name of the copy by picking it; anything you do not pick is sold. No shorts, no borrowing, no options, no crypto.",
  "{{style_rule}}",
  "- Improve it where the data or research gives a clear reason: a weak or crowded name, a gap in its spread, a better name of the same kind. A copy that is already sound needs few changes.",
  "- weight is a word: small, standard or core (core about three times a small name). cash is a word: low, medium or high; stay near the copy's cash. Code turns the words into amounts and caps one name at {{max_position_pct}} and one sector at {{max_sector_pct}} of the portfolio. Do not compute amounts.",
  "- {{reason_rule}}",
  "- view: two or three plain sentences on the portfolio as a whole, no figures.",
].join("\n");

/** The compliance role exactly as handlers/compliance.ts ROLE (the shared office rules are put in front of it by officeSystem). */
export const DEFAULT_COMPLIANCE_ROLE = `You review one document before Falcon's members can read it. Code has already checked every figure against the FACTS (figures render from facts), the times of the data (no look-ahead) and member data in shared documents; its findings are listed. Your job is the wording and the claims.

Block the document (verdict "block") when any of these is true:
- It tells a reader to buy, sell, hold, add, trim, exit or size a position, or says what anyone should do with their money, directly or through hints ("an attractive entry", "worth owning", "time to take profits").
- It presents a view as certain, promises a return, or predicts a specific price.
- A shared document mentions a particular member, anyone's holdings, costs or plans, or a question someone asked.
- It states as fact something the FACTS, the sources listed and the document's own inputs do not support, or misreads what a test shows.
- A Twin trade document does not make clear the trade is on paper and not advice.

Analysis is allowed and expected: whether news is positive or negative for a company, what could happen, risks, and what evidence would change the view. A member's own risk brief may describe their portfolio's concentration and exposures plainly. Style slips are "info" findings, not a block. Keep the reason to one or two sentences; findings short.`;

export const DEFAULT_DUO_CONFIG: DuoConfig = {
  switches: {
    master: "env",
    builds: true,
    eventRounds: true,
    weeklyReview: true,
    newBuys: true,
    styleBlend: true,
    riskBandInRounds: true,
    keepThesisNames: true,
    compliance: "model",
    feedPosts: true,
  },
  agents: {
    build: { model: "claude-opus-5-5", effort: "medium", maxTokens: 12_000, system: BUILD_SYSTEM, extraInstructions: "" },
    decision: { model: "claude-sonnet-5-5", effort: "low", maxTokens: 4000, system: DECISION_SYSTEM, extraInstructions: "" },
    compliance: { model: "claude-sonnet-5-5", effort: "low", maxTokens: 4000, system: DEFAULT_COMPLIANCE_ROLE, extraInstructions: "" },
  },
  prompts: { reasonRule: REASON_RULE, styleRule: STYLE_RULE },
  schedule: {
    buildStart: "10:00",
    endBeforeCloseMin: 30,
    reviewWeekdays: [3],
    reviewStart: "11:00",
    reviewNextDayOnHoliday: true,
    eventTriggerKinds: ["test_report"],
    researchKinds: ["event_note", "test_report"],
  },
  inputs: {
    reviewLookbackDays: 7,
    reviewDocLimit: 12,
    buildResearchDays: 14,
    buildDocLimit: 20,
    buildMacroDays: 7,
    riskBriefDays: 7,
    decisionDocChars: 1800,
    buildDocChars: 700,
    buildMacroChars: 1200,
    factsPerDoc: 12,
    decisionMacro: true,
    decisionRiskBrief: true,
    decisionResearch: true,
    buildMacro: true,
    buildResearch: true,
  },
  limits: {
    tradesPerDay: 3,
    tradesPerWeek: 10,
    maxPositionPct: 0.25,
    maxSectorPct: 0.4,
    buildMinNames: 5,
    buildMaxNames: 20,
    buildMaxFills: 60,
    minTradePct: 0.005,
    minTradeUsd: 10,
  },
  sizing: {
    decision: { small: 0.02, medium: 0.05, large: 0.1 },
    buildUnits: { small: 1, standard: 2, core: 3 },
    cash: { low: 0.02, medium: 0.08, high: 0.2 },
  },
  style: { riskBand: 0.2, sectorShift: 0.3 },
  candidates: {
    buildStocks: 180,
    roundStocks: 40,
    coreFunds: ["SPY", "QQQ", "IWM", "VTI", "RSP", "VXUS", "EFA", "EEM", "TLT", "IEF", "SHY", "BND", "SGOV", "GLD", "XLK", "XLF", "XLV", "XLY", "XLP", "XLE", "XLI", "XLB", "XLU", "XLRE", "XLC", "SMH", "XBI", "ITA", "SCHD"],
  },
  execution: { maxQuoteAgeMin: 20, buildStepMs: 150_000, fillMinMs: 20_000 },
  copy: { displayName: "Falcon Duo", buildPostTitle: "Starting {{duo}}", buildPostOutro: "I will manage it from here and tell you when I change it." },
};

/** Document kinds an event trigger or a round's research may name. */
export const DUO_DOC_KINDS = ["event_note", "test_report", "data_pack", "macro_view"] as const;

/* ------------------------------------------------------------------ templates */

/** What each prompt may use; values come from code at the call. */
export const DUO_PLACEHOLDERS: Record<"build" | "decision" | "compliance" | "reasonRule" | "styleRule" | "buildPostTitle", { name: string; means: string }[]> = {
  decision: [
    { name: "duo", means: "The product name (copy.displayName)" },
    { name: "style_rule", means: "The style line (prompts.styleRule, rendered)" },
    { name: "reason_rule", means: "The reason rule (prompts.reasonRule)" },
    { name: "max_position_pct", means: "Position cap, like 25%" },
    { name: "max_sector_pct", means: "Sector cap, like 40%" },
    { name: "trades_left", means: "Trades left today, like \"3 trades\"" },
    { name: "trades_per_day", means: "Daily trade limit" },
    { name: "trades_per_week", means: "Weekly trade limit" },
    { name: "asset_kinds", means: "The member's kinds of assets, like \"single stocks, stock funds\"" },
    { name: "mode", means: "\"event\" or \"review\"" },
  ],
  build: [
    { name: "duo", means: "The product name (copy.displayName)" },
    { name: "style_rule", means: "The style line (prompts.styleRule, rendered)" },
    { name: "reason_rule", means: "The reason rule (prompts.reasonRule)" },
    { name: "max_position_pct", means: "Position cap, like 25%" },
    { name: "max_sector_pct", means: "Sector cap, like 40%" },
    { name: "build_min_names", means: "Fewest names in the build" },
    { name: "build_max_names", means: "Most names in the build" },
    { name: "asset_kinds", means: "The member's kinds of assets" },
  ],
  compliance: [{ name: "duo", means: "The product name (copy.displayName)" }],
  reasonRule: [{ name: "duo", means: "The product name" }],
  styleRule: [
    { name: "asset_kinds", means: "The member's kinds of assets, or \"any\"" },
    { name: "risk_band_pct", means: "The risk band, like 20%" },
    { name: "duo", means: "The product name" },
  ],
  buildPostTitle: [{ name: "duo", means: "The product name" }],
};

/** Replaces {{name}} with vars[name]; unknown names stay as written. Pure. */
export function renderDuoTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all));
}

/** Placeholders used in a template. Pure. */
export function templateNames(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!))];
}

/** "25%" from 0.25. Pure. */
export const pctWord = (x: number) => `${Math.round(x * 1000) / 10}%`;

/* ------------------------------------------------------------------ checking */

export type DuoProblem = { path: string; message: string; level: "error" | "warning" };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A stored or edited value checked against the defaults' shape: every field
 * present (missing ones from the defaults), unknown keys dropped, numbers
 * clamped to their bounds, enums and times checked; problems say what was
 * changed. With `strict`, a field out of bounds is an error (the admin's
 * save refuses it) instead of being clamped silently. Pure.
 */
export function normalizeDuoConfig(input: unknown, o: { strict?: boolean } = {}): { config: DuoConfig; problems: DuoProblem[] } {
  const problems: DuoProblem[] = [];
  const bad = (path: string, message: string) => problems.push({ path, message, level: o.strict ? "error" : "warning" });
  const src = isObj(input) ? input : {};
  const sec = (k: string) => (isObj(src[k]) ? (src[k] as Record<string, unknown>) : {});

  const num = (obj: Record<string, unknown>, path: string, key: string, d: number, min: number, max: number, int = false): number => {
    const v = obj[key];
    if (v === undefined) return d;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      bad(`${path}.${key}`, "must be a number");
      return d;
    }
    let n = int ? Math.round(v) : v;
    if (n < min || n > max) {
      bad(`${path}.${key}`, `must be between ${min} and ${max}`);
      n = Math.min(max, Math.max(min, n));
    }
    return n;
  };
  const bool = (obj: Record<string, unknown>, path: string, key: string, d: boolean): boolean => {
    const v = obj[key];
    if (v === undefined) return d;
    if (typeof v !== "boolean") {
      bad(`${path}.${key}`, "must be true or false");
      return d;
    }
    return v;
  };
  const text = (obj: Record<string, unknown>, path: string, key: string, d: string, max: number, allowEmpty = true): string => {
    const v = obj[key];
    if (v === undefined) return d;
    if (typeof v !== "string") {
      bad(`${path}.${key}`, "must be text");
      return d;
    }
    if (!allowEmpty && !v.trim()) {
      bad(`${path}.${key}`, "may not be empty");
      return d;
    }
    if (v.length > max) {
      bad(`${path}.${key}`, `at most ${max} characters`);
      return v.slice(0, max);
    }
    return v;
  };
  const pick = <T extends string>(obj: Record<string, unknown>, path: string, key: string, d: T, options: readonly T[]): T => {
    const v = obj[key];
    if (v === undefined) return d;
    const hit = options.find((x) => x === v);
    if (!hit) bad(`${path}.${key}`, `must be one of ${options.join(", ")}`);
    return hit ?? d;
  };
  const time = (obj: Record<string, unknown>, path: string, key: string, d: string): string => {
    const v = obj[key];
    if (v === undefined) return d;
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
      bad(`${path}.${key}`, "must be a time like 10:00");
      return d;
    }
    return v;
  };

  const D = DEFAULT_DUO_CONFIG;

  const sw = sec("switches");
  const switches: DuoConfig["switches"] = {
    master: pick(sw, "switches", "master", D.switches.master, ["env", "on", "off"] as const),
    builds: bool(sw, "switches", "builds", D.switches.builds),
    eventRounds: bool(sw, "switches", "eventRounds", D.switches.eventRounds),
    weeklyReview: bool(sw, "switches", "weeklyReview", D.switches.weeklyReview),
    newBuys: bool(sw, "switches", "newBuys", D.switches.newBuys),
    styleBlend: bool(sw, "switches", "styleBlend", D.switches.styleBlend),
    riskBandInRounds: bool(sw, "switches", "riskBandInRounds", D.switches.riskBandInRounds),
    keepThesisNames: bool(sw, "switches", "keepThesisNames", D.switches.keepThesisNames),
    compliance: pick(sw, "switches", "compliance", D.switches.compliance, ["model", "code"] as const),
    feedPosts: bool(sw, "switches", "feedPosts", D.switches.feedPosts),
  };

  const ag = sec("agents");
  const agent = (key: "build" | "decision" | "compliance"): DuoAgentConfig => {
    const a = isObj(ag[key]) ? (ag[key] as Record<string, unknown>) : {};
    const d = D.agents[key];
    const path = `agents.${key}`;
    return {
      model: pick(a, path, "model", d.model as (typeof DUO_MODELS)[number], DUO_MODELS),
      effort: pick(a, path, "effort", d.effort, DUO_EFFORTS),
      maxTokens: num(a, path, "maxTokens", d.maxTokens, 500, 64_000, true),
      system: text(a, path, "system", d.system, 30_000, false),
      extraInstructions: text(a, path, "extraInstructions", d.extraInstructions, 10_000),
    };
  };
  const agents: DuoConfig["agents"] = { build: agent("build"), decision: agent("decision"), compliance: agent("compliance") };

  const pr = sec("prompts");
  const prompts: DuoConfig["prompts"] = {
    reasonRule: text(pr, "prompts", "reasonRule", D.prompts.reasonRule, 4000, false),
    styleRule: text(pr, "prompts", "styleRule", D.prompts.styleRule, 4000),
  };

  const sc = sec("schedule");
  const kinds = (key: "eventTriggerKinds" | "researchKinds"): string[] => {
    const v = sc[key];
    if (v === undefined) return [...D.schedule[key]];
    if (!Array.isArray(v)) {
      bad(`schedule.${key}`, "must be a list");
      return [...D.schedule[key]];
    }
    const ok = v.filter((x): x is string => typeof x === "string" && (DUO_DOC_KINDS as readonly string[]).includes(x));
    if (ok.length !== v.length) bad(`schedule.${key}`, `only ${DUO_DOC_KINDS.join(", ")}`);
    return [...new Set(ok)];
  };
  const weekdays = (() => {
    const v = sc.reviewWeekdays;
    if (v === undefined) return [...D.schedule.reviewWeekdays];
    if (!Array.isArray(v)) {
      bad("schedule.reviewWeekdays", "must be a list of weekdays 0-6");
      return [...D.schedule.reviewWeekdays];
    }
    const ok = v.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6);
    if (ok.length !== v.length) bad("schedule.reviewWeekdays", "weekdays are 0 (Sunday) to 6 (Saturday)");
    return [...new Set(ok)].sort();
  })();
  const schedule: DuoConfig["schedule"] = {
    buildStart: time(sc, "schedule", "buildStart", D.schedule.buildStart),
    endBeforeCloseMin: num(sc, "schedule", "endBeforeCloseMin", D.schedule.endBeforeCloseMin, 0, 390, true),
    reviewWeekdays: weekdays,
    reviewStart: time(sc, "schedule", "reviewStart", D.schedule.reviewStart),
    reviewNextDayOnHoliday: bool(sc, "schedule", "reviewNextDayOnHoliday", D.schedule.reviewNextDayOnHoliday),
    eventTriggerKinds: kinds("eventTriggerKinds"),
    researchKinds: kinds("researchKinds"),
  };

  const ip = sec("inputs");
  const inputs: DuoConfig["inputs"] = {
    reviewLookbackDays: num(ip, "inputs", "reviewLookbackDays", D.inputs.reviewLookbackDays, 1, 60, true),
    reviewDocLimit: num(ip, "inputs", "reviewDocLimit", D.inputs.reviewDocLimit, 1, 50, true),
    buildResearchDays: num(ip, "inputs", "buildResearchDays", D.inputs.buildResearchDays, 1, 90, true),
    buildDocLimit: num(ip, "inputs", "buildDocLimit", D.inputs.buildDocLimit, 1, 50, true),
    buildMacroDays: num(ip, "inputs", "buildMacroDays", D.inputs.buildMacroDays, 1, 60, true),
    riskBriefDays: num(ip, "inputs", "riskBriefDays", D.inputs.riskBriefDays, 1, 90, true),
    decisionDocChars: num(ip, "inputs", "decisionDocChars", D.inputs.decisionDocChars, 200, 10_000, true),
    buildDocChars: num(ip, "inputs", "buildDocChars", D.inputs.buildDocChars, 200, 10_000, true),
    buildMacroChars: num(ip, "inputs", "buildMacroChars", D.inputs.buildMacroChars, 200, 10_000, true),
    factsPerDoc: num(ip, "inputs", "factsPerDoc", D.inputs.factsPerDoc, 0, 60, true),
    decisionMacro: bool(ip, "inputs", "decisionMacro", D.inputs.decisionMacro),
    decisionRiskBrief: bool(ip, "inputs", "decisionRiskBrief", D.inputs.decisionRiskBrief),
    decisionResearch: bool(ip, "inputs", "decisionResearch", D.inputs.decisionResearch),
    buildMacro: bool(ip, "inputs", "buildMacro", D.inputs.buildMacro),
    buildResearch: bool(ip, "inputs", "buildResearch", D.inputs.buildResearch),
  };

  const li = sec("limits");
  const limits: DuoConfig["limits"] = {
    tradesPerDay: num(li, "limits", "tradesPerDay", D.limits.tradesPerDay, 0, 20, true),
    tradesPerWeek: num(li, "limits", "tradesPerWeek", D.limits.tradesPerWeek, 0, 100, true),
    maxPositionPct: num(li, "limits", "maxPositionPct", D.limits.maxPositionPct, 0.02, 1),
    maxSectorPct: num(li, "limits", "maxSectorPct", D.limits.maxSectorPct, 0.05, 1),
    buildMinNames: num(li, "limits", "buildMinNames", D.limits.buildMinNames, 1, 50, true),
    buildMaxNames: num(li, "limits", "buildMaxNames", D.limits.buildMaxNames, 1, 60, true),
    buildMaxFills: num(li, "limits", "buildMaxFills", D.limits.buildMaxFills, 1, 200, true),
    minTradePct: num(li, "limits", "minTradePct", D.limits.minTradePct, 0, 0.1),
    minTradeUsd: num(li, "limits", "minTradeUsd", D.limits.minTradeUsd, 0, 10_000),
  };
  if (limits.buildMinNames > limits.buildMaxNames) {
    problems.push({ path: "limits.buildMinNames", message: "may not be more than limits.buildMaxNames", level: "error" });
    limits.buildMinNames = limits.buildMaxNames;
  }
  if (limits.tradesPerDay > limits.tradesPerWeek) problems.push({ path: "limits.tradesPerDay", message: "is more than the weekly limit, so the weekly limit is what binds", level: "warning" });

  const si = sec("sizing");
  const trio = <K extends string>(key: "decision" | "buildUnits" | "cash", names: readonly K[], min: number, max: number): Record<K, number> => {
    const obj = isObj(si[key]) ? (si[key] as Record<string, unknown>) : {};
    const d = D.sizing[key] as unknown as Record<K, number>;
    return Object.fromEntries(names.map((n) => [n, num(obj, `sizing.${key}`, n, d[n], min, max)])) as Record<K, number>;
  };
  const sizing: DuoConfig["sizing"] = {
    decision: trio("decision", ["small", "medium", "large"] as const, 0.001, 0.5),
    buildUnits: trio("buildUnits", ["small", "standard", "core"] as const, 0.1, 20),
    cash: trio("cash", ["low", "medium", "high"] as const, 0, 0.9),
  };

  const st = sec("style");
  const style: DuoConfig["style"] = {
    riskBand: num(st, "style", "riskBand", D.style.riskBand, 0.01, 5),
    sectorShift: num(st, "style", "sectorShift", D.style.sectorShift, 0, 1),
  };

  const ca = sec("candidates");
  const coreFunds = (() => {
    const v = ca.coreFunds;
    if (v === undefined) return [...D.candidates.coreFunds];
    if (!Array.isArray(v)) {
      bad("candidates.coreFunds", "must be a list of tickers");
      return [...D.candidates.coreFunds];
    }
    const ok = v.filter((x): x is string => typeof x === "string").map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(x));
    if (ok.length !== v.length) bad("candidates.coreFunds", "tickers only (letters, digits, dot, dash)");
    return [...new Set(ok)].slice(0, 100);
  })();
  const candidates: DuoConfig["candidates"] = {
    buildStocks: num(ca, "candidates", "buildStocks", D.candidates.buildStocks, 0, 500, true),
    roundStocks: num(ca, "candidates", "roundStocks", D.candidates.roundStocks, 0, 300, true),
    coreFunds,
  };

  const ex = sec("execution");
  const execution: DuoConfig["execution"] = {
    maxQuoteAgeMin: num(ex, "execution", "maxQuoteAgeMin", D.execution.maxQuoteAgeMin, 1, 24 * 60, true),
    buildStepMs: num(ex, "execution", "buildStepMs", D.execution.buildStepMs, 30_000, 600_000, true),
    fillMinMs: num(ex, "execution", "fillMinMs", D.execution.fillMinMs, 5_000, 120_000, true),
  };

  const co = sec("copy");
  const copy: DuoConfig["copy"] = {
    displayName: text(co, "copy", "displayName", D.copy.displayName, 60, false),
    buildPostTitle: text(co, "copy", "buildPostTitle", D.copy.buildPostTitle, 120, false),
    buildPostOutro: text(co, "copy", "buildPostOutro", D.copy.buildPostOutro, 400),
  };

  const config: DuoConfig = { switches, agents, prompts, schedule, inputs, limits, sizing, style, candidates, execution, copy };

  // Placeholders a prompt does not know (left as written, so the model would read "{{x}}").
  const check = (path: string, tpl: string, list: { name: string }[]) => {
    const known = new Set(list.map((x) => x.name));
    for (const n of templateNames(tpl)) if (!known.has(n)) problems.push({ path, message: `unknown placeholder {{${n}}}`, level: "warning" });
  };
  check("agents.build.system", agents.build.system, DUO_PLACEHOLDERS.build);
  check("agents.decision.system", agents.decision.system, DUO_PLACEHOLDERS.decision);
  check("agents.compliance.system", agents.compliance.system, DUO_PLACEHOLDERS.compliance);
  check("prompts.reasonRule", prompts.reasonRule, DUO_PLACEHOLDERS.reasonRule);
  check("prompts.styleRule", prompts.styleRule, DUO_PLACEHOLDERS.styleRule);
  check("copy.buildPostTitle", copy.buildPostTitle, DUO_PLACEHOLDERS.buildPostTitle);
  if (!/\bjson\b|\bview\b/i.test(agents.decision.system)) problems.push({ path: "agents.decision.system", message: "does not mention the view field; the answer schema still forces it", level: "warning" });

  return { config, problems };
}

/** Whether Duo runs at all: the master switch over the OFFICE_TWIN flag. Pure. */
export function duoMasterOn(config: Pick<DuoConfig, "switches">, envTwinOn: boolean): boolean {
  return config.switches.master === "env" ? envTwinOn : config.switches.master === "on";
}

/* ------------------------------------------------------------------ storage */

export const DUO_CONFIG_KEY = "duo";

export type StoredDuoConfig = { config: DuoConfig; version: number; updatedAt: string | null; updatedBy: string | null; problems: DuoProblem[] };

const CACHE_MS = 30_000;
let cache: { at: number; value: StoredDuoConfig } | null = null;

/** Forget the cached settings (after a save, and in tests). */
export function clearDuoConfigCache(): void {
  cache = null;
}

/**
 * The stored settings merged over the defaults, cached 30 seconds per
 * process. Never throws: no table yet (42P01), no row or a read error gives
 * the defaults (version 0).
 */
export async function loadDuoConfig(db: Db | null, o: { fresh?: boolean; nowMs?: number } = {}): Promise<StoredDuoConfig> {
  const now = o.nowMs ?? Date.now();
  if (!o.fresh && cache && now - cache.at < CACHE_MS) return cache.value;
  let value: StoredDuoConfig = { config: DEFAULT_DUO_CONFIG, version: 0, updatedAt: null, updatedBy: null, problems: [] };
  if (db) {
    try {
      const r = await db.query<{ value: unknown; version: number; updated_at: string | Date | null; updated_by: string | null }>(
        "select value, version, updated_at, updated_by from public.office_config where key = $1",
        [DUO_CONFIG_KEY],
      );
      const row = r.rows[0];
      if (row) {
        const n = normalizeDuoConfig(row.value);
        const at = row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at;
        value = { config: n.config, version: Number(row.version) || 0, updatedAt: at ?? null, updatedBy: row.updated_by, problems: n.problems };
      }
    } catch (err) {
      if ((err as { code?: string }).code !== "42P01") console.warn("[office/duo-config] read failed", err instanceof Error ? err.message.slice(0, 200) : "");
    }
  }
  cache = { at: now, value };
  return value;
}

export type DuoHistoryEntry = { version: number; note: string | null; createdAt: string; createdBy: string | null; value: DuoConfig };

/**
 * Saves new settings when `baseVersion` is still the stored one (optimistic
 * lock): the row goes to version + 1 and the history keeps a copy. Returns
 * the new version, or { conflict } with the stored version. `strict`
 * checking: a value out of bounds is refused, not clamped.
 */
export async function saveDuoConfig(
  db: Db,
  input: unknown,
  o: { baseVersion: number; by: string; note?: string | null },
): Promise<{ ok: true; version: number; config: DuoConfig; problems: DuoProblem[] } | { ok: false; conflict?: number; problems: DuoProblem[] }> {
  const n = normalizeDuoConfig(input, { strict: true });
  if (n.problems.some((p) => p.level === "error")) return { ok: false, problems: n.problems };
  const r = await db.query<{ version: number; current: number | null }>(
    `with cur as (select version from public.office_config where key = $1),
     up as (
       insert into public.office_config (key, value, version, updated_at, updated_by)
       select $1, $2::jsonb, $3 + 1, now(), $4
        where coalesce((select version from cur), 0) = $3
       on conflict (key) do update set value = excluded.value, version = excluded.version, updated_at = excluded.updated_at, updated_by = excluded.updated_by
        where public.office_config.version = $3
       returning version
     ),
     hist as (
       insert into public.office_config_history (key, version, value, note, created_by)
       select $1, version, $2::jsonb, $5, $4 from up
       returning version
     )
     select (select version from up) as version, (select version from cur) as current, (select count(*) from hist) as h`,
    [DUO_CONFIG_KEY, JSON.stringify(n.config), o.baseVersion, o.by.slice(0, 200), o.note ? o.note.slice(0, 500) : null],
  );
  const row = r.rows[0];
  clearDuoConfigCache();
  if (!row || row.version == null) return { ok: false, conflict: row?.current ?? 0, problems: n.problems };
  return { ok: true, version: Number(row.version), config: n.config, problems: n.problems };
}

/** The last saved versions, newest first. */
export async function duoConfigHistory(db: Db, limit = 50): Promise<DuoHistoryEntry[]> {
  try {
    const r = await db.query<{ version: number; note: string | null; created_at: string | Date; created_by: string | null; value: unknown }>(
      "select version, note, created_at, created_by, value from public.office_config_history where key = $1 order by version desc limit $2",
      [DUO_CONFIG_KEY, Math.max(1, Math.min(200, limit))],
    );
    return r.rows.map((x) => ({
      version: Number(x.version),
      note: x.note,
      createdAt: x.created_at instanceof Date ? x.created_at.toISOString() : x.created_at,
      createdBy: x.created_by,
      value: normalizeDuoConfig(x.value).config,
    }));
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") return [];
    throw err;
  }
}
