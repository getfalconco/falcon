import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The /presentation password check: POST { password } -> { ok }. The password
 * lives only in the PRESENTATION_PASSWORD env var, never in the client bundle.
 * Both sides are hashed first so the compare runs in constant time whatever
 * their lengths.
 */

const NO_STORE = { "Cache-Control": "no-store" };

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

export async function POST(request: Request) {
  const limit = rateLimit(`presentation-unlock:${clientIp(request)}`, { limit: 10, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter, NO_STORE);

  const expected = process.env.PRESENTATION_PASSWORD;
  if (!expected) {
    return NextResponse.json({ ok: false, error: "Not available right now." }, { status: 503, headers: NO_STORE });
  }

  let password = "";
  try {
    const body = (await request.json()) as { password?: unknown };
    if (typeof body.password === "string" && body.password.length <= 256) password = body.password;
  } catch {
    // Treated as a wrong password below.
  }

  const ok = password.length > 0 && timingSafeEqual(digest(password), digest(expected));
  return NextResponse.json({ ok }, { headers: NO_STORE });
}
