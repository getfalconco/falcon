// Run: cd apps/web && node_modules/.bin/tsx --test lib/account/delete-account.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { AVATAR_PATHS, deleteAccount, type AccountStore } from "./delete-account";

type Calls = string[];

function store(over: Partial<AccountStore> = {}, calls: Calls = []): AccountStore {
  return {
    snaptradeUserId: async () => (calls.push("lookup"), null),
    queueTasks: async (rows) => (calls.push(`queue:${rows.map((r) => r.task).join(",")}`), null),
    clearInviteEmails: async () => (calls.push("invites"), null),
    signOut: async () => void calls.push("signout"),
    deleteAuthUser: async () => (calls.push("auth"), { error: null, notFound: false }),
    cancelTasks: async () => void calls.push("cancel"),
    deleteUsage: async () => (calls.push("usage"), null),
    removeAvatars: async () => (calls.push("avatars"), null),
    ...over,
  };
}

const quiet = { log: () => undefined, now: () => "2026-12-13T00:00:00.000Z" };

test("runs every step in order and queues the engine cleanup", async () => {
  const calls: Calls = [];
  const out = await deleteAccount(store({}, calls), "u1", quiet);
  assert.deepEqual(out, { ok: true, cleanup: { snaptrade: "none", engine: "queued" } });
  assert.deepEqual(calls, ["lookup", "queue:engine_risk", "invites", "auth", "usage", "avatars"]);
});

test("queues the SnapTrade user when one is linked, and signs out with the member's token", async () => {
  const calls: Calls = [];
  let queued: Record<string, unknown>[] = [];
  const out = await deleteAccount(
    store({ snaptradeUserId: async () => "st-1", queueTasks: async (rows) => ((queued = rows), null) }, calls),
    "u1",
    { ...quiet, accessToken: "tok" },
  );
  assert.equal(out.ok && out.cleanup.snaptrade, "queued");
  assert.deepEqual(queued.map((r) => [r.task, r.user_id, r.status]), [
    ["snaptrade_user", "u1", "pending"],
    ["engine_risk", "u1", "pending"],
  ]);
  assert.ok(calls.indexOf("signout") < calls.indexOf("auth"));
});

test("an admin deletion (no token) does not sign out", async () => {
  const calls: Calls = [];
  await deleteAccount(store({}, calls), "u1", quiet);
  assert.ok(!calls.includes("signout"));
});

test("stops before deleting when the lookup, the queue or the invites fail", async () => {
  for (const [over, stage] of [
    [{ snaptradeUserId: async () => Promise.reject(new Error("x")) }, "lookup"],
    [{ queueTasks: async () => ({ code: "500" }) }, "queue"],
    [{ clearInviteEmails: async () => ({ code: "08006" }) }, "invites"],
  ] as const) {
    const calls: Calls = [];
    const out = await deleteAccount(store(over as Partial<AccountStore>, calls), "u1", quiet);
    assert.equal(out.ok, false);
    assert.equal(!out.ok && !out.notFound && out.stage, stage);
    assert.ok(!calls.includes("auth"), `${stage}: auth user untouched`);
  }
});

test("a missing admin_invites table is not a failure", async () => {
  const out = await deleteAccount(store({ clearInviteEmails: async () => ({ code: "42P01" }) }), "u1", quiet);
  assert.equal(out.ok, true);
});

test("a failed auth delete cancels the queued tasks; a missing user reads as not found", async () => {
  const calls: Calls = [];
  const failed = await deleteAccount(store({ deleteAuthUser: async () => ({ error: { code: "500" }, notFound: false }) }, calls), "u1", quiet);
  assert.equal(!failed.ok && !failed.notFound && failed.stage, "auth");
  assert.ok(calls.includes("cancel"));
  assert.ok(!calls.includes("usage"));
  const gone = await deleteAccount(store({ deleteAuthUser: async () => ({ error: { code: "user_not_found" }, notFound: true }) }), "u1", quiet);
  assert.deepEqual(gone, { ok: false, notFound: true });
});

test("usage and photo failures after the delete still count as deleted", async () => {
  const out = await deleteAccount(store({ deleteUsage: async () => ({ code: "500" }), removeAvatars: async () => ({ message: "boom" }) }), "u1", quiet);
  assert.equal(out.ok, true);
});

test("avatar paths cover every saved extension", () => {
  assert.deepEqual(AVATAR_PATHS("u1"), ["u1/avatar.png", "u1/avatar.jpg", "u1/avatar.webp"]);
});
