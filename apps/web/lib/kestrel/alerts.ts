/**
 * Alerts: job failure, missed run, freeze mismatch, budget threshold and
 * stale data, posted to the webhook in KESTREL_ALERT_WEBHOOK_URL. The URL
 * comes only from that env var. Each alert has a stable key and is claimed
 * once in the database (kestrel_claim_alert) before it is sent, so it goes
 * out once. Nothing is sent for seeded data, in preview mode, or when the
 * variable is missing (the Overview shows a warning instead).
 */

import { ARM_LABEL, BUDGET_THRESHOLDS, JOB_LABEL } from "./config";
import type { FreezeResult } from "./freeze";
import type { BudgetStatus, FreshnessStatus } from "./health";
import type { SourceMode } from "./source";
import type { RunRow } from "./types";

export type Alert = { key: string; kind: "job_failure" | "missed_run" | "freeze_mismatch" | "budget" | "stale_data"; text: string };

export function collectAlerts(input: { rows: readonly RunRow[]; freeze: FreezeResult | null; freezeDay: string; budget: BudgetStatus | null; freshness: readonly FreshnessStatus[]; today: string }): Alert[] {
  const out: Alert[] = [];
  for (const r of input.rows) {
    const what = `${JOB_LABEL[r.job]}, ${ARM_LABEL[r.arm]}, scheduled ${r.scheduledFor}`;
    if (r.status === "failed") out.push({ key: `run:${r.runId}:failed`, kind: "job_failure", text: `Kestrel: run failed. ${what}.${r.error ? ` ${r.error}` : ""}` });
    if (r.status === "partial") out.push({ key: `run:${r.runId}:partial`, kind: "job_failure", text: `Kestrel: partial run (${r.portfoliosProcessed} of ${r.portfoliosExpected} portfolios). ${what}.` });
    if (r.status === "missed") out.push({ key: `missed:${r.job}:${r.arm}:${r.scheduledFor}`, kind: "missed_run", text: `Kestrel: missed run. ${what}. No run was recorded.` });
  }
  if (input.freeze && !input.freeze.ok) {
    out.push({ key: `freeze:${input.freezeDay}`, kind: "freeze_mismatch", text: `Kestrel: freeze check mismatch on ${input.freezeDay}: ${input.freeze.mismatches.map((m) => m.label).join(", ")}.` });
  }
  if (input.budget) {
    for (const t of BUDGET_THRESHOLDS) {
      const pct = Math.round(t * 100);
      if (input.budget.share >= t) out.push({ key: `budget:${pct}`, kind: "budget", text: `Kestrel: ${pct}% of the budget used ($${input.budget.spent.toFixed(2)} of $${input.budget.budget.toFixed(2)}).` });
    }
  }
  for (const f of input.freshness) {
    if (f.level === "red") out.push({ key: `stale:${f.source}:${input.today}`, kind: "stale_data", text: `Kestrel: ${f.label} data is stale (${f.lag}). ${f.reason}.` });
  }
  return out;
}

export type DispatchResult =
  | { status: "skipped"; reason: "seeded" | "preview" | "absent" | "nothing_new"; pending: number }
  | { status: "no_webhook"; pending: number }
  | { status: "sent"; sent: number }
  | { status: "failed"; error: string; claimed: number };

/** At most this many alert lines go into one message; the rest wait for the next check. */
const MAX_PER_MESSAGE = 15;

export async function dispatchAlerts(
  alerts: readonly Alert[],
  opts: {
    mode: SourceMode;
    preview: boolean;
    claim: (key: string, kind: string, message: string) => Promise<boolean>;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  },
): Promise<DispatchResult> {
  if (opts.preview) return { status: "skipped", reason: "preview", pending: alerts.length };
  if (opts.mode === "seed") return { status: "skipped", reason: "seeded", pending: alerts.length };
  if (opts.mode === "absent") return { status: "skipped", reason: "absent", pending: alerts.length };
  const url = (opts.env ?? process.env).KESTREL_ALERT_WEBHOOK_URL?.trim();
  if (!url) return { status: "no_webhook", pending: alerts.length };
  const fresh: Alert[] = [];
  for (const a of alerts) {
    if (fresh.length >= MAX_PER_MESSAGE) break;
    if (await opts.claim(a.key, a.kind, a.text)) fresh.push(a);
  }
  if (!fresh.length) return { status: "skipped", reason: "nothing_new", pending: 0 };
  const content = fresh.map((a) => a.text).join("\n").slice(0, 1900);
  try {
    const res = await (opts.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // `content` for Discord, `text` for Slack; mentions off.
      body: JSON.stringify({ content, text: content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return { status: "failed", error: `HTTP ${res.status}`, claimed: fresh.length };
    return { status: "sent", sent: fresh.length };
  } catch (err) {
    return { status: "failed", error: err instanceof Error ? err.message : String(err), claimed: fresh.length };
  }
}

export function webhookConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.KESTREL_ALERT_WEBHOOK_URL?.trim());
}
