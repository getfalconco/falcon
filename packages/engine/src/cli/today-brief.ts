/**
 * The Today brief job (apps/web/lib/today/brief-server.ts runBriefJob): the
 * market-wide brief, written by Claude Haiku 5.5 with placeholders and filled
 * by code, stored once per version in public.today_briefs. The model is
 * called only when the market version (pre-market, open, after the close,
 * weekend, holiday) or the shared top-3 stories changed since the latest
 * stored brief, so a run every 15 minutes costs a call only on a change.
 *
 *   pnpm --filter @falcon/engine run today-brief                 one run now (model + store)
 *   pnpm --filter @falcon/engine run today-brief -- --dry-run    no model, no store: print the template brief
 *   pnpm --filter @falcon/engine run today-brief -- --at 2026-12-10T13:45:00Z --replay --no-store
 *                                                               as of a past instant (Yahoo charts, stories processed by then)
 *   flags: --force (ignore the signature), --no-store, --json (print the facts and the brief)
 *
 * Needs DATABASE_URL and, for the model, ANTHROPIC_API_KEY (environment or
 * apps/web/.env.local). Without the migration the brief is generated and
 * printed, not stored.
 */

import { env } from "../env.ts";
import { createPool } from "../news/store.ts";

// Loaded by path at run time, like news-process-auto: a static import pulls the website's modules into the engine's type check.
const SERVER_MODULE = "../../../../apps/web/lib/today/brief-server.ts";
const BRIEF_MODULE = "../../../../apps/web/lib/today/brief.ts";

type Part = { text: string; bold?: boolean };
type Brief = { editionLabel: string; updatedLabel: string; market: Part[] | null; stories: { id: string; storyId: string; parts: Part[]; source: string }[]; quiet: boolean; quietText: string; nextHeading: string; next: Part[][]; source: string; problems: string[]; words: number; metrics?: { value: string; label: string }[] };
type JobResult = { skipped: boolean; reason: string; brief: Brief; facts: unknown; raw: string | null; usage: { costUsd: number; inputTokens: number; outputTokens: number }; storedId: number | null };
type ServerModule = {
  runBriefJob: (o: { pool: unknown; nowMs: number; mode: "live" | "replay"; writer: unknown; store: boolean; force?: boolean; log?: (l: string) => void }) => Promise<JobResult>;
  haikuWriter: (client: unknown) => unknown;
};

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const text = (parts: Part[]) => parts.map((p) => p.text).join("");

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  // The website's readers take their settings from the environment (the calendar's own pool, the
  // earnings card's Supabase client, OPTIONS_DISPLAY); locally they live in apps/web/.env.local.
  for (const k of ["DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "OPTIONS_DISPLAY"]) {
    const v = env(k);
    if (v && !process.env[k]) process.env[k] = v;
  }
  const dry = flag("dry-run");
  const key = env("ANTHROPIC_API_KEY");
  if (key && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = key;
  const at = arg("at");
  const nowMs = at ? Date.parse(at) : Date.now();
  if (!Number.isFinite(nowMs)) throw new Error(`--at is not a time: ${at}`);
  const pool = createPool(url, 3);
  try {
    const server = (await import(SERVER_MODULE)) as ServerModule;
    await import(BRIEF_MODULE);
    let writer: unknown = null;
    if (!dry) {
      if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set (or pass --dry-run)");
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      writer = server.haikuWriter(new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 }));
    }
    const r = await server.runBriefJob({ pool, nowMs, mode: flag("replay") ? "replay" : "live", writer, store: !dry && !flag("no-store"), force: flag("force"), log: (l) => console.log(l) });
    const b = r.brief;
    console.log(`\n${b.editionLabel}, ${b.updatedLabel}, ${b.source}, ${b.words} words`);
    if (b.metrics?.length) console.log(`metrics: ${b.metrics.map((m) => `${m.value} (${m.label})`).join("; ")}`);
    if (b.market) console.log(`\n${text(b.market)}`);
    if (b.quiet) console.log(`\n${b.quietText}`);
    for (const s of b.stories) console.log(`\n[${s.id} ${s.storyId} ${s.source}] ${text(s.parts)}`);
    console.log(`\n${b.nextHeading}`);
    for (const l of b.next) console.log(`  ${text(l)}`);
    if (b.problems.length) console.log(`\nproblems:\n  ${b.problems.join("\n  ")}`);
    console.log(`\ncost $${r.usage.costUsd.toFixed(5)} (${r.usage.inputTokens} in, ${r.usage.outputTokens} out)`);
    if (flag("json")) console.log(JSON.stringify({ facts: r.facts, raw: r.raw, brief: b }, null, 1));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  const e = err as { message?: string };
  console.error(`today-brief failed: ${(e.message ?? String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***")}`);
  process.exit(1);
});
