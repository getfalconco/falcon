/**
 * The admin's Falcon Duo page (app/admin/(panel)/duo): the API's response
 * shape and the pure helpers both sides use (paths into the settings, the
 * changed fields, a line diff, the rendered prompts with sample values).
 * Client safe: duo-config.ts is pure apart from its database calls.
 */

import {
  DEFAULT_DUO_CONFIG,
  normalizeDuoConfig,
  pctWord,
  renderDuoTemplate,
  type DuoConfig,
  type DuoProblem,
} from "../../../../../packages/engine/src/office/duo-config.ts";

export * from "../../../../../packages/engine/src/office/duo-config.ts";

export type DuoRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  model: string | null;
  costUsd: number;
  trigger: string;
  /** build, review, event (from the job's payload), or null. */
  mode: string | null;
  /** First 8 hex of sha256(user id): tells rounds of one member apart without naming them. */
  member: string | null;
  inputTokens: number;
  outputTokens: number;
  notes: string[];
  error: string | null;
};

export type DuoTrade = { day: string; at: string; ticker: string; side: string; notional: number; build: boolean; member: string | null };

export type DuoStatus = {
  books: { on: number; paused: number; off: number; archived: number; built: number; waitingBuild: number } | null;
  /** Twin jobs created in the last 7 days, by state. */
  jobs7d: Record<string, number> | null;
  /** Twin jobs queued or running now. */
  jobsLive: { queued: number; running: number } | null;
  spend: { todayUsd: number; weekUsd: number; complianceTodayUsd: number; complianceWeekUsd: number } | null;
  runs: DuoRun[] | null;
  trades: DuoTrade[] | null;
  /** Reads that failed (a missing table, a timeout): section and message. */
  errors: { section: string; message: string }[];
};

export type DuoHistoryItem = { version: number; note: string | null; createdAt: string; createdBy: string | null; value: DuoConfig };

export type DuoAdminResponse = {
  config: DuoConfig;
  defaults: DuoConfig;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
  problems: DuoProblem[];
  history: DuoHistoryItem[];
  envTwinOn: boolean;
  envSchedulesOn: boolean;
  effectiveOn: boolean;
  placeholders: Record<string, { name: string; means: string }[]>;
  models: readonly string[];
  efforts: readonly string[];
  docKinds: readonly string[];
  status: DuoStatus;
  /** True only under `next dev` without DATABASE_URL: the defaults, read only. */
  preview?: boolean;
};

/* ------------------------------------------------------------------ paths */

export type Leaf = string | number | boolean | string[] | number[];

/** Every leaf of the settings by dotted path (arrays are one leaf). Pure. */
export function leaves(obj: unknown, prefix = ""): Map<string, Leaf> {
  const out = new Map<string, Leaf>();
  const walk = (v: unknown, p: string) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, p ? `${p}.${k}` : k);
    } else out.set(p, v as Leaf);
  };
  walk(obj, prefix);
  return out;
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/** A copy with one leaf replaced. Pure. */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const src = (obj ?? {}) as Record<string, unknown>;
  return { ...src, [head!]: rest.length ? setPath(src[head!], rest.join("."), value) : value } as T;
}

export const sameLeaf = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type Change = { path: string; from: Leaf | undefined; to: Leaf | undefined };

/** Leaves that differ between two settings, in the order of the defaults. Pure. */
export function changes(from: DuoConfig, to: DuoConfig): Change[] {
  const a = leaves(from);
  const b = leaves(to);
  const out: Change[] = [];
  for (const path of leaves(DEFAULT_DUO_CONFIG).keys()) if (!sameLeaf(a.get(path), b.get(path))) out.push({ path, from: a.get(path), to: b.get(path) });
  return out;
}

/* ------------------------------------------------------------------ line diff */

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** A plain LCS line diff (prompts are at most a few hundred lines). Pure. */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split("\n");
  const y = b.split("\n");
  const n = x.length;
  const m = y.length;
  if (n * m > 400_000) return [...x.map((t) => ({ kind: "del" as const, text: t })), ...y.map((t) => ({ kind: "add" as const, text: t }))];
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ kind: "same", text: x[i]! });
      i++;
      j++;
    } else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ kind: "del", text: x[i++]! });
    else out.push({ kind: "add", text: y[j++]! });
  }
  while (i < n) out.push({ kind: "del", text: x[i++]! });
  while (j < m) out.push({ kind: "add", text: y[j++]! });
  return out;
}

/* ------------------------------------------------------------------ preview */

export type PreviewKind = "build" | "decision" | "compliance";

export const SAMPLE_ASSET_KINDS = "single stocks, stock funds";

/** The values code puts in the prompts, from these settings and a sample member. Pure. */
export function sampleVars(c: DuoConfig, mode: "event" | "review" = "event"): Record<string, string | number> {
  const duo = c.copy.displayName;
  const left = c.limits.tradesPerDay;
  return {
    duo,
    asset_kinds: SAMPLE_ASSET_KINDS,
    risk_band_pct: pctWord(c.style.riskBand),
    max_position_pct: pctWord(c.limits.maxPositionPct),
    max_sector_pct: pctWord(c.limits.maxSectorPct),
    trades_left: `${left} ${left === 1 ? "trade" : "trades"}`,
    trades_per_day: c.limits.tradesPerDay,
    trades_per_week: c.limits.tradesPerWeek,
    build_min_names: c.limits.buildMinNames,
    build_max_names: c.limits.buildMaxNames,
    mode,
    reason_rule: renderDuoTemplate(c.prompts.reasonRule, { duo }),
    style_rule: renderDuoTemplate(c.prompts.styleRule, { duo, asset_kinds: SAMPLE_ASSET_KINDS, risk_band_pct: pctWord(c.style.riskBand) }),
  };
}

/** The system prompt an agent reads with sample values, and what is appended to its material. Pure. */
export function renderPreview(c: DuoConfig, kind: PreviewKind): { system: string; extra: string; unknown: string[] } {
  const vars = sampleVars(c);
  const a = c.agents[kind];
  const system = renderDuoTemplate(a.system, vars);
  const unknown = [...new Set([...system.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!))];
  return { system, extra: a.extraInstructions, unknown };
}

/** Problems of a draft as the save would see them. Pure. */
export function draftProblems(draft: unknown): DuoProblem[] {
  return normalizeDuoConfig(draft, { strict: true }).problems;
}
