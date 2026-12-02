/**
 * TSA checkpoint travel numbers (https://www.tsa.gov/travel/passenger-volumes):
 * people screened at TSA checkpoints each day. The page holds the current
 * year to date, newest first; past years are at /travel/passenger-volumes/2025
 * and so on, oldest first. Public domain US government data. One request per
 * page, with a descriptive user agent.
 */

export const TSA_URL = "https://www.tsa.gov/travel/passenger-volumes";
export const TSA_USER_AGENT = "Falcon data refresh (getfalcon.co)";

export type TsaRow = { day: string; travelers: number };

/** The current year's page, or a past year's. Pure. */
export const tsaUrl = (year?: number) => (year ? `${TSA_URL}/${year}` : TSA_URL);

/**
 * The table's rows: a date cell (M/D/YYYY) and the number after it
 * (2,209,122). Sorted oldest first, one row per day. Pure.
 */
export function parseTsa(html: string): TsaRow[] {
  const byDay = new Map<string, number>();
  const row = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m: RegExpExecArray | null;
  while ((m = row.exec(html))) {
    const cells = [...m[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]!.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim());
    if (cells.length < 2) continue;
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cells[0]!);
    const n = cells[1]!.replace(/,/g, "");
    if (!d || !/^\d+$/.test(n)) continue;
    const day = `${d[3]}-${d[1]!.padStart(2, "0")}-${d[2]!.padStart(2, "0")}`;
    if (Number.isNaN(Date.parse(`${day}T00:00:00Z`))) continue;
    byDay.set(day, Number(n));
  }
  return [...byDay].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, travelers]) => ({ day, travelers }));
}

export async function fetchTsa(year?: number, opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<TsaRow[]> {
  const f = opts.fetchImpl ?? fetch;
  let last: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 3000 * attempt));
    try {
      const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000);
      const res = await f(tsaUrl(year), { headers: { "user-agent": TSA_USER_AGENT, accept: "text/html" }, signal });
      if (!res.ok) {
        last = new Error(`TSA HTTP ${res.status} for ${tsaUrl(year)}`);
        if (res.status !== 429 && res.status < 500) break;
        continue;
      }
      const rows = parseTsa(await res.text());
      if (!rows.length) throw new Error(`TSA page ${tsaUrl(year)} had no table rows`);
      return rows;
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error("TSA request failed");
}
