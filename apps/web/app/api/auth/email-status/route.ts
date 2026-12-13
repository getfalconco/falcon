import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 320;
const PER_PAGE = 1000;
const MAX_PAGES = 50;

async function accountExists(email: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PER_PAGE });
    if (error) throw error;
    if (data.users.some((u) => u.email?.toLowerCase() === email)) return true;
    if (data.users.length < PER_PAGE) return false;
  }
  return false;
}

/**
 * The login screen's email-first step: tells the form whether to show the
 * new-account layout (names, password rules) or a plain password field.
 *
 *   POST /api/auth/email-status  { email }  ->  200 { exists: boolean }
 *
 * This answer does say whether an email has an account, which the sign-up
 * layout needs. It returns nothing else about the account, and is throttled
 * per IP and per address so it can't be used to sweep a list of emails.
 */
export async function POST(request: Request) {
  try {
    const limit = rateLimit(`email-status:${clientIp(request)}`, { limit: 10, windowMs: 60_000 });
    if (!limit.ok) return tooManyRequests(limit.retryAfter, NO_STORE);

    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const raw = body && typeof body === "object" ? (body as { email?: unknown }).email : undefined;
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!email || email.length > EMAIL_MAX || !EMAIL_RE.test(email)) {
      return NextResponse.json(
        { error: "Enter a valid email address." },
        { status: 400, headers: NO_STORE },
      );
    }

    const perEmail = rateLimit(`email-status-email:${email}`, { limit: 10, windowMs: 10 * 60_000 });
    if (!perEmail.ok) return tooManyRequests(perEmail.retryAfter, NO_STORE);

    return NextResponse.json({ exists: await accountExists(email) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[auth/email-status]", error);
    return NextResponse.json(
      { error: "Failed to check this email." },
      { status: 500, headers: NO_STORE },
    );
  }
}
