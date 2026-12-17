/** Formatting for the fund page: money, percentages, New York times. */

import type { Fact } from "../../../../../packages/engine/src/fund/types.ts";
import { formatFact } from "../../../../../packages/engine/src/fund/facts.ts";

export const HEADING = "var(--font-libre-baskerville), Georgia, serif";
export const SANS = "var(--font-inter), sans-serif";
export const MONO = "var(--font-geist-mono), monospace";

export function money(v: number, digits = 0): string {
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${v < 0 ? "-" : ""}$${s}`;
}

export function price(v: number | null | undefined): string {
  return v === null || v === undefined ? "n/a" : money(v, 2);
}

/** Signed percent of a fraction. */
export function signedPct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  const s = Math.abs(v * 100).toFixed(digits);
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${s}%`;
}

export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return `${(v * 100).toFixed(digits)}%`;
}

export function points(v: number): string {
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v * 100).toFixed(2)} pts`;
}

export function usd4(v: number): string {
  return v >= 1 ? money(v, 2) : `$${v.toFixed(4)}`;
}

const NY = "America/New_York";

/** "10:42" New York time. */
export function nyTime(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined) return "";
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: NY, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "Dec 17, 10:42" New York time. */
export function nyDateTime(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined) return "";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-US", { timeZone: NY, month: "short", day: "numeric" })}, ${nyTime(iso)}`;
}

/** "Thu, Dec 17" for a New York date (YYYY-MM-DD). */
export function dayLabel(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** A figure as the page shows it. Market values stored before 2026-12-17 evening were plain levels labeled "US$ billions" (34.40); they show as dollars ($34.4B). Pure. */
export function factValue(f: Fact): string {
  if (f.unit === "level" && typeof f.value === "number") {
    if (/US\$ billions/i.test(f.label)) return compactUsd(f.value * 1e9);
    if (/US\$ millions/i.test(f.label)) return compactUsd(f.value * 1e6);
  }
  return formatFact(f);
}

export function titleCase(s: string): string {
  return s
    .replace(/_/g, " ")
    .replace(/\b(fda|sec|ipo|m and a|eps|etf|nav|pm|ir)\b/gi, (w) => (w.toLowerCase() === "m and a" ? "M&A" : w.toUpperCase()))
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function modelLabel(model: string | null | undefined): string {
  if (!model) return "code only";
  const m = model.replace(/ \(mock\)$/, "");
  const map: Record<string, string> = { "claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-haiku-5-5": "Claude Haiku 5.5" };
  return map[m] ?? m;
}

/** Large dollar amounts as $502.6M, $2.01B, $34.4B (the engine's fact format); smaller ones exact. */
export function compactUsd(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(abs >= 1e10 ? 1 : 2)}B`;
  if (abs >= 1e7) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return money(v, abs >= 100_000 ? 0 : 2);
}

/**
 * Stored agent text written before the compact money format (2026-12-17
 * evening) shows "$502,580,364", "$2.01 billion" or "34.40 US$ billions", and
 * a market value written from a bare figure ("market value was 34.40", the
 * figure in US$ billions); this shows them as $502.6M, $2.01B and $34.4B.
 * Applied at render time to every agent text on the page (idea notes, tests,
 * proposals, reviews, letters, reports, messages, runs); stored history is
 * never rewritten. Text inside double quotes is a verbatim source quote and is
 * left exactly as written. Pure.
 */
export function tidyMoney(text: string): string {
  return text
    .split(/("[^"]*")/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\b(\d+(?:\.\d+)?)\s*US\$\s*billions?\b/g, (_, n: string) => compactUsd(Number(n) * 1e9))
            .replace(/\$(\d+(?:\.\d+)?) billion\b/g, (_, n: string) => compactUsd(Number(n) * 1e9))
            .replace(/\$(\d+(?:\.\d+)?) million\b/g, (_, n: string) => compactUsd(Number(n) * 1e6))
            .replace(/\$(\d{1,3}(?:,\d{3})+)(\.\d+)?/g, (m: string, a: string) => {
              const v = Number(a.replace(/,/g, ""));
              return v >= 1e7 ? compactUsd(v) : m;
            })
            .replace(/\b(market (?:value|cap|capitalization))(,?\s+(?:was|is|of|at|near|around|about|stood at)\s+)(\d{1,4}\.\d{1,2})(?![\d.]|\s*(?:US\$|%|x\b|times\b|billion|million|B\b|M\b))/gi, (_, what: string, mid: string, n: string) => `${what}${mid}${compactUsd(Number(n) * 1e9)}`),
    )
    .join("");
}

/** The leading sentences of `text` that fit in `max` characters, never cut mid-sentence unless the first sentence alone is longer. Pure. */
export function clipSentences(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  // A sentence ends at . ! or ? followed by a space, so "1.83" or "U.S." stay inside their sentence.
  const sentences = one.split(/(?<=[.!?])\s+/).map((x) => `${x} `);
  let out = "";
  for (const s of sentences) {
    if ((out + s).length > max) break;
    out += s;
  }
  if (out.trim()) return out.trim();
  const cut = one.lastIndexOf(" ", max);
  return `${one.slice(0, cut > 0 ? cut : max)}...`;
}

/** Who sent or received a message: an agent, a department, everyone, or the Scheduler (system messages; stored as "desk" before 2026-12-17 evening). */
export function partyName(view: { agents: readonly { id: string; name: string }[]; departments: readonly { id: string; name: string }[] }, id: string, lower = false): string {
  const known = view.agents.find((a) => a.id === id)?.name ?? view.departments.find((d) => d.id === id)?.name;
  if (known) return known;
  if (id === "all") return lower ? "everyone" : "Everyone";
  if (id === "desk" || id === "scheduler") return "Scheduler";
  return id;
}
