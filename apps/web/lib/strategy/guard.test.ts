// Run: cd packages/engine && TSX_TSCONFIG_PATH=../../apps/web/tsconfig.json node --import tsx --test ../../apps/web/lib/strategy/guard.test.ts
// requireMember: any signed-in account with a confirmed email passes (no approval flag); the rest get a 401.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "@supabase/supabase-js";
import { requireMember } from "./guard";

const request = (token?: string) => new Request("https://app.getfalcon.co/api/help", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });
const user = (over: Partial<User>): User => ({ id: "u1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z", ...over }) as User;

test("requireMember: a verified email passes without any approval flag", async () => {
  const out = await requireMember(request("t"), async () => user({ email_confirmed_at: "2026-01-02T00:00:00Z" }));
  assert.deepEqual(out, { ok: true, userId: "u1" });
});

test("requireMember: an unconfirmed email, a bad token or a check failure does not pass", async () => {
  assert.equal((await requireMember(request("t"), async () => user({ app_metadata: { approved: true } }))).ok, false, "approval alone is not enough");
  assert.deepEqual(await requireMember(request("t"), async () => null), { ok: false, status: 401, error: "Sign in to use this." });
  const down = await requireMember(request("t"), async () => {
    throw new Error("down");
  });
  assert.equal(down.ok ? 0 : down.status, 503);
});

test("requireMember: no token is a 401 outside `next dev`", async () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.equal((await requireMember(request(), async () => user({}))).ok, false);
  } finally {
    env.NODE_ENV = saved;
  }
});
