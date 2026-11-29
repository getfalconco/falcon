/**
 * The track record's raw material is kept forever: public.options_daily (daily
 * OPRA snapshots, earnings straddles, term structures) and
 * public.forecast_matchups (the scoreboard) and public.earnings_forecasts
 * (Falcon v2's locked earnings forecasts). A 92-day prune of options_daily
 * once lived in options/store.ts; this test fails if any code in the repo
 * deletes or truncates these tables again, and checks the database guards
 * (migrations 20261129_track_record_no_delete.sql, 20261130_earnings_forecasts.sql)
 * stay in the migrate list.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ENGINE_ROOT } from "../src/http.ts";

const REPO = path.resolve(ENGINE_ROOT, "..", "..");
const TABLES = ["options_daily", "forecast_matchups", "earnings_forecasts"];
const ROOTS = ["packages", "apps/web/lib", "apps/web/app", "apps/web/netlify", "apps/web/scripts", "research", "scripts", ".github"];
const EXT = /\.(m?[jt]sx?|cjs|sql|ya?ml|sh|py)$/;
const SKIP_DIR = new Set(["node_modules", ".next", ".turbo", "dist", ".cache", "data", ".netlify"]);
const THIS_FILE = path.resolve(ENGINE_ROOT, "test", "track-record-retention.test.ts");
const GUARD_MIGRATION = "20261129_track_record_no_delete.sql";
/** Where each table's no-delete triggers live. */
const GUARD_OF: Record<string, string> = { options_daily: GUARD_MIGRATION, forecast_matchups: GUARD_MIGRATION, earnings_forecasts: "20261130_earnings_forecasts.sql" };

function* files(dir: string): Generator<string> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIR.has(e.name)) yield* files(p);
    } else if (EXT.test(e.name)) yield p;
  }
}

/** Statements in `text` that delete or truncate a track-record table. Pure. */
export function trackRecordDeletes(text: string): string[] {
  const t = TABLES.join("|");
  const patterns = [
    new RegExp(`delete\\s+from\\s+(?:only\\s+)?(?:"?public"?\\.)?"?(?:${t})\\b`, "gi"),
    new RegExp(`truncate\\s+(?:table\\s+)?(?:only\\s+)?(?:"?public"?\\.)?"?(?:${t})\\b`, "gi"),
    new RegExp(`\\.from\\(\\s*["'\`](?:public\\.)?(?:${t})["'\`]\\s*\\)[\\s\\S]{0,300}?\\.delete\\(`, "g"),
  ];
  return patterns.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

describe("track record retention", () => {
  it("the detector catches SQL and supabase-js deletes", () => {
    assert.equal(trackRecordDeletes("delete from public.options_daily where as_of < $1::date - $2::int").length, 1);
    assert.equal(trackRecordDeletes("DELETE FROM forecast_matchups").length, 1);
    assert.equal(trackRecordDeletes("truncate table public.options_daily").length, 1);
    assert.equal(trackRecordDeletes(`db.from("options_daily").delete().lt("as_of", cut)`).length, 1);
    assert.equal(trackRecordDeletes("delete from public.news_items where published_at < now()").length, 0);
    assert.equal(trackRecordDeletes("insert into public.options_daily (ticker) values ($1)").length, 0);
  });

  it("no code deletes or truncates options_daily, forecast_matchups or earnings_forecasts", () => {
    const found: string[] = [];
    for (const root of ROOTS) {
      for (const f of files(path.join(REPO, root))) {
        if (path.resolve(f) === THIS_FILE || f.endsWith(GUARD_MIGRATION)) continue;
        for (const hit of trackRecordDeletes(fs.readFileSync(f, "utf8"))) found.push(`${path.relative(REPO, f)}: ${hit.slice(0, 80)}`);
      }
    }
    assert.deepEqual(found, [], "options_daily, forecast_matchups and earnings_forecasts are kept forever (track record); do not prune them");
  });

  it("the no-delete triggers stay in the migrate list", () => {
    const migrate = fs.readFileSync(path.join(ENGINE_ROOT, "scripts", "migrate.ts"), "utf8");
    for (const t of TABLES) {
      const file = GUARD_OF[t]!;
      assert.match(migrate, new RegExp(file.replace(/\./g, "\\.")));
      const sql = fs.readFileSync(path.join(REPO, "apps", "web", "supabase", "migrations", file), "utf8");
      assert.match(sql, new RegExp(`before delete on public\\.${t}`));
      assert.match(sql, new RegExp(`before truncate on public\\.${t}`));
    }
  });
});
