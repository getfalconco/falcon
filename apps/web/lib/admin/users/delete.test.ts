// Run: cd apps/web && node_modules/.bin/tsx --test lib/admin/users/delete.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { adminDeleteUser, type AdminDeleteDeps } from "./delete";

class Missing extends Error {}

const USER = { id: "3f2b8c4e-1a2b-4c3d-9e8f-0123456789ab", email: "Member@Example.com" };

function deps(over: Partial<AdminDeleteDeps> = {}, log: string[] = []): AdminDeleteDeps {
  return {
    findUser: async (id) => (id === USER.id ? USER : null),
    wasDeleted: async () => false,
    audit: async (action, t) => void log.push(`audit:${action}:${t.email}`),
    deleteAccount: async () => (log.push("delete"), { ok: true, cleanup: { snaptrade: "none", engine: "queued" } }),
    isAdminEmail: (e) => ["admin@example.com", "other-admin@example.com"].includes((e ?? "").toLowerCase()),
    isAuditMissing: (err) => err instanceof Missing,
    ...over,
  };
}

const input = (over: Partial<{ adminEmail: string; userId: string; confirmEmail: unknown }> = {}) => ({ adminEmail: "admin@example.com", userId: USER.id, confirmEmail: " member@example.com ", ...over });

test("deletes after writing the audit row with the email", async () => {
  const log: string[] = [];
  const r = await adminDeleteUser(deps({}, log), input());
  assert.equal(r.status, 200);
  assert.deepEqual(log, ["audit:delete_user:Member@Example.com", "delete"]);
});

test("refuses the signed-in admin and every ADMIN_EMAILS account", async () => {
  const log: string[] = [];
  const self = await adminDeleteUser(deps({ findUser: async () => ({ id: USER.id, email: "ADMIN@example.com" }) }, log), input({ confirmEmail: "admin@example.com" }));
  assert.equal(self.status, 403);
  assert.equal(self.body.code, "self");
  const other = await adminDeleteUser(deps({ findUser: async () => ({ id: USER.id, email: "other-admin@example.com" }) }, log), input({ confirmEmail: "other-admin@example.com" }));
  assert.equal(other.status, 403);
  assert.equal(other.body.code, "admin");
  assert.deepEqual(log, [], "nothing logged or deleted");
});

test("needs the typed email to match", async () => {
  const log: string[] = [];
  for (const confirmEmail of ["someone@example.com", "", null, 42]) {
    const r = await adminDeleteUser(deps({}, log), input({ confirmEmail }));
    assert.equal(r.status, 400);
  }
  assert.deepEqual(log, []);
});

test("an unknown id is 404; an id with a logged deletion is 200 already deleted", async () => {
  const unknown = await adminDeleteUser(deps(), input({ userId: "00000000-0000-0000-0000-000000000000" }));
  assert.equal(unknown.status, 404);
  const again = await adminDeleteUser(deps({ findUser: async () => null, wasDeleted: async () => true }), input());
  assert.deepEqual(again, { status: 200, body: { ok: true, alreadyDeleted: true } });
  const noTable = await adminDeleteUser(deps({ findUser: async () => null, wasDeleted: async () => Promise.reject(new Missing()) }), input());
  assert.equal(noTable.status, 404);
});

test("no audit row, no deletion", async () => {
  const log: string[] = [];
  const missing = await adminDeleteUser(deps({ audit: async () => Promise.reject(new Missing()) }, log), input());
  assert.equal(missing.status, 503);
  assert.equal(missing.body.code, "audit_table_missing");
  const failed = await adminDeleteUser(deps({ audit: async () => Promise.reject(new Error("insert failed")) }, log), input());
  assert.equal(failed.status, 502);
  assert.deepEqual(log, []);
});

test("a user gone during the delete counts as deleted; a failed delete is logged as failed", async () => {
  const gone = await adminDeleteUser(deps({ deleteAccount: async () => ({ ok: false, notFound: true }) }), input());
  assert.deepEqual(gone.body, { ok: true, alreadyDeleted: true });
  const log: string[] = [];
  const failed = await adminDeleteUser(deps({ deleteAccount: async () => ({ ok: false, notFound: false, stage: "auth", code: "500" }) }, log), input());
  assert.equal(failed.status, 502);
  assert.deepEqual(log, ["audit:delete_user:Member@Example.com", "audit:delete_user_failed:Member@Example.com"]);
});
