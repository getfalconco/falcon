// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/setup-due.test.ts
// No network, no database, no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { savedSetup, setupDue } from "./setup-due.ts";

const setup = (known?: unknown) => ({ version: 1, portfolio: { accountIds: ["a"], watch: [], ...(known === undefined ? {} : { knownAccountIds: known }) } });

test("savedSetup reads the covered accounts", () => {
  assert.equal(savedSetup(null), null);
  assert.equal(savedSetup(undefined), null);
  assert.equal(savedSetup("x"), null);
  assert.deepEqual(savedSetup(setup()), { known: null });
  assert.deepEqual(savedSetup(setup(["a", 3, "b"])), { known: ["a", "b"] });
  assert.deepEqual(savedSetup(setup([])), { known: [] });
});

test("no saved setup: it shows", () => {
  assert.equal(setupDue(null, null), true);
  assert.equal(setupDue(null, []), true);
  assert.equal(setupDue(null, ["a"]), true);
});

test("a finished setup stays away until an account is new to it", () => {
  const s = savedSetup(setup(["a", "b"]));
  assert.equal(setupDue(s, ["a", "b"]), false);
  assert.equal(setupDue(s, ["b", "a"]), false);
  // A removed account does not bring it back.
  assert.equal(setupDue(s, ["a"]), false);
  assert.equal(setupDue(s, []), false);
  // A new account (broker, screenshot import, Robinhood [TEST], paper) does.
  assert.equal(setupDue(s, ["a", "b", "robinhood-test"]), true);
  assert.equal(setupDue(s, ["c"]), true);
  // Accounts not loaded yet: wait.
  assert.equal(setupDue(s, null), false);
});

test("a setup finished with no accounts comes back for the first one", () => {
  const s = savedSetup(setup([]));
  assert.equal(setupDue(s, []), false);
  assert.equal(setupDue(s, ["paper"]), true);
});

test("a setup saved before knownAccountIds never shows by itself", () => {
  const s = savedSetup(setup());
  assert.equal(setupDue(s, ["a", "z"]), false);
  assert.equal(setupDue(s, null), false);
});
