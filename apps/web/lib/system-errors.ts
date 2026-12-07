/**
 * A small log of failed API calls and job errors, read by the admin's System
 * Health page ("Recent errors", GET /api/admin/health). Call it from a catch
 * block:
 *
 *   void logSystemError("api/news", err, { route: "/api/news" });
 *
 * One insert into public.system_errors (migration
 * supabase/migrations/20261211_system_errors.sql, 14-day retention) through
 * Supabase's REST API with the service role: no pool, no extra connection.
 * It never throws and never waits long (3 s cap). The same source and
 * message are written at most once a minute per instance. Until the
 * migration is applied (or without NEXT_PUBLIC_SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY) it does nothing; a missing table is not asked
 * again for 10 minutes. No Next imports: the Netlify functions use it too.
 */

const REPEAT_MS = 60_000;
const MISSING_TABLE_MS = 10 * 60_000;
const TIMEOUT_MS = 3_000;

type State = { recent: Map<string, number>; offUntil: number };
const g = globalThis as typeof globalThis & { __falconSystemErrors?: State };
const state: State = (g.__falconSystemErrors ??= { recent: new Map(), offUntil: 0 });

/** The message of an error, without connection strings or keys, at most 1,000 characters. Pure. */
export function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message || err.name : typeof err === "string" ? err : (() => { try { return JSON.stringify(err); } catch { return String(err); } })();
  return (raw || "Unknown error")
    .replace(/postgres(ql)?:\/\/\S+/g, "postgres://***")
    .replace(/(token|key|secret|password|apikey)=[^&\s]+/gi, "$1=***")
    .slice(0, 1000);
}

export async function logSystemError(source: string, err: unknown, opts: { route?: string } = {}): Promise<void> {
  try {
    const now = Date.now();
    if (now < state.offUntil) return;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return;
    const message = errorText(err);
    const dedupe = `${source}\n${message}`;
    const last = state.recent.get(dedupe);
    if (last && now - last < REPEAT_MS) return;
    state.recent.set(dedupe, now);
    if (state.recent.size > 200) for (const [k, t] of state.recent) if (now - t > REPEAT_MS) state.recent.delete(k);

    const res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/system_errors`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ source: source.slice(0, 80), route: opts.route?.slice(0, 200) ?? null, message }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404: the table is not there yet (migration not applied).
    if (res.status === 404) state.offUntil = now + MISSING_TABLE_MS;
  } catch {
    // Never let logging break the caller.
  }
}
