import { guard, json, preflight } from "@/lib/strategy/guard";
import { officeDb, saveThesis } from "@/lib/office/server";
import { parseThesisInput } from "@/lib/desk/tools/office";
import { ToolError } from "@/lib/desk/tools/util";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Keeps a member's answer to "why do you hold it?" as their thesis in
 * user_theses (the store thesis_save writes too), for the Today feed's
 * Meet Falcon reply and the first look. No sell rule here: a rule is saved
 * only by thesis_save in the chat, after the member confirmed it.
 *
 *   POST /api/office/thesis { ticker, thesis, source?: "meet" | "first_look" }
 *     -> 200 { saved: true, changed, ticker }
 *     -> 400 bad input, 401 not signed in, 429, 503
 *
 * The dev preview (no member) answers 200 { saved: false, preview: true }.
 */

export function OPTIONS(request: Request) {
  return preflight(request);
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "office-thesis",
    [
      ["min", 10, 60_000, true],
      ["hour", 60, 3_600_000, true],
    ],
    20_000,
  );
  if (!g.ok) return g.response;
  let p: ReturnType<typeof parseThesisInput>;
  try {
    p = parseThesisInput({ ticker: g.body.ticker, thesis: g.body.thesis, source: g.body.source === "first_look" ? "first_look" : "meet" });
  } catch (err) {
    return json({ error: err instanceof ToolError ? err.message : "Send { ticker, thesis }." }, 400, g.origin);
  }
  if (!g.userId) return json({ saved: false, preview: true }, 200, g.origin);
  const db = officeDb();
  if (!db) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  try {
    const r = await saveThesis(db, { userId: g.userId, ticker: p.ticker, thesis: p.thesis, sellRule: null, source: p.source, sourceRef: null, confirmedAt: null });
    return json({ saved: true, changed: r.changed, ticker: r.thesis.ticker }, 200, g.origin);
  } catch (err) {
    console.error("[api/office/thesis]", err instanceof Error ? err.message.slice(0, 200) : "failed");
    return json({ error: "Your answer could not be saved right now." }, 503, g.origin);
  }
}
