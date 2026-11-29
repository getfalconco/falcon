import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let adminClient: SupabaseClient | null = null;

/**
 * Every database and auth call skips Next's fetch Data Cache. In Next 14 a
 * plain GET fetch is cached with no expiry unless the route opts out, and
 * `dynamic = "force-dynamic"` does not opt out (it only stops the route being
 * prerendered). On Netlify that cache is deploy-wide (Netlify Blobs), so one
 * early empty read would be served to every request until the next deploy.
 */
export const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });

export function getSupabaseAdmin(): SupabaseClient {
  if (adminClient) return adminClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Supabase admin is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  adminClient = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: { fetch: noStoreFetch },
  });

  return adminClient;
}
