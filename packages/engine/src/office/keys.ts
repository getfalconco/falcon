/**
 * Ids, the office's day and the job dedupe key. Pure (randomness only in
 * newId).
 */

import { createHash, randomBytes } from "node:crypto";
import { nyDay } from "../fund/schedule.ts";
import type { JobLayer, Queue } from "./types.ts";

export { nyDay } from "../fund/schedule.ts";

/** A record id: `od_20261219_9f1c2a7b3e` (prefix, New York date, 10 hex). */
export function newId(prefix: "od" | "or" | "tt" | "rd", atMs = Date.now()): string {
  return `${prefix}_${nyDay(atMs).replace(/-/g, "")}_${randomBytes(5).toString("hex")}`;
}

/**
 * A question as the dedupe key compares it: Unicode-folded, lower case,
 * accents and punctuation dropped, spaces collapsed. "MP'yi derinlemesine
 * araştır!" and "mp yi derinlemesine arastir" match. Pure.
 */
export function normalizeQuestion(q: string | null | undefined): string {
  if (!q) return "";
  return q
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** The first 16 hex of the normalized question's SHA-256 ("" for no question). Pure. */
export function questionHash(q: string | null | undefined): string {
  const n = normalizeQuestion(q);
  return n ? createHash("sha256").update(n).digest("hex").slice(0, 16) : "";
}

/** Tickers as stored: trimmed, upper case, unique, sorted. Pure. */
export function cleanTickers(tickers: readonly (string | null | undefined)[] | null | undefined): string[] {
  return [...new Set((tickers ?? []).map((t) => (t ?? "").trim().toUpperCase()).filter((t) => /^[A-Z0-9.\-^=]{1,12}$/.test(t)))].sort();
}

export type DedupeParts = {
  queue: Queue;
  layer: JobLayer;
  userId?: string | null;
  tickers?: readonly string[];
  eventRef?: string | null;
  day: string;
  question?: string | null;
};

/**
 * The job dedupe key: queue, layer, tickers, event, day and question hash.
 * Per-member work (layer "user") carries the member's id. A member-started
 * job does not: the same question on the same ticker the same day is one
 * job, and every member who asks gets its document free. An alert job for a
 * story is keyed on the story alone, so the same news never opens a second
 * job. Pure.
 */
export function jobDedupeKey(p: DedupeParts): string {
  const who = p.layer === "user" ? `user:${p.userId ?? ""}` : p.layer;
  const alertOnce = p.queue === "alert" && Boolean(p.eventRef);
  return [p.queue, who, cleanTickers(p.tickers).join(",") || "-", p.eventRef?.trim() || "-", alertOnce ? "-" : p.day, questionHash(p.question) || "-"].join("|");
}
