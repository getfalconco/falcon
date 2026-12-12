"use client";

import { useEffect, useState } from "react";

/** Sectors already asked for this page visit (null: unknown). */
const known = new Map<string, string | null>();

/**
 * A company's sector from GET /api/company (its SEC SIC code mapped to a
 * GICS-like sector): `undefined` while it loads, `null` when unknown or on
 * any error.
 */
export function useCompanySector(ticker: string): string | null | undefined {
  const [sector, setSector] = useState<string | null | undefined>(() => known.get(ticker));
  useEffect(() => {
    if (known.has(ticker)) {
      setSector(known.get(ticker));
      return;
    }
    setSector(undefined);
    const controller = new AbortController();
    fetch(`/api/company?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal })
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { sector?: unknown }) : null;
        const value = typeof body?.sector === "string" && body.sector ? body.sector : null;
        if (res.ok) known.set(ticker, value);
        if (!controller.signal.aborted) setSector(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSector(null);
      });
    return () => controller.abort();
  }, [ticker]);
  return sector;
}
