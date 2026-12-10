import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BACKFILL_COUNT_SQL, BACKFILL_SQL, TIME_CORRECTION_RULE, backfillArgs } from "../scripts/news-time-backfill.ts";

const now = Date.parse("2026-12-10T22:00:00Z");

describe("news time backfill", () => {
  it("needs a cutoff: an ISO time with a zone, not in the future, not before the fix", () => {
    assert.deepEqual(backfillArgs(["node", "x", "--cutoff", "2026-12-10T21:00:00Z"], now), { cutoff: "2026-12-10T21:00:00.000Z", dry: false });
    assert.deepEqual(backfillArgs(["--dry-run", "--cutoff", "2026-12-10T16:00:00-05:00"], now), { cutoff: "2026-12-10T21:00:00.000Z", dry: true });
    assert.throws(() => backfillArgs([], now), /--cutoff/);
    assert.throws(() => backfillArgs(["--cutoff", "2026-12-10"], now), /--cutoff/); // no time or zone
    assert.throws(() => backfillArgs(["--cutoff", "2026-12-10T21:00:00"], now), /--cutoff/); // no zone
    assert.throws(() => backfillArgs(["--cutoff", "2026-12-11T00:00:00Z"], now), /future/);
    assert.throws(() => backfillArgs(["--cutoff", "2026-12-09T23:00:00Z"], now), /before the ingestion fix/);
  });

  it("only inserts, for Benzinga news stories ingested before the cutoff, 4 hours later, and is idempotent", () => {
    assert.match(BACKFILL_SQL, /^\s*insert into public\.news_time_corrections/);
    assert.match(BACKFILL_SQL, /s\.source = 'Benzinga'/);
    assert.match(BACKFILL_SQL, /s\.kind = 'news'/);
    assert.match(BACKFILL_SQL, /s\.ingested_at < \$1::timestamptz/);
    assert.match(BACKFILL_SQL, /i\.fetched_at < \$1::timestamptz/); // an article fetched by the old code, made a story after the cutoff
    assert.match(BACKFILL_SQL, /published_at \+ interval '4 hours'/);
    assert.match(BACKFILL_SQL, /on conflict \(story_id\) do nothing\s*$/);
    assert.doesNotMatch(BACKFILL_SQL + BACKFILL_COUNT_SQL, /\b(update|delete)\b/i);
    assert.equal(TIME_CORRECTION_RULE, "finnhub-benzinga-4h-v1");
  });
});

describe("migration 20261217_news_time_corrections", () => {
  const dir = path.resolve(import.meta.dirname, "../../../apps/web/supabase/migrations");
  const sql = fs.readFileSync(path.join(dir, "20261217_news_time_corrections.sql"), "utf8").replace(/--[^\n]*/g, "");
  it("is additive and idempotent: a table, its RLS, a view; no row of another table changes", () => {
    assert.match(sql, /create table if not exists public\.news_time_corrections/);
    assert.match(sql, /create or replace view public\.news_story_times/);
    assert.match(sql, /enable row level security/);
    assert.doesNotMatch(sql, /\b(insert into|update public\.|delete from|alter table public\.news_stories)/i);
    assert.deepEqual([...sql.matchAll(/\bdrop (\w+)/gi)].map((m) => m[1]!.toLowerCase()), ["trigger", "trigger", "trigger"]); // only "drop trigger if exists" before re-creating
    assert.match(sql, /news_time_corrections_no_update before update/);
    assert.match(sql, /news_time_corrections_no_delete before delete/);
  });
  it("is registered after 20261216, and the registry runs in date order (and in file name order from 20261213 on)", () => {
    const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/migrate.ts"), "utf8");
    const files = [...registry.matchAll(/"(\d{8}_[a-z0-9_]+\.sql)"/g)].map((m) => m[1]!);
    assert.ok(files.includes("20261217_news_time_corrections.sql"));
    assert.ok(files.indexOf("20261217_news_time_corrections.sql") > files.indexOf("20261216_news_impact_rule.sql"));
    const dates = files.map((f) => f.slice(0, 8));
    assert.deepEqual(dates, [...dates].sort());
    const recent = files.filter((f) => f >= "20261213");
    assert.deepEqual(recent, [...recent].sort());
    for (const f of files) assert.ok(fs.existsSync(path.join(dir, f)), f);
  });
});
