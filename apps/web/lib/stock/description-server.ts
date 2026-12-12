import { stockEdgar, submissions } from "./edgar-server";
import { ANNUAL_FORMS, ANNUAL_READ_BYTES, businessDescription } from "./tenk";

/**
 * The stock page's description paragraph (GET /api/stock/[symbol]/description):
 * the opening of the business section of the company's latest 10-K or 20-F
 * on EDGAR (public domain), verbatim (lib/stock/tenk.ts). Two EDGAR reads for
 * a ticker not seen yet: its submissions record (shared with the Info facts)
 * and the report's main document (up to 3 MB). Held in memory for 30 days;
 * no annual report (a new listing, a fund) for a day; a failed read for 10
 * minutes. A parse failure is logged and hides the paragraph.
 */

export type StockDescription = {
  ticker: string;
  /** Verbatim text, null when there is none to show. */
  text: string | null;
  /** "10-K" or "20-F". */
  form: string | null;
  /** Filing date, YYYY-MM-DD. */
  filedAt: string | null;
  /** The report's main document on sec.gov. */
  url: string | null;
  /** "ok", "none" (no annual report on file), "unparsed", "error". */
  status: "ok" | "none" | "unparsed" | "error";
};

const TTL_MS: Record<StockDescription["status"], number> = { ok: 30 * 86_400_000, unparsed: 86_400_000, none: 86_400_000, error: 10 * 60_000 };
const cache = new Map<string, { at: number; value: StockDescription }>();
const inflight = new Map<string, Promise<StockDescription>>();

type Recent = { form?: string[]; accessionNumber?: string[]; filingDate?: string[]; primaryDocument?: string[] };

async function read(ticker: string): Promise<StockDescription> {
  const empty = (status: StockDescription["status"], extra: Partial<StockDescription> = {}): StockDescription => ({ ticker, text: null, form: null, filedAt: null, url: null, status, ...extra });
  try {
    const sub = await submissions(ticker);
    if (!sub) return empty("none");
    const recent = ((sub.data.filings as { recent?: Recent } | undefined)?.recent ?? {}) as Recent;
    const i = (recent.form ?? []).findIndex((f) => (ANNUAL_FORMS as readonly string[]).includes(f));
    const accession = recent.accessionNumber?.[i];
    const doc = recent.primaryDocument?.[i];
    if (i < 0 || !accession || !doc || !/^[\w.\-]+$/.test(doc)) return empty("none");
    const form = recent.form![i]!;
    const filedAt = recent.filingDate?.[i] ?? null;
    const url = `https://www.sec.gov/Archives/edgar/data/${Number(sub.cik)}/${accession.replace(/-/g, "")}/${doc}`;
    const res = await stockEdgar.get(url, ANNUAL_READ_BYTES, 25_000);
    if (res.status !== 200) return empty("error");
    const text = businessDescription(res.text, form);
    if (!text) {
      console.warn(`[stock-description] no business paragraph found for ${ticker} in ${form} ${url}`);
      return empty("unparsed", { form, filedAt, url });
    }
    return { ticker, text, form, filedAt, url, status: "ok" };
  } catch (err) {
    console.warn(`[stock-description] ${ticker}: ${err instanceof Error ? err.message : String(err)}`);
    return empty("error");
  }
}

/** The description for a ticker. Never throws. */
export async function getStockDescription(ticker: string): Promise<StockDescription> {
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < TTL_MS[hit.value.status]) return hit.value;
  let p = inflight.get(ticker);
  if (!p) {
    p = read(ticker).then((value) => {
      cache.set(ticker, { at: Date.now(), value });
      if (cache.size > 2000) cache.delete(cache.keys().next().value!);
      return value;
    });
    inflight.set(ticker, p);
    p.finally(() => inflight.delete(ticker)).catch(() => undefined);
  }
  return p;
}
