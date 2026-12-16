// Run: cd packages/engine && TSX_TSCONFIG_PATH=../../apps/web/tsconfig.json node --import tsx --test ../../apps/web/lib/news/process/member-open.test.ts
// POST /api/news/process/open: a real signed-in member only (no tokenless development pass), and never in the
// preview, the fixtures or funnel test mode.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "@supabase/supabase-js";
import { requireMember } from "@/lib/strategy/guard";
import { memberOnly, testMode } from "./member-open";

const request = (token?: string, url = "https://app.getfalcon.co/api/news/process/open") => new Request(url, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });
const verified = async () => ({ id: "u1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z", email_confirmed_at: "2026-01-02T00:00:00Z" }) as User;

test("auth: a verified member passes; no token is a 401 even under `next dev` (the preview has none)", async () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  env.NODE_ENV = "development";
  try {
    assert.deepEqual(await memberOnly(request("t"), (r) => requireMember(r, verified)), { ok: true, userId: "u1" });
    // requireMember lets the tokenless preview through in development; this route does not.
    assert.deepEqual(await requireMember(request(), verified), { ok: true, userId: null });
    assert.deepEqual(await memberOnly(request(), (r) => requireMember(r, verified)), { ok: false, status: 401, error: "Sign in to use this." });
    assert.equal((await memberOnly(request("bad"), (r) => requireMember(r, async () => null))).ok, false);
  } finally {
    env.NODE_ENV = saved;
  }
});

test("test modes: preview, fixture and funnel test mode are refused", () => {
  assert.equal(testMode(request("t"), {}, false), false);
  assert.equal(testMode(request("t", "https://app.getfalcon.co/api/news/process/open?preview=1"), {}, false), true);
  assert.equal(testMode(request("t"), { preview: true }, false), true);
  assert.equal(testMode(request("t"), { fixture: "random" }, false), true);
  assert.equal(testMode(request("t"), { preview: false }, false), false);
  assert.equal(testMode(request("t"), {}, true), true, "funnel test mode");
});
