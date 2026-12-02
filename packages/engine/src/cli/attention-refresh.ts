/**
 * The Attention page's daily refresh (GitHub Actions,
 * .github/workflows/calendar-daily.yml): English Wikipedia pageviews, people
 * only, for every subject (attention/subjects.ts) into
 * public.attention_daily (attention/store.ts).
 *
 *   pnpm --filter @falcon/engine run attention-refresh
 *   pnpm --filter @falcon/engine run attention-refresh -- --json
 *   pnpm --filter @falcon/engine run attention-refresh -- --json --limit 120
 *
 *   --json [FILE]  write a local JSON cache instead of the database
 *                  (default packages/engine/.cache/attention/daily.json; the
 *                  website reads it in development when the table is missing)
 *   --limit N      the first N subjects only (LIVE_FIRST companies, then one
 *                  of each group, then the rest)
 *   --only A,B     these subject ids only (AAPL, w:Bitcoin)
 *   --days N       history read on a subject's first run (default 490: 400
 *                  shown plus the 90-day baseline)
 *
 * A subject with nothing stored, or whose article title changed, gets its
 * whole history, the days before a page move read from the old title; the rest re-read their last three stored days and add what
 * is new up to yesterday (UTC). Wikimedia is asked at most 5 times a second
 * with 2 requests in flight (their published limit is 100 a second, but they
 * answer 429 well before it). A subject that
 * fails is logged and retried the next day. Exit 1 only when every subject
 * failed. Needs DATABASE_URL unless --json.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "../env.ts";
import { ENGINE_ROOT } from "../http.ts";
import { addUtcDays, fillDays, limitOrder } from "../attention/days.ts";
import { clearSubject, readState, syncSubjects, upsertDaily, type LocalCache } from "../attention/store.ts";
import { allSubjects, type Subject } from "../attention/subjects.ts";
import { fetchHistory } from "../attention/moves.ts";
import { createLimiter, fetchPageviews } from "../attention/wikimedia.ts";

export const HISTORY_DAYS = 490;
const REREAD_DAYS = 3;
export const LOCAL_CACHE = path.join(ENGINE_ROOT, ".cache", "attention", "daily.json");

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

const redact = (s: string) => s.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jsonFile = args.json ? (typeof args.json === "string" ? path.resolve(args.json) : LOCAL_CACHE) : null;
  const days = Number(args.days ?? HISTORY_DAYS);
  if (!Number.isInteger(days) || days < 7 || days > 1000) throw new Error("--days is a whole number from 7 to 1000");
  const yesterday = addUtcDays(new Date().toISOString().slice(0, 10), -1);

  let subjects: Subject[] = [...allSubjects()];
  if (typeof args.only === "string") {
    const want = new Set(
      args.only
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    subjects = subjects.filter((s) => want.has(s.id));
  }
  if (args.limit !== undefined) subjects = limitOrder(subjects).slice(0, Math.max(1, Number(args.limit)));
  if (!subjects.length) throw new Error("no subjects selected");

  // Where we are per subject.
  let pool: pg.Pool | null = null;
  let cache: LocalCache | null = null;
  const state = new Map<string, { title: string; last: string | null }>();
  if (jsonFile) {
    try {
      cache = JSON.parse(fs.readFileSync(jsonFile, "utf8")) as LocalCache;
    } catch {
      cache = { generatedAt: "", series: {} };
    }
    for (const [id, s] of Object.entries(cache.series)) {
      const lastIdx = s.views.length - 1;
      state.set(id, {
        title: s.title,
        last: lastIdx >= 0 ? addUtcDays(s.from, lastIdx) : null,
      });
    }
  } else {
    const url = env("DATABASE_URL");
    if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local); use --json for a local cache");
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      ssl: local ? false : { rejectUnauthorized: false },
      max: 2,
    });
    // The whole list, so a subject that left it is marked inactive.
    await syncSubjects(pool, allSubjects());
    for (const [id, s] of await readState(pool)) state.set(id, s);
  }

  const limiter = createLimiter(2, 200);
  let ok = 0;
  let failed = 0;
  let written = 0;
  let full = 0;
  const problems: string[] = [];
  const started = Date.now();

  const retry: Subject[] = [];
  const refresh = (s: Subject, run: ReturnType<typeof createLimiter>, lastTry: boolean) => {
    const st = state.get(s.id);
    const fresh = !st || st.last === null || st.title !== s.title;
    const from = fresh ? addUtcDays(yesterday, -(days - 1)) : addUtcDays(st!.last!, -(REREAD_DAYS - 1));
    // Already through yesterday (a second run the same day): nothing to ask.
    if (from > yesterday || (!fresh && st!.last! >= yesterday)) {
      ok++;
      return Promise.resolve();
    }
    return run(async () => {
      try {
        // A full read also takes the days before a page move from the old title (attention/moves.ts).
        const got = fresh ? (await fetchHistory(s.title, from, yesterday)).rows : await fetchPageviews(s.title, from, yesterday);
        // A first read starts at the article's first day with views (before it, under another title or not yet written: no data, not 0).
        const rows = got.length ? fillDays(fresh ? got[0]!.day : from, got) : [];
        if (fresh) full++;
        if (pool) {
          if (fresh && st && st.title !== s.title) await clearSubject(pool, s.id);
          await upsertDaily(
            pool,
            rows.map((r) => ({ id: s.id, ...r })),
          );
        } else if (cache) {
          const prev = !fresh ? cache.series[s.id] : undefined;
          const map = new Map<string, number | null>();
          if (prev) prev.views.forEach((v, i) => map.set(addUtcDays(prev.from, i), v));
          for (const r of rows) map.set(r.day, r.views);
          const keys = [...map.keys()].sort();
          const start = keys[0] ?? from;
          // Keep at most `days` days.
          const keepFrom = addUtcDays(yesterday, -(days - 1)) > start ? addUtcDays(yesterday, -(days - 1)) : start;
          const views: (number | null)[] = [];
          for (let d = keepFrom; keys.length && d <= keys[keys.length - 1]!; d = addUtcDays(d, 1)) views.push(map.get(d) ?? null);
          cache.series[s.id] = { title: s.title, from: keepFrom, views };
        }
        written += rows.length;
        ok++;
      } catch (err) {
        if (!lastTry) retry.push(s);
        else {
          failed++;
          if (problems.length < 15) problems.push(`${s.id} (${s.title}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const done = ok + failed + retry.length;
      if (!lastTry && done % 50 === 0) console.log(`  ${done}/${subjects.length} subjects, ${written} days`);
    });
  };
  await Promise.all(subjects.map((s) => refresh(s, limiter, false)));
  // Wikipedia's API sometimes answers 429 in a burst: the subjects that failed get one slower pass.
  if (retry.length) {
    console.log(`  retrying ${retry.length} subjects one at a time`);
    const slow = createLimiter(1, 1500);
    await Promise.all(retry.splice(0).map((s) => refresh(s, slow, true)));
  }

  if (cache && jsonFile) {
    cache.generatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(jsonFile), { recursive: true });
    fs.writeFileSync(jsonFile, JSON.stringify(cache));
  }
  await pool?.end();

  console.log(
    `attention: ${ok} subjects ok (${full} with full history), ${failed} failed, ${written} days written through ${yesterday} in ${Math.round((Date.now() - started) / 1000)} s -> ${jsonFile ? path.relative(process.cwd(), jsonFile) : "public.attention_daily"}`,
  );
  for (const p of problems) console.log(`  problem: ${p}`);
  if (ok === 0) process.exit(1);
}

main().catch((err) => {
  console.error(`attention refresh failed: ${redact(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
