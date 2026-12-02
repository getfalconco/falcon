/**
 * The Power and travel page's refresh (GitHub Actions,
 * .github/workflows/power-passengers.yml): electricity demand per EIA-930
 * respondent (EIA API v2, power/eia.ts) and TSA checkpoint travel numbers
 * (power/tsa.ts).
 *
 *   daily   EIA's daily demand in Eastern-time days into public.power_daily,
 *           from --from on a respondent's first run, then its last 7 stored
 *           days again (EIA revises) and what is new.
 *   hourly  the last 35 days of hourly demand into public.power_hourly (the
 *           hourly panels), then the last 72 hours again and what is new.
 *   TSA     the current year's page every run, a past year's page while that
 *           year is not complete, into public.tsa_daily.
 *
 *   pnpm --filter @falcon/engine run power-passengers-refresh
 *   pnpm --filter @falcon/engine run power-passengers-refresh -- --json
 *
 *   --json [FILE]   write a local JSON cache instead of the database
 *                   (default packages/engine/.cache/power-passengers/data.json;
 *                   the website reads it in development when the tables are
 *                   missing)
 *   --from DAY      first day on a first run (default 2023-01-01)
 *   --only power|tsa
 *
 * The EIA API answers about 30 s a request: a first run is ~6 requests (4
 * daily pages, 2 hourly), later runs 2. Needs EIA_API_KEY (environment or
 * apps/web/.env.local) for the demand, DATABASE_URL unless --json. Exit 1
 * when a source failed.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "../env.ts";
import { ENGINE_ROOT } from "../http.ts";
import { fetchDaily, fetchHourly } from "../power/eia.ts";
import { HISTORY_FROM, RESPONDENTS, addHours, addUtcDays } from "../power/series.ts";
import { mergeHours, readState, upsertDaily, upsertHourly, upsertTsa, type LocalCache } from "../power/store.ts";
import { fetchTsa, type TsaRow } from "../power/tsa.ts";

export const LOCAL_CACHE = path.join(ENGINE_ROOT, ".cache", "power-passengers", "data.json");
const HOURLY_KEEP = 35 * 24;
const REREAD_HOURS = 72;
const REREAD_DAYS = 7;

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out[a.slice(2)] = next;
      i++;
    } else out[a.slice(2)] = true;
  }
  return out;
}

const daysInYear = (y: number) => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);
const redact = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").replace(/api_key=[^&\s]+/g, "api_key=***");
const minOf = (xs: (string | undefined)[], fallback: string) => (xs.some((x) => !x) ? fallback : (xs as string[]).sort()[0] ?? fallback);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jsonFile = args.json ? (typeof args.json === "string" ? path.resolve(args.json) : LOCAL_CACHE) : null;
  const from = typeof args.from === "string" ? args.from : HISTORY_FROM;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("--from is YYYY-MM-DD");
  const only = typeof args.only === "string" ? args.only : null;
  const started = Date.now();
  const nowHour = new Date().toISOString().slice(0, 13) + ":00:00Z";
  const today = nowHour.slice(0, 10);
  const thisYear = Number(today.slice(0, 4));

  let pool: pg.Pool | null = null;
  let cache: LocalCache | null = null;
  const lastDay = new Map<string, string>();
  const lastHour = new Map<string, string>();
  const tsaYears = new Map<number, number>();
  if (jsonFile) {
    try {
      cache = JSON.parse(fs.readFileSync(jsonFile, "utf8")) as LocalCache;
      cache.daily ??= {};
      cache.hourly ??= {};
      cache.tsa ??= [];
    } catch {
      cache = { generatedAt: "", daily: {}, hourly: {}, tsa: [] };
    }
    for (const [r, days] of Object.entries(cache.daily)) {
      const keys = Object.keys(days).sort();
      if (keys.length) lastDay.set(r, keys[keys.length - 1]!);
    }
    for (const [r, s] of Object.entries(cache.hourly)) if (s.mw.length) lastHour.set(r, addHours(s.from, s.mw.length - 1));
    for (const t of cache.tsa) tsaYears.set(Number(t.day.slice(0, 4)), (tsaYears.get(Number(t.day.slice(0, 4))) ?? 0) + 1);
  } else {
    const url = env("DATABASE_URL");
    if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local); use --json for a local cache");
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2 });
    const st = await readState(pool);
    for (const [k, v] of st.lastDay) lastDay.set(k, v);
    for (const [k, v] of st.lastHour) lastHour.set(k, v);
    for (const [k, v] of st.tsaYears) tsaYears.set(k, v);
  }

  const problems: string[] = [];
  let daysWritten = 0;
  let hoursWritten = 0;

  /* -------------------------------------------------------------- demand */
  if (only !== "tsa") {
    const key = env("EIA_API_KEY");
    if (!key) problems.push("EIA_API_KEY is not set: demand not refreshed (free key: https://www.eia.gov/opendata/register.php)");
    else {
      // One read for every respondent, from the earliest point any of them needs.
      const dayStart = minOf(
        RESPONDENTS.map((r) => (lastDay.has(r) ? addUtcDays(lastDay.get(r)!, -REREAD_DAYS) : undefined)),
        from,
      );
      const firstHour = addHours(nowHour, -(HOURLY_KEEP - 1));
      const hourStart = minOf(
        RESPONDENTS.map((r) => (lastHour.has(r) && lastHour.get(r)! > firstHour ? addHours(lastHour.get(r)!, -REREAD_HOURS) : undefined)),
        firstHour,
      );
      console.log(`power: daily from ${dayStart}, hourly from ${hourStart.slice(0, 13)} UTC`);
      const [daily, hourly] = await Promise.allSettled([
        fetchDaily(RESPONDENTS, dayStart, today, { key, timezone: "Eastern", concurrency: 4 }),
        fetchHourly(RESPONDENTS, hourStart.slice(0, 13), nowHour.slice(0, 13), { key, concurrency: 2 }),
      ]);
      if (daily.status === "fulfilled") {
        const rows = daily.value;
        if (pool) await upsertDaily(pool, rows);
        else if (cache) for (const r of rows) (cache.daily[r.respondent] ??= {})[r.day] = r.mwh;
        daysWritten = rows.length;
      } else problems.push(`EIA daily: ${redact(daily.reason instanceof Error ? daily.reason.message : String(daily.reason))}`);
      if (hourly.status === "fulfilled") {
        const rows = hourly.value;
        if (pool) await upsertHourly(pool, rows, HOURLY_KEEP);
        else if (cache) {
          const by = new Map<string, typeof rows>();
          for (const r of rows) {
            const list = by.get(r.respondent);
            if (list) list.push(r);
            else by.set(r.respondent, [r]);
          }
          for (const r of RESPONDENTS) {
            const s = mergeHours(cache.hourly[r], by.get(r) ?? [], HOURLY_KEEP);
            if (s) cache.hourly[r] = s;
          }
        }
        hoursWritten = rows.length;
      } else problems.push(`EIA hourly: ${redact(hourly.reason instanceof Error ? hourly.reason.message : String(hourly.reason))}`);
    }
  }

  /* --------------------------------------------------------------- TSA */
  let tsaWritten = 0;
  if (only !== "power") {
    const years: (number | undefined)[] = [undefined];
    for (let y = Number(from.slice(0, 4)); y < thisYear; y++) if ((tsaYears.get(y) ?? 0) < daysInYear(y)) years.push(y);
    for (const y of years) {
      try {
        const rows: TsaRow[] = (await fetchTsa(y)).filter((r) => r.day >= from);
        if (pool) await upsertTsa(pool, rows);
        else if (cache) {
          const map = new Map(cache.tsa.map((t) => [t.day, t.travelers]));
          for (const r of rows) map.set(r.day, r.travelers);
          cache.tsa = [...map].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, travelers]) => ({ day, travelers }));
        }
        tsaWritten += rows.length;
        console.log(`tsa: ${y ?? "current"} page, ${rows.length} days${rows.length ? ` (${rows[0]!.day} to ${rows[rows.length - 1]!.day})` : ""}`);
      } catch (err) {
        problems.push(`TSA ${y ?? "current"}: ${err instanceof Error ? err.message : String(err)}`);
      }
      // One page at a time, a pause between.
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  if (cache && jsonFile) {
    cache.generatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(jsonFile), { recursive: true });
    fs.writeFileSync(jsonFile, JSON.stringify(cache));
  }
  await pool?.end();

  console.log(
    `power-passengers: ${daysWritten} days and ${hoursWritten} hours of demand, ${tsaWritten} TSA days in ${Math.round((Date.now() - started) / 1000)} s -> ${jsonFile ? path.relative(process.cwd(), jsonFile) : "public.power_daily, power_hourly, tsa_daily"}`,
  );
  for (const p of problems) console.log(`  problem: ${p}`);
  if (problems.length) process.exit(1);
}

main().catch((err) => {
  console.error(`power-passengers refresh failed: ${redact(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
