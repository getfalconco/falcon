/**
 * A member's theses (user_theses) and the rules Falcon watches for them
 * (watch_rules). thesis_save writes here after the member confirmed the rule
 * in one sentence; the thesis watcher records each check. A changed thesis
 * retires the old row and starts a new one, so the history stays.
 */

import type { Db } from "./db.ts";
import { ruleFromRow, thesisFromRow, type Row } from "./rows.ts";
import type { AlertLevel, Thesis, ThesisCheckState, ThesisSource, WatchRule, WatchRuleKind } from "./types.ts";

export const MAX_THESIS_CHARS = 2000;
export const MAX_RULE_CHARS = 600;

export type ThesisInput = {
  userId: string;
  ticker: string;
  thesis: string;
  sellRule?: string | null;
  source: ThesisSource;
  sourceRef?: string | null;
  /** When the member confirmed the rule (null: kept without a confirmed rule). */
  confirmedAt?: string | null;
};

/** What is wrong with a thesis. Pure. */
export function thesisProblems(t: ThesisInput): string[] {
  const out: string[] = [];
  if (!/^[A-Z0-9.\-]{1,12}$/.test(t.ticker.trim().toUpperCase())) out.push("ticker is not a symbol");
  if (!t.thesis.trim()) out.push("thesis is empty");
  if (t.thesis.length > MAX_THESIS_CHARS) out.push(`thesis is over ${MAX_THESIS_CHARS} characters`);
  if ((t.sellRule ?? "").length > MAX_RULE_CHARS) out.push(`sell rule is over ${MAX_RULE_CHARS} characters`);
  if (t.sellRule && !t.confirmedAt) out.push("a sell rule is saved only after the member confirmed it");
  return out;
}

/**
 * Saves a thesis: the same text and rule as the active one changes nothing;
 * otherwise the active one is retired and the new one becomes active (one
 * statement, so two saves cannot leave two active theses).
 */
export async function saveThesis(db: Db, t: ThesisInput): Promise<{ thesis: Thesis; changed: boolean }> {
  const problems = thesisProblems(t);
  if (problems.length) throw new Error(`thesis refused: ${problems.join("; ")}`);
  const ticker = t.ticker.trim().toUpperCase();
  const cur = await db.query<{ r: Row }>("select to_jsonb(t) as r from public.user_theses t where user_id = $1 and ticker = $2 and status = 'active'", [t.userId, ticker]);
  if (cur.rows[0]) {
    const c = thesisFromRow(cur.rows[0].r);
    if (c.thesis === t.thesis.trim() && (c.sellRule ?? null) === (t.sellRule?.trim() || null)) return { thesis: c, changed: false };
  }
  const r = await db.query<{ r: Row }>(
    `with retired as (
       update public.user_theses set status = 'retired', retired_at = now(), updated_at = now()
       where user_id = $1 and ticker = $2 and status = 'active' returning id
     )
     insert into public.user_theses (user_id, ticker, thesis, sell_rule, source, source_ref, confirmed_at)
     select $1, $2, $3, $4, $5, $6, $7 from (select count(*) from retired) x
     returning to_jsonb(user_theses) as r`,
    [t.userId, ticker, t.thesis.trim(), t.sellRule?.trim() || null, t.source, t.sourceRef ?? null, t.confirmedAt ?? null],
  );
  return { thesis: thesisFromRow(r.rows[0]!.r), changed: true };
}

export async function listTheses(db: Db, userId: string, o: { includeRetired?: boolean } = {}): Promise<Thesis[]> {
  const r = await db.query<{ r: Row }>(`select to_jsonb(t) as r from public.user_theses t where user_id = $1 ${o.includeRetired ? "" : "and status = 'active'"} order by ticker, created_at desc`, [userId]);
  return r.rows.map((x) => thesisFromRow(x.r));
}

/** Members with an active thesis on a ticker (the thesis watcher's fan-out). */
export async function thesesOnTicker(db: Db, ticker: string): Promise<Thesis[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(t) as r from public.user_theses t where ticker = $1 and status = 'active'", [ticker.trim().toUpperCase()]);
  return r.rows.map((x) => thesisFromRow(x.r));
}

export async function retireThesis(db: Db, userId: string, ticker: string): Promise<boolean> {
  const r = await db.query<{ n: number }>("with u as (update public.user_theses set status = 'retired', retired_at = now(), updated_at = now() where user_id = $1 and ticker = $2 and status = 'active' returning 1) select count(*)::int as n from u", [userId, ticker.trim().toUpperCase()]);
  return (r.rows[0]?.n ?? 0) > 0;
}

/** The thesis watcher's result for one thesis (the thesis_check document it wrote). */
export async function recordThesisCheck(db: Db, thesisId: string, state: ThesisCheckState, docId: string | null): Promise<void> {
  await db.query("update public.user_theses set last_checked_at = now(), last_check_state = $2, last_check_doc_id = $3, updated_at = now() where id = $1", [thesisId, state, docId]);
}

/**
 * Theses kept in user_metadata.analyst_theses_v1 (the first look and Meet
 * Falcon write them there): { [ticker]: { text, at, from } } as thesis
 * inputs, for a one-time copy into user_theses. No sell rule: those were
 * never confirmed. Pure.
 */
export function thesesFromMetadata(userId: string, meta: unknown): ThesisInput[] {
  const raw = meta && typeof meta === "object" ? (meta as Record<string, unknown>).analyst_theses_v1 : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const out: ThesisInput[] = [];
  for (const [ticker, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
    const text = typeof t?.text === "string" ? t.text.trim() : "";
    const sym = ticker.trim().toUpperCase();
    if (!text || !/^[A-Z0-9.\-]{1,12}$/.test(sym)) continue;
    const from = t?.from === "meet" ? "meet" : t?.from === "first_look" ? "first_look" : "import";
    out.push({ userId, ticker: sym, thesis: text.slice(0, MAX_THESIS_CHARS), source: from, sourceRef: typeof t?.at === "string" ? `user_metadata:${t.at}` : "user_metadata", confirmedAt: null });
  }
  return out;
}

/* ------------------------------------------------------------------ watch rules */

export type WatchRuleInput = {
  userId: string;
  thesisId?: string | null;
  ticker?: string | null;
  kind: WatchRuleKind;
  ruleText: string;
  spec?: Record<string, unknown>;
  alertLevel?: AlertLevel;
};

export async function saveWatchRule(db: Db, w: WatchRuleInput): Promise<WatchRule> {
  if (!w.ruleText.trim() || w.ruleText.length > MAX_RULE_CHARS) throw new Error("watch rule text is empty or too long");
  const r = await db.query<{ r: Row }>(
    `insert into public.watch_rules (user_id, thesis_id, ticker, kind, rule_text, spec, alert_level)
     values ($1, $2, $3, $4, $5, $6::jsonb, $7) returning to_jsonb(watch_rules) as r`,
    [w.userId, w.thesisId ?? null, w.ticker ? w.ticker.trim().toUpperCase() : null, w.kind, w.ruleText.trim(), JSON.stringify(w.spec ?? {}), w.alertLevel ?? "important"],
  );
  return ruleFromRow(r.rows[0]!.r);
}

export async function listWatchRules(db: Db, userId: string, o: { activeOnly?: boolean } = { activeOnly: true }): Promise<WatchRule[]> {
  const r = await db.query<{ r: Row }>(`select to_jsonb(w) as r from public.watch_rules w where user_id = $1 ${o.activeOnly === false ? "" : "and active"} order by created_at desc`, [userId]);
  return r.rows.map((x) => ruleFromRow(x.r));
}

/** Active rules on a ticker across members (the alert matcher's fan-out). */
export async function watchRulesOnTicker(db: Db, ticker: string): Promise<WatchRule[]> {
  const r = await db.query<{ r: Row }>("select to_jsonb(w) as r from public.watch_rules w where ticker = $1 and active", [ticker.trim().toUpperCase()]);
  return r.rows.map((x) => ruleFromRow(x.r));
}

export async function recordRuleCheck(db: Db, ruleId: string, state: WatchRule["state"], docId: string | null): Promise<void> {
  await db.query(
    `update public.watch_rules set state = $2, last_checked_at = now(), last_doc_id = coalesce($3, last_doc_id),
       last_triggered_at = case when $2 = 'triggered' then now() else last_triggered_at end, updated_at = now()
     where id = $1`,
    [ruleId, state, docId],
  );
}

export async function setWatchRuleActive(db: Db, userId: string, ruleId: string, active: boolean): Promise<boolean> {
  const r = await db.query<{ n: number }>("with u as (update public.watch_rules set active = $3, updated_at = now() where user_id = $1 and id = $2 returning 1) select count(*)::int as n from u", [userId, ruleId, active]);
  return (r.rows[0]?.n ?? 0) > 0;
}
