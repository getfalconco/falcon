// Run: node --import tsx --test apps/web/lib/supabase-admin.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { getSupabaseAdmin, noStoreFetch } from "./supabase-admin";

// getSupabaseAdmin reads these on first use, after the imports.
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";

type Call = { url: string; init: RequestInit | undefined };

function stubFetch(body: unknown): { calls: Call[]; restore: () => void } {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : String(input), init });
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = original) };
}

test("noStoreFetch adds cache: no-store and keeps the caller's init", async () => {
  const stub = stubFetch({});
  try {
    await noStoreFetch("https://example.test/a", { method: "POST", headers: { X: "1" }, cache: "force-cache" });
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0]!.init?.cache, "no-store");
    assert.equal(stub.calls[0]!.init?.method, "POST");
    assert.deepEqual(stub.calls[0]!.init?.headers, { X: "1" });
  } finally {
    stub.restore();
  }
});

test("every PostgREST read of the admin client is sent with cache: no-store", async () => {
  const stub = stubFetch([{ as_of: "2026-11-27" }]);
  try {
    const res = await getSupabaseAdmin().from("options_daily").select("as_of").eq("ticker", "MRVL").limit(1);
    assert.equal(res.error, null);
    assert.equal(stub.calls.length, 1);
    assert.match(stub.calls[0]!.url, /\/rest\/v1\/options_daily\?/);
    assert.equal(stub.calls[0]!.init?.cache, "no-store");
  } finally {
    stub.restore();
  }
});

test("the admin client's auth calls are sent with cache: no-store too", async () => {
  const stub = stubFetch({ id: "u1", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
  try {
    await getSupabaseAdmin().auth.getUser("a.b.c");
    assert.ok(stub.calls.length >= 1);
    for (const c of stub.calls) assert.equal(c.init?.cache, "no-store", c.url);
  } finally {
    stub.restore();
  }
});

/**
 * Next 14 caches a route handler's plain GET fetches with no expiry unless the
 * route exports `revalidate = 0` (or a fetchCache mode); `dynamic =
 * "force-dynamic"` alone does not stop it. Every route handler opts out, and
 * any fetch that wants caching says so itself with `next: { revalidate }`.
 */
test("every route handler opts out of the fetch Data Cache", () => {
  const app = path.join(__dirname, "..", "app");
  const routes: string[] = [];
  (function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^route\.(ts|tsx|js|mjs)$/.test(name)) routes.push(p);
    }
  })(app);
  assert.ok(routes.length > 10, "found the route handlers");
  const missing = routes.filter((f) => !/^export const revalidate = 0;$/m.test(readFileSync(f, "utf8"))).map((f) => path.relative(app, f));
  assert.deepEqual(missing, []);
});
