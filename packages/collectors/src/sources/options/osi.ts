/** OPRA symbols (OSI) and contract definitions read from quote records. Pure. */

import type { OptionDefinition } from "../../shared/databento.ts";

export type OsiParts = { root: string; expiration: string; right: "C" | "P"; strike: number };

/**
 * An OCC option symbol, root padded to 6 ("KLAC  261120C00150000"), or the
 * compact form without padding. Null when it does not parse.
 */
export function parseOsi(symbol: string): OsiParts | null {
  const m = /^([A-Z0-9.]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol.trim());
  if (!m) return null;
  const yy = Number(m[2]);
  const mm = Number(m[3]);
  const dd = Number(m[4]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const strike = Number(m[6]) / 1000;
  if (!(strike > 0)) return null;
  return { root: m[1]!, expiration: `${2000 + yy}-${m[3]}-${m[4]}`, right: m[5] as "C" | "P", strike };
}

/**
 * Definitions from the snapshot records themselves: one per instrument id
 * whose OSI root is the ticker (adjusted contracts, e.g. "KLAC1", are left
 * out: their deliverable is not 100 shares). Multiplier 100.
 */
export function definitionsFromRecords(records: ReadonlyArray<Record<string, unknown>>, ticker: string): OptionDefinition[] {
  const out = new Map<number, OptionDefinition>();
  const root = osiRoot(ticker);
  for (const r of records) {
    const sym = String(r.symbol ?? "");
    const hd = (r.hd as Record<string, unknown> | undefined) ?? r;
    const id = Number(hd.instrument_id);
    if (!Number.isFinite(id) || out.has(id)) continue;
    const p = parseOsi(sym);
    if (!p || p.root !== root) continue;
    out.set(id, {
      instrumentId: id,
      rawSymbol: sym,
      underlying: ticker,
      right: p.right,
      strike: p.strike,
      expirationMs: Date.parse(`${p.expiration}T00:00:00Z`),
      expiration: p.expiration,
      multiplier: 100,
    });
  }
  return [...out.values()];
}

/** OSI root of a ticker (class shares use no dot in OSI roots, e.g. BRK.B -> BRKB). */
export function osiRoot(ticker: string): string {
  return ticker.replace(/[.-]/g, "");
}

/** Records grouped by OSI root (one multi-parent request split per name). */
export function recordsByRoot(records: ReadonlyArray<Record<string, unknown>>): Map<string, Array<Record<string, unknown>>> {
  const out = new Map<string, Array<Record<string, unknown>>>();
  for (const r of records) {
    const p = parseOsi(String(r.symbol ?? ""));
    if (!p) continue;
    const l = out.get(p.root);
    if (l) l.push(r);
    else out.set(p.root, [r]);
  }
  return out;
}
