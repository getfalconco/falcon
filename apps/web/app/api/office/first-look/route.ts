import { guard, json, preflight } from "@/lib/strategy/guard";
import { bearerToken, userFromAccessToken } from "@/lib/auth-server";
import { cleanBrief } from "@/lib/office-setup/steps";
import { runFirstLook, sonnet } from "@/lib/first-look/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s). */
export const maxDuration = 60;

/**
 * Falcon's first message to a member (lib/first-look/shared.ts), asked by
 * the browser when the office setup run ends (today/office-run.tsx). Code
 * computes the candidates from Falcon's data; one Sonnet call picks and
 * writes up to three (none when nothing is notable); code checks every
 * figure. The cost is logged here and returned.
 *
 *   POST /api/office/first-look { brief, setup, mock? }
 *     -> 200 { look }
 *     -> 401, 409 already written for this member, 429, 503 not configured
 *
 * One call per member: a member whose user_metadata already has
 * analyst_first_look_v1 gets a 409 (no call); the per-member rate limits
 * bound the rest (user_metadata is client-writable). `mock: true` (the
 * preview's sample run) makes no model call: code's wording. Same guard as
 * the other AI routes: a verified member, or no token under `next dev`.
 */

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "office-first-look",
    [
      ["hour", 4, 3_600_000, true],
      ["day", 8, 86_400_000, true],
      ["instance", 300, 3_600_000, false],
    ],
    200_000,
  );
  if (!g.ok) return g.response;
  const mock = g.body.mock === true;
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!mock && !apiKey) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  if (g.userId && !mock) {
    const user = await userFromAccessToken(bearerToken(request)).catch(() => null);
    if (user?.user_metadata?.analyst_first_look_v1) return json({ error: "Falcon already wrote your first look." }, 409, g.origin);
  }
  const brief = cleanBrief(g.body.brief);
  const started = Date.now();
  const run = await runFirstLook({
    brief,
    rawSetup: g.body.setup,
    nowMs: started,
    model: mock ? null : sonnet(apiKey!),
    log: (line) => console.info("[api/office/first-look] model", line),
  });
  console.info(
    "[api/office/first-look]",
    JSON.stringify({ member: Boolean(g.userId), mock, positions: brief.positions.length, offered: run.offered, findings: run.look.findings.length, written: run.look.written, model: run.look.model, costUsd: run.look.costUsd, notes: run.notes.slice(0, 6), ms: Date.now() - started }),
  );
  return json({ look: run.look }, 200, g.origin);
}
