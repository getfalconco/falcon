/** When a company told its results, how much its share moved then, and Falcon's locked forecast. The days are SEC's, the moves and the forecast come from prices. */
import type { Query } from "@/lib/falcon/db";
import { closeOf, comparable, known, lastClose } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";

export type Release = { at: number; url: string };
export const SHOWN = 8;

/** The last releases, the newest first: every filing of item 2.02, those for the same trading day once. */
export function releasesOf(pack: Pick<FilesPack, "recorded" | "filing" | "closes">, place: number, count = SHOWN): Release[] {
  const found: Release[] = [];
  const days = new Set<number>();
  for (let n = pack.recorded.length - 1; n >= 0 && found.length < count; n--) {
    const { type, company, at } = pack.recorded[n];
    if (company !== place || type !== "earnings" || days.has(lastClose(pack as FilesPack, at))) continue;
    days.add(lastClose(pack as FilesPack, at));
    const { url } = pack.filing(n);
    if (url) found.push({ at, url });
  }
  return found;
}

/** `move`: null when it is not known. */
export type Move = { day: string; move: number | null };
/**
 * From the last close before a release to the first one after it: what came before the open or during trading moved that
 * day, what came after the close the next one. The locked forecasts are measured in the same way. Null before that close is there.
 */
export function moveAfter(pack: FilesPack, place: number, at: number): Move | null {
  const day = lastClose(pack, at) + 1;
  if (day >= pack.days.length) return null;
  const [before, after] = day > 0 ? [closeOf(pack, place, day - 1), closeOf(pack, place, day)] : [NaN, NaN];
  return { day: pack.days[day], move: known(before) && known(after) && comparable(pack, place, day - 1, day) ? after / before - 1 : null };
}

/** The size of the move, up or down, as fractions. */
export type Forecast = { locked: string; middle: number; half: [number, number]; most: [number, number] };
type Payload = { forecast?: unknown; lo50?: unknown; hi50?: unknown; lo80?: unknown; hi80?: unknown };

/** The one that is locked for results still to come, or null. Whose release day has passed is over. */
export async function forecastFor(query: Query, cik: string, today: string): Promise<Forecast | null> {
  const [row] = await query<{ payload: Payload; day: string }>(
    `select payload, (locked_at at time zone 'America/New_York')::date::text as day from falcon.locks
     where kind = 'earnings_forecast' and cik = $1 and payload->>'report_date' >= $2 order by seq desc limit 1`,
    [cik, today],
  );
  if (!row) return null;
  const { forecast, lo50, hi50, lo80, hi80 } = row.payload;
  const all = [forecast, lo50, hi50, lo80, hi80];
  if (!all.every((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0)) return null;
  return { locked: row.day, middle: all[0] as number, half: [all[1], all[2]] as [number, number], most: [all[3], all[4]] as [number, number] };
}
/** What was tested when these forecasts began: `ACCURACY_NOTE` in packages/data-jobs/src/forecast.ts, in plain words. */
export const FORECAST_WARNING = "This forecast is barely tested: only on 77 results of December 2026. It says how large the move may be, never whether it goes up or down.";
