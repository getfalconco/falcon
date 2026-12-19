import { NextResponse } from "next/server";
import type pg from "pg";
import type { User } from "@supabase/supabase-js";
import { bearerToken, userFromAccessToken } from "@/lib/auth-server";
import { createNewsPool } from "@/lib/news/store";
import { TICKER_PATTERN } from "@/lib/onboarding";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { logSystemError } from "@/lib/system-errors";
import { buildPortfolioSummary, emptySummary, haikuSummaryWriter, storedHoldings } from "@/lib/today/portfolio-summary-server";
import { holdingsSignature, recordOf, setupOf, type PortfolioSummary, type SummaryHolding, type SummaryRecord, type SummarySetup } from "@/lib/today/portfolio-summary";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * The Today page's Daily summary: the reader's own portfolio
 * (lib/today/portfolio-summary.ts, lib/today/portfolio-summary-server.ts).
 *
 *   GET  /api/today/summary            (Authorization: Bearer, a member)
 *          -> 200 { summary }  their stored stocks and funds, their analyst
 *             setup (benchmark, currency, language, Explain finance terms);
 *             the wording is kept in user_metadata.today_summary_v1
 *   POST /api/today/summary { holdings, setup? }   (no account: the preview)
 *          -> 200 { summary }  the browser's in-memory portfolio; the model
 *             writes only under `next dev` (else the code templates), kept in
 *             this instance's memory
 *
 * ?chips=1 on either: 200 { chips } only, the portfolio's suggestion chips
 * built in code from the same facts (summaryChips); never calls the model and
 * never reads or writes today_summary_v1. The Today page uses this.
 *
 * `next dev` only (never in a production build): GET ?user=<member id> builds
 * that member's summary read-only (their record is not written; the wording
 * is kept in memory), ?lang=en|tr overrides the language and ?model=0 skips
 * the model (code templates), for checking; ?usage=1 lists the paid calls
 * made since the server started (tokens and dollars).
 *
 * Personal: never cached by the CDN. 401 bad token, 429 rate limited, 503 failed.
 */

const DEV = process.env.NODE_ENV === "development";
const NO_STORE = { "Cache-Control": "no-store" };
const MAX_HOLDINGS = 60;
/** A summary built here is served again for this long (prices refresh about once a minute). */
const TTL_MS = 60_000;

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (url) pool ??= createNewsPool(url, 2);
  return pool;
}

/** `next dev` only: ?model=0 builds with the code templates alone (no paid call), for checking. */
function writer(url?: URL) {
  if (DEV && url?.searchParams.get("model") === "0") return null;
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return key ? haikuSummaryWriter(key) : null;
}

/**
 * Built summaries by who and what (60 s), the builds in flight, and the
 * wording kept in memory (preview, dev). On globalThis so a reloaded module
 * (`next dev`) still sees a build in flight and never pays for it twice.
 */
type Memory = { served: Map<string, { at: number; summary: PortfolioSummary }>; flying: Map<string, Promise<PortfolioSummary>>; records: Map<string, SummaryRecord> };
const memory = ((globalThis as { __todaySummaryMemory?: Memory }).__todaySummaryMemory ??= { served: new Map(), flying: new Map(), records: new Map() });
const { served, flying } = memory;
const memoryRecords = memory.records;

/** `next dev` only: the paid calls made since the server started (GET ?usage=1), kept across reloads. */
type DevUsage = { who: string; at: string; model: string | null; inputTokens: number; outputTokens: number; costUsd: number };
const devUsage = (): DevUsage[] => ((globalThis as { __todaySummaryUsage?: DevUsage[] }).__todaySummaryUsage ??= []);
function noteUsage(who: string, r: { usage: { inputTokens: number; outputTokens: number; costUsd: number } | null; record: SummaryRecord | null }) {
  if (DEV && r.usage) devUsage().push({ who, at: new Date().toISOString(), model: r.record?.model ?? null, ...r.usage });
}

function once(key: string, build: () => Promise<PortfolioSummary>): Promise<PortfolioSummary> {
  const hit = served.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.summary);
  let p = flying.get(key);
  if (!p) {
    p = build()
      .then((s) => {
        if (served.size > 500) served.clear();
        served.set(key, { at: Date.now(), summary: s });
        return s;
      })
      .finally(() => flying.delete(key));
    flying.set(key, p);
  }
  return p;
}

function langOverride(url: URL, setup: SummarySetup): SummarySetup {
  const l = DEV ? url.searchParams.get("lang") : null;
  return l === "en" || l === "tr" ? { ...setup, language: l } : setup;
}

function thesesOf(meta: Record<string, unknown>): Record<string, string> {
  const raw = meta.analyst_theses_v1;
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object") for (const [t, v] of Object.entries(raw as Record<string, unknown>)) if (v && typeof (v as { text?: unknown }).text === "string") out[t] = (v as { text: string }).text;
  return out;
}

const chipsMode = (url: URL) => url.searchParams.get("chips") === "1";

/** The chips alone: the summary's facts with no writer and no record (no paid call, nothing stored), 60 s per portfolio. */
async function chipsFor(holdings: readonly SummaryHolding[], setup: SummarySetup, setupSaved: boolean, theses: Record<string, string> | undefined, who: string): Promise<PortfolioSummary["chips"]> {
  if (!holdings.length) return [];
  const s = await once(`c:${who}:${setup.language}:${setup.currency}:${setup.benchmark}:${holdingsSignature(holdings)}`, async () => {
    const r = await buildPortfolioSummary({ pool: db(), holdings, setup, setupSaved, theses, record: null, writer: null, nowMs: Date.now(), who, signal: AbortSignal.timeout(50_000) });
    return r.summary;
  });
  return s.chips ?? [];
}

async function memberChips(user: User, url: URL): Promise<PortfolioSummary["chips"]> {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const { setup: saved, saved: setupSaved } = setupOf(meta.analyst_setup_v1);
  const holdings = (await storedHoldings(user.id)) ?? [];
  return chipsFor(holdings, langOverride(url, saved), setupSaved, thesesOf(meta), user.id);
}

async function forMember(user: User, url: URL, dev: boolean): Promise<PortfolioSummary> {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const { setup: saved, saved: setupSaved } = setupOf(meta.analyst_setup_v1);
  const setup = langOverride(url, saved);
  const holdings = (await storedHoldings(user.id)) ?? [];
  if (!holdings.length) return emptySummary(setup, setupSaved, Date.now());
  const memKey = `dev:${user.id}:${setup.language}`;
  return once(`${dev ? "dev" : "m"}:${user.id}:${setup.language}:${holdingsSignature(holdings)}:${writer(url) ? 1 : 0}`, async () => {
    const record = dev ? (memoryRecords.get(memKey) ?? null) : recordOf(meta.today_summary_v1);
    const r = await buildPortfolioSummary({ pool: db(), holdings, setup, setupSaved, theses: thesesOf(meta), record, writer: writer(url), nowMs: Date.now(), who: dev ? `dev:${user.id}` : user.id, signal: AbortSignal.timeout(50_000) });
    noteUsage(dev ? `dev:${user.id}:${setup.language}` : user.id, r);
    if (r.changed && r.record) {
      if (dev) memoryRecords.set(memKey, r.record);
      else {
        const { error } = await getSupabaseAdmin().auth.admin.updateUserById(user.id, { user_metadata: { today_summary_v1: r.record } });
        if (error) console.warn("[today-summary] record not saved", error.message);
      }
    }
    return r.summary;
  });
}

export async function GET(request: Request) {
  const limit = rateLimit(`today-summary:${clientIp(request)}`, { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const url = new URL(request.url);
  try {
    if (DEV && url.searchParams.get("usage") === "1") return NextResponse.json({ calls: devUsage() }, { headers: NO_STORE });
    const devUser = DEV ? url.searchParams.get("user") : null;
    if (devUser) {
      if (!/^[0-9a-f-]{36}$/i.test(devUser)) return NextResponse.json({ error: "Bad member id." }, { status: 400, headers: NO_STORE });
      const { data, error } = await getSupabaseAdmin().auth.admin.getUserById(devUser);
      if (error || !data.user) return NextResponse.json({ error: "No such member." }, { status: 404, headers: NO_STORE });
      if (chipsMode(url)) return NextResponse.json({ chips: await memberChips(data.user, url) }, { headers: NO_STORE });
      return NextResponse.json({ summary: await forMember(data.user, url, true) }, { headers: NO_STORE });
    }
    const user = await userFromAccessToken(bearerToken(request)).catch(() => null);
    if (!user) return NextResponse.json({ error: "Sign in to see your summary." }, { status: 401, headers: NO_STORE });
    if (chipsMode(url)) return NextResponse.json({ chips: await memberChips(user, url) }, { headers: NO_STORE });
    return NextResponse.json({ summary: await forMember(user, url, false) }, { headers: NO_STORE });
  } catch (err) {
    await logSystemError("api/today/summary", err, { route: "/api/today/summary" });
    return NextResponse.json({ error: "The summary is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}

/** The preview's holdings from the body: tickers, kinds, values and currencies only. */
function cleanHoldings(raw: unknown): SummaryHolding[] {
  if (!Array.isArray(raw)) return [];
  const out: SummaryHolding[] = [];
  for (const h of raw.slice(0, MAX_HOLDINGS)) {
    if (!h || typeof h !== "object") continue;
    const x = h as Record<string, unknown>;
    const ticker = typeof x.ticker === "string" ? x.ticker.trim().toUpperCase() : "";
    const value = typeof x.value === "number" && Number.isFinite(x.value) ? Math.abs(x.value) : 0;
    const kind = typeof x.kind === "string" && ["stock", "etf", "fund", "adr"].includes(x.kind) ? x.kind : null;
    const currency = typeof x.currency === "string" && /^[A-Z]{3}$/.test(x.currency) ? x.currency : "USD";
    if (!TICKER_PATTERN.test(ticker) || !kind || !(value > 0) || value > 1e10) continue;
    out.push({ ticker, kind, value, currency, name: typeof x.name === "string" ? x.name.slice(0, 80) : null });
  }
  return out;
}

export async function POST(request: Request) {
  const limit = rateLimit(`today-summary-preview:${clientIp(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const url = new URL(request.url);
  try {
    const text = await request.text();
    if (text.length > 64 * 1024) return NextResponse.json({ error: "Too large." }, { status: 413, headers: NO_STORE });
    const body = (JSON.parse(text || "{}") ?? {}) as { holdings?: unknown; setup?: unknown };
    const { setup: base, saved } = setupOf(body.setup ?? null);
    const setup = langOverride(url, base);
    const holdings = cleanHoldings(body.holdings);
    if (chipsMode(url)) return NextResponse.json({ chips: await chipsFor(holdings, setup, saved, undefined, "preview") }, { headers: NO_STORE });
    if (!holdings.length) return NextResponse.json({ summary: emptySummary(setup, saved, Date.now()) }, { headers: NO_STORE });
    const sig = holdingsSignature(holdings);
    const memKey = `preview:${setup.language}:${setup.currency}:${setup.benchmark}`;
    const summary = await once(`p:${sig}:${setup.language}:${setup.currency}:${setup.benchmark}:${writer(url) ? 1 : 0}`, async () => {
      const r = await buildPortfolioSummary({ pool: db(), holdings, setup, setupSaved: saved, record: memoryRecords.get(memKey) ?? null, writer: DEV ? writer(url) : null, nowMs: Date.now(), who: "preview", signal: AbortSignal.timeout(50_000) });
      noteUsage(`preview:${setup.language}`, r);
      if (r.changed && r.record) memoryRecords.set(memKey, r.record);
      return r.summary;
    });
    return NextResponse.json({ summary }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof SyntaxError) return NextResponse.json({ error: "Bad body." }, { status: 400, headers: NO_STORE });
    await logSystemError("api/today/summary", err, { route: "/api/today/summary POST" });
    return NextResponse.json({ error: "The summary is unavailable right now." }, { status: 503, headers: NO_STORE });
  }
}
