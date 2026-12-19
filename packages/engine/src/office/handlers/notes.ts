/**
 * What the member-facing handlers share (B4: the thesis watcher, the morning
 * note and alerts, apps/web/lib/office/README.md): the member's note
 * settings from their account (analyst_setup_v1, else notifications_v1, else
 * the wizard's defaults), time zone arithmetic for the delivery time and
 * quiet hours, the holders of a ticker, and the copy checks on text a model
 * wrote for one member. The settings are read here by member id, from the
 * database (the service role), never from a request.
 */

import { copyProblems } from "../../fund/copy.ts";
import { FACT_TOKEN } from "../../fund/facts.ts";
import type { Fact } from "../../fund/types.ts";
import type { Db } from "../db.ts";

/* ------------------------------------------------------------------ settings */

export type NoteLang = "en" | "tr";
export type NoteChannel = "app" | "email" | "push";
/** The wizard's alert levels (AnalystSetup.tsx): only critical, important, everything. */
export type MemberAlertLevel = "critical" | "important" | "everything";

export type NoteSettings = {
  /** False when the member never saved a setup (the defaults below are in use). */
  saved: boolean;
  language: NoteLang;
  length: "short" | "detailed";
  /** "earnings", "filings", "macro", "options", "supply_chain", "alt_data". */
  topics: string[];
  explainTerms: boolean;
  /** "HH:mm" in `timeZone`. */
  morningNote: string;
  timeZone: string;
  channels: NoteChannel[];
  alerts: MemberAlertLevel;
  quietFrom: string;
  quietTo: string;
};

export const ALL_TOPICS = ["earnings", "filings", "macro", "options", "supply_chain", "alt_data"] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const NY = "America/New_York";

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function validZone(z: unknown): string | null {
  if (typeof z !== "string" || !z) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return z;
  } catch {
    return null;
  }
}

/**
 * The member's note settings from their user_metadata: the wizard's
 * analyst_setup_v1 first, then notifications_v1 (Settings > Notifications
 * before a setup), then the wizard's defaults (08:30 New York, app only,
 * important alerts, quiet 23:00 to 08:00, English, short, every topic). Pure.
 */
export function noteSettingsOf(meta: unknown): NoteSettings {
  const m = rec(meta) ?? {};
  const setup = rec(m.analyst_setup_v1);
  const notes = rec(setup?.notes) ?? rec(m.notifications_v1) ?? {};
  const watching = rec(setup?.watching) ?? {};
  const quiet = rec(notes.quietHours) ?? {};
  const time = (v: unknown, d: string) => (typeof v === "string" && TIME.test(v) ? v : d);
  const zone = validZone(notes.timeZone) ?? NY;
  const hasTime = TIME.test(String(notes.morningNote ?? ""));
  const topics = Array.isArray(watching.topics) ? watching.topics.filter((t): t is string => typeof t === "string" && (ALL_TOPICS as readonly string[]).includes(t)) : [...ALL_TOPICS];
  const channels = Array.isArray(notes.channels) ? (["app", "email", "push"] as const).filter((c) => (notes.channels as unknown[]).includes(c)) : (["app"] as NoteChannel[]);
  return {
    saved: Boolean(setup),
    language: notes.language === "tr" ? "tr" : "en",
    length: notes.length === "detailed" ? "detailed" : "short",
    topics,
    explainTerms: watching.explainTerms === true,
    // Without a saved time: 08:30 in New York, an hour before the open (the wizard's default).
    morningNote: hasTime ? String(notes.morningNote) : "08:30",
    timeZone: hasTime ? zone : NY,
    channels: channels.length ? [...channels] : ["app"],
    alerts: notes.alerts === "critical" || notes.alerts === "everything" ? notes.alerts : "important",
    quietFrom: time(quiet.from, "23:00"),
    quietTo: time(quiet.to, "08:00"),
  };
}

/** The member's account metadata (service role read; null when the account is gone). */
export async function memberMeta(db: Db, userId: string): Promise<Record<string, unknown> | null> {
  const r = await db.query<{ meta: Record<string, unknown> | null }>("select raw_user_meta_data as meta from auth.users where id = $1", [userId]);
  return r.rows[0] ? (r.rows[0].meta ?? {}) : null;
}

/* ------------------------------------------------------------------ time */

function wall(t: number, zone: string): { y: number; m: number; d: number; h: number; min: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") % 24, min: get("minute") };
}

/** How far a zone's wall clock is ahead of UTC at an instant, ms. Pure. */
function offset(t: number, zone: string): number {
  const w = wall(t, zone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min) - Math.floor(t / 60_000) * 60_000;
}

/** The member's local date at an instant: "2026-12-19". Pure. */
export function localDay(t: number, zone: string): string {
  const w = wall(t, zone);
  return `${w.y}-${String(w.m).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
}

/** The instant a wall clock time ("08:30") falls on a local date in a zone (daylight saving from Intl). Pure. */
export function zonedInstant(day: string, hhmm: string, zone: string): number {
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - offset(guess, zone);
  t = guess - offset(t, zone);
  return t;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** Whether an instant is inside the member's quiet hours (a window may cross midnight; from = to means none). Pure. */
export function inQuietHours(t: number, s: Pick<NoteSettings, "quietFrom" | "quietTo" | "timeZone">): boolean {
  const from = minutes(s.quietFrom);
  const to = minutes(s.quietTo);
  if (from === to) return false;
  const w = wall(t, s.timeZone);
  const now = w.h * 60 + w.min;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * When today's morning note appears: the member's chosen time on their local
 * date, or now when that time has passed (a late run is not held a day). Pure.
 */
export function morningDeliverAt(nowMs: number, s: Pick<NoteSettings, "morningNote" | "timeZone">): string {
  const at = zonedInstant(localDay(nowMs, s.timeZone), s.morningNote, s.timeZone);
  return new Date(Math.max(at, nowMs)).toISOString();
}

/* ------------------------------------------------------------------ alerts */

const LEVEL_RANK = { info: 0, important: 1, critical: 2 } as const;
export type StoryLevel = keyof typeof LEVEL_RANK;

/** Whether a story judged at `level` reaches a member at their alert setting. Pure. */
export function alertReaches(level: StoryLevel, setting: MemberAlertLevel): boolean {
  const min = setting === "critical" ? 2 : setting === "important" ? 1 : 0;
  return LEVEL_RANK[level] >= min;
}

/** Members holding any of the tickers (portfolio_positions), one row per member and ticker. */
export async function holdersOf(db: Db, tickers: readonly string[]): Promise<{ userId: string; ticker: string }[]> {
  if (!tickers.length) return [];
  const r = await db.query<{ user_id: string; ticker: string }>(
    "select distinct user_id::text as user_id, upper(coalesce(ticker, symbol)) as ticker from public.portfolio_positions where upper(coalesce(ticker, symbol)) = any($1::text[])",
    [tickers.map((t) => t.toUpperCase())],
  );
  return r.rows.map((x) => ({ userId: x.user_id, ticker: x.ticker }));
}

/* ------------------------------------------------------------------ copy checks */

/** Advice wording on the member's real portfolio (the same words as the first look's check, lib/first-look/write.ts). */
export const ADVICE =
  /\b(buy|sell|trim|accumulate|rebalance|diversify|take profits?|lock in|price target|upside|downside|bullish|bearish|undervalued|overvalued|recommend\w*|you should|we suggest|consider (selling|buying|trimming|adding|reducing)|add (to|more)|reduce (your|the) (position|stake|exposure))\b/i;
export const ADVICE_TR = /\b(al(ın|ınız)?|sat(ın|ınız)?|satmalısın|almalısın|azalt(ın|malısın)?|kar al|hedef fiyat|tavsiye)\b/i;

/** The figures in a text (fact tokens left out). Pure. */
export function digitsIn(text: string): string[] {
  return [...text.replace(FACT_TOKEN, " ").matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => m[0]);
}

/**
 * What is wrong with a line Falcon wrote for one member: copy rules, advice
 * words, and any figure not cited as a fact ({F3}) and not found in
 * `ownWords` (the member's own text, for a rule they stated). Pure.
 */
export function memberTextProblems(text: string, o: { facts?: readonly Fact[]; ownWords?: string; lang?: NoteLang; allowAdvice?: boolean } = {}): string[] {
  const out: string[] = [];
  if (!text.trim()) return ["empty"];
  out.push(...copyProblems(text));
  if (/[·•]/.test(text)) out.push("middle dot");
  if (!o.allowAdvice) {
    const a = text.match(ADVICE) ?? (o.lang === "tr" ? text.match(ADVICE_TR) : null);
    if (a) out.push(`advice wording ("${a[0]}")`);
  }
  const own = new Set(digitsIn(o.ownWords ?? ""));
  const loose = digitsIn(text).filter((d) => !own.has(d));
  if (loose.length) out.push(`figures not from the facts or the member's words: ${loose.slice(0, 5).join(", ")}`);
  const ids = new Set((o.facts ?? []).map((f) => f.id));
  const unknown = [...text.matchAll(FACT_TOKEN)].map((m) => m[1]!).filter((id) => !ids.has(id));
  if (unknown.length) out.push(`facts that do not exist: ${unknown.join(", ")}`);
  return out;
}
