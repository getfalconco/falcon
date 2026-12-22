/**
 * The freeze check: the model id, prompt file hashes and config hash the
 * jobs are running with, against the values committed in the
 * pre-registration. Pure except readPrereg / hashFile (server only).
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FreezeValues } from "./types";

export type FreezeItem = { key: string; label: string; committed: string | null; running: string | null; ok: boolean };
export type FreezeResult = { ok: boolean; items: FreezeItem[]; mismatches: FreezeItem[] };

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** JSON with sorted keys, so the same config always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function configHash(config: unknown): string {
  return sha256(canonicalJson(config));
}

/** sha256 of a text file with line endings normalized to LF (a Windows checkout hashes the same). */
export function hashFile(file: string): string | null {
  try {
    return sha256(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
  } catch {
    return null;
  }
}

/** Compare both sides item by item; a value present on one side only is a mismatch. */
export function compareFreeze(committed: FreezeValues | null, running: FreezeValues | null): FreezeResult {
  const items: FreezeItem[] = [];
  const add = (key: string, label: string, a: string | null | undefined, b: string | null | undefined) =>
    items.push({ key, label, committed: a ?? null, running: b ?? null, ok: a != null && b != null && a === b });
  add("model", "Model id", committed?.modelId, running?.modelId);
  const files = [...new Set([...Object.keys(committed?.promptHashes ?? {}), ...Object.keys(running?.promptHashes ?? {})])].sort();
  for (const f of files) add(`prompt:${f}`, `Prompt ${f}`, committed?.promptHashes[f], running?.promptHashes[f]);
  add("config", "Config hash", committed?.configHash, running?.configHash);
  const mismatches = items.filter((i) => !i.ok);
  return { ok: mismatches.length === 0, items, mismatches };
}

/**
 * The pre-registration file's frozen values. Expected shape (proposed, see
 * research/kestrel-ops/EXISTING.md):
 *   { "modelId": "...", "prompts": [{ "path": "...", "sha256": "..." }], "config": { ... } }
 * configHash is the sha256 of the canonical JSON of `config`. Null when the
 * file is missing or has no such fields.
 */
export function readPrereg(file: string): { values: FreezeValues; config: Record<string, unknown> } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { modelId?: unknown; prompts?: unknown; config?: unknown };
    if (typeof raw.modelId !== "string" || !Array.isArray(raw.prompts) || !raw.config || typeof raw.config !== "object") return null;
    const promptHashes: Record<string, string> = {};
    for (const p of raw.prompts as { path?: unknown; sha256?: unknown }[]) {
      if (typeof p.path === "string" && typeof p.sha256 === "string") promptHashes[p.path] = p.sha256;
    }
    return { values: { modelId: raw.modelId, promptHashes, configHash: configHash(raw.config) }, config: raw.config as Record<string, unknown> };
  } catch {
    return null;
  }
}

/** The repo root as seen from the website's working directory (apps/web under next dev). */
export function repoRoot(): string {
  return path.resolve(process.cwd(), "..", "..");
}
