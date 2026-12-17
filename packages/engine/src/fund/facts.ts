/**
 * Numbers in agent text. Agents never write a figure themselves: code hands
 * each agent a numbered list of facts (value, unit, source, time) and the
 * agent cites one as {F3}. renderFacts puts the computed value in its place.
 * Pure, shared with the website.
 */

import type { Fact } from "./types.ts";

export class FactBook {
  readonly facts: Fact[] = [];
  private byKey = new Map<string, Fact>();

  constructor(private readonly prefix = "F") {}

  /** Adds a fact (or returns the same one when label, value and source repeat) and its id. */
  add(label: string, value: number | string, unit: Fact["unit"], source: string, asOf: string): string {
    const key = `${label}|${value}|${unit}|${source}`;
    const seen = this.byKey.get(key);
    if (seen) return seen.id;
    const f: Fact = { id: `${this.prefix}${this.facts.length + 1}`, label, value, unit, source, asOf };
    this.facts.push(f);
    this.byKey.set(key, f);
    return f.id;
  }

  /** Adds only finite numbers (and non-empty text); null otherwise. */
  maybe(label: string, value: number | string | null | undefined, unit: Fact["unit"], source: string, asOf: string): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    if (typeof value === "string" && !value) return null;
    return this.add(label, value, unit, source, asOf);
  }

  get(id: string): Fact | undefined {
    return this.facts.find((f) => f.id === id);
  }
}

const group = (n: number, digits: number) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A fact's value as text. Pure. */
export function formatFact(f: Pick<Fact, "value" | "unit">): string {
  const v = f.value;
  if (typeof v === "string") return v;
  switch (f.unit) {
    case "usd": {
      const abs = Math.abs(v);
      // Large amounts compact ($2.01B, $34.4B, $502.6M); the fund's own value and cash stay exact up to $10M.
      const s = abs >= 1e9 ? `${group(abs / 1e9, abs >= 1e10 ? 1 : 2)}B` : abs >= 1e7 ? `${group(abs / 1e6, 1)}M` : abs >= 100_000 ? group(abs, 0) : group(abs, 2);
      return `${v < 0 ? "-" : ""}$${s}`;
    }
    case "pct":
      return `${group(v * 100, Math.abs(v) >= 0.1 ? 1 : 2)}%`;
    case "ret":
      return `${v > 0 ? "+" : v < 0 ? "-" : ""}${group(Math.abs(v) * 100, 2)}%`;
    case "pp":
      return `${v > 0 ? "+" : v < 0 ? "-" : ""}${group(Math.abs(v) * 100, 2)} pp`;
    case "bps":
      return `${group(v, 1)} bps`;
    case "x":
      return `${group(v, 2)}x`;
    case "shares":
      return group(v, 0);
    case "count":
      return group(v, 0);
    case "level":
      return group(v, Math.abs(v) >= 1000 ? 0 : 2);
    default:
      return String(v);
  }
}

export const FACT_TOKEN = /\{(F\d+)\}/g;

/** Replaces {F3} with the fact's value; unknown ids are listed and shown as "[missing fact]". Pure. */
export function renderFacts(text: string, facts: readonly Fact[]): { text: string; unknown: string[] } {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const unknown: string[] = [];
  const out = text.replace(FACT_TOKEN, (_m, id: string) => {
    const f = byId.get(id);
    if (!f) {
      unknown.push(id);
      return "[missing fact]";
    }
    return formatFact(f);
  });
  return { text: out, unknown };
}

/** The fact ids a text cites. Pure. */
export function citedFacts(text: string): string[] {
  return [...new Set([...text.matchAll(FACT_TOKEN)].map((m) => m[1]!))];
}

/** Facts as the lines an agent reads: `F3  label: value (source, as of time)`. Pure. */
export function factLines(facts: readonly Fact[]): string {
  return facts.map((f) => `${f.id}  ${f.label}: ${formatFact(f)} (${f.source}, as of ${f.asOf})`).join("\n");
}
