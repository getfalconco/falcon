import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Server-only helpers for API routes that act for the signed-in user. Route
 * files may only export handlers, so the shared pieces live here.
 */

/** The bearer token on a request, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return token.length > 0 ? token : null;
}

/**
 * Verifies a Supabase access token server-side and returns its user, or null
 * when the token is missing, expired or revoked.
 */
export async function userFromAccessToken(token: string | null): Promise<User | null> {
  if (!token) return null;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}
