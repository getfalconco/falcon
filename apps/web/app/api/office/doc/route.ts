import { json, originAllowed, requireMember } from "@/lib/strategy/guard";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { officeDb, readDoc, renderDoc } from "@/lib/office/server";
import { memberBody, renderedHits } from "@/lib/desk/tools/office";
import { formatFact } from "../../../../../../packages/engine/src/fund/facts.ts";
import { PAPER_LABEL } from "../../../../../../packages/engine/src/office/types.ts";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * One office document as a member reads it, for the chat's "How I found
 * this" (lab/HowIFoundThis.tsx): its text with every figure in place, the
 * figures with their sources and as-of times, and the documents it rests
 * on, nearest first (only those the member may read; the rest is a count).
 *
 *   GET /api/office/doc?id=od_...  -> 200 { doc, chain, hidden }
 *     -> 400 bad id, 401 not signed in, 404 missing or not the member's, 429, 503
 *
 * A verified member reads cleared shared documents and their own; the dev
 * preview (no token under `next dev`) reads shared documents only.
 */
export async function GET(request: Request) {
  const o = originAllowed(request);
  if (!o.ok) return json({ error: "This origin is not allowed." }, 403);
  const limit = rateLimit(`office-doc:${clientIp(request)}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return json({ error: "Too many requests in a short time. Try again in a minute." }, 429, o.origin, { "Retry-After": String(limit.retryAfter) });
  const member = await requireMember(request);
  if (!member.ok) return json({ error: member.error }, member.status, o.origin);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_\-]{3,80}$/.test(id)) return json({ error: "Bad document id." }, 400, o.origin);
  const db = officeDb();
  if (!db) return json({ error: "The office is not configured on this server." }, 503, o.origin);
  try {
    const found = await readDoc(db, id, { userId: member.userId }, 3);
    if (!found) return json({ error: "This document is not available." }, 404, o.origin);
    const d = renderDoc(found.doc);
    const chain = await renderedHits(db, found.chain.slice(0, 30), { userId: member.userId });
    return json(
      {
        doc: {
          id: d.id,
          kind: d.kind,
          tickers: d.tickers,
          title: d.title,
          summary: d.summary,
          body: memberBody(d.body, 1_500),
          figures: d.facts.slice(0, 60).map((f) => ({ id: f.id, label: f.label, value: formatFact(f), source: f.source, asOf: f.asOf })),
          day: d.day,
          knownAt: d.knownAt,
          own: d.scope === "user",
          superseded: d.status === "superseded",
          ...(d.kind === "twin_trade" ? { label: PAPER_LABEL } : {}),
        },
        chain: chain.map((c) => ({ id: c.id, kind: c.kind, title: c.title, summary: c.summary.length > 400 ? `${c.summary.slice(0, 400)}...` : c.summary, day: c.day, depth: c.depth })),
        hidden: found.hidden,
      },
      200,
      o.origin,
    );
  } catch (err) {
    console.error("[api/office/doc]", err instanceof Error ? err.message.slice(0, 200) : "failed");
    return json({ error: "The office is unavailable right now." }, 503, o.origin);
  }
}
