import { randomUUID } from "node:crypto";
import { guard, json, preflight } from "@/lib/strategy/guard";
import { SETUP_RUN_CAP_USD, type StartAnswer } from "@/lib/office-setup/shared";
import { buildPlan, cleanBrief, cleanSetup } from "@/lib/office-setup/steps";
import { signRun, tokenSecret } from "@/lib/office-setup/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Starts a member's office setup run (lib/office-setup/shared.ts): plans the
 * agents in org-chart order from the member's holdings and settings and
 * returns a signed run token. No model call here; each agent then runs in
 * its own request (POST /api/office/setup/step), driven by the browser.
 *
 *   POST /api/office/setup/start { brief, setup, mock? }
 *     -> 200 { token, plan, capUsd, mock }
 *     -> 401 not signed in as a verified member, 429 rate limited, 503 not configured
 *
 * `mock: true` is the free sample run (canned answers, no model). Same guard
 * as the other AI routes (lib/strategy/guard.ts): a verified member's token,
 * or no token at all under `next dev` (the preview).
 */

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "office-setup-start",
    [
      ["hour", 12, 3_600_000, true],
      ["instance", 120, 3_600_000, false],
    ],
    60_000,
  );
  if (!g.ok) return g.response;
  const mock = g.body.mock === true;
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!mock && !apiKey) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  const brief = cleanBrief(g.body.brief);
  const profile = cleanSetup(g.body.setup);
  const plan = buildPlan(brief, profile.watch);
  const token = signRun({ r: randomUUID(), p: plan.map((x) => x.key), n: 0, s: 0, m: mock }, tokenSecret(apiKey), g.userId);
  const answer: StartAnswer = { token, plan, capUsd: SETUP_RUN_CAP_USD, mock };
  return json(answer, 200, g.origin);
}
