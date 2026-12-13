// Run: cd apps/web && node <tsx cli> --test lib/admin/users/shape.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { holdingsTotals, isUuid, likePattern, membershipOf, parseUsersQuery, portfolioLabel, splitName } from "./shape";

test("splitName keeps the last word as the surname", () => {
  assert.deepEqual(splitName("Ada Lovelace"), { name: "Ada", surname: "Lovelace" });
  assert.deepEqual(splitName("  Ali  Kemal Yilmaz "), { name: "Ali Kemal", surname: "Yilmaz" });
  assert.deepEqual(splitName("Cher"), { name: "Cher", surname: "" });
  assert.deepEqual(splitName(null), { name: "", surname: "" });
});

test("membership comes from approval first, then the waitlist flag", () => {
  assert.equal(membershipOf(true, true), "Member");
  assert.equal(membershipOf(false, true), "Waitlist");
  assert.equal(membershipOf(false, false), "Signed up");
});

test("portfolioLabel names brokers, then imports, then Paper", () => {
  assert.equal(portfolioLabel([]), null);
  assert.equal(portfolioLabel([{ source: "paper", institution: null }]), "Paper");
  assert.equal(
    portfolioLabel([
      { source: "paper", institution: null },
      { source: "broker", institution: "Schwab" },
      { source: "broker", institution: "Schwab" },
      { source: "broker", institution: null },
      { source: "csv", institution: null },
    ]),
    "Schwab, Brokerage, CSV import, Paper",
  );
});

test("likePattern escapes wildcards", () => {
  assert.equal(likePattern("  "), "");
  assert.equal(likePattern("ada"), "%ada%");
  assert.equal(likePattern("50%_a\\b"), "%50\\%\\_a\\\\b%");
});

test("parseUsersQuery clamps every value", () => {
  assert.deepEqual(parseUsersQuery(new URLSearchParams("q=%20ada%20&order=asc&limit=25&offset=50")), { q: "ada", order: "asc", limit: 25, offset: 50 });
  assert.deepEqual(parseUsersQuery(new URLSearchParams("order=x&limit=9999&offset=-1")), { q: "", order: "desc", limit: 50, offset: 0 });
  assert.equal(parseUsersQuery(new URLSearchParams(`q=${"a".repeat(500)}`)).q.length, 100);
});

test("isUuid accepts only uuids", () => {
  assert.equal(isUuid("3f2b8c4e-1a2b-4c3d-9e8f-0123456789ab"), true);
  assert.equal(isUuid("3f2b8c4e-1a2b-4c3d-9e8f-0123456789ab' or 1=1"), false);
  assert.equal(isUuid(42), false);
});

test("holdingsTotals adds cash per currency and orders by size", () => {
  const t = holdingsTotals(
    [
      { currency: "USD", value: 1000.004, dayChange: 12.5 },
      { currency: "EUR", value: 50, dayChange: null },
    ],
    [
      { cash: 250, currency: "USD" },
      { cash: null, currency: "USD" },
      { cash: 10, currency: null },
      { cash: 5000, currency: "GBP" },
    ],
  );
  assert.deepEqual(t, [
    { currency: "GBP", holdings: 0, cash: 5000, total: 5000, dayChange: null },
    { currency: "USD", holdings: 1000, cash: 260, total: 1260, dayChange: 12.5 },
    { currency: "EUR", holdings: 50, cash: 0, total: 50, dayChange: null },
  ]);
});
