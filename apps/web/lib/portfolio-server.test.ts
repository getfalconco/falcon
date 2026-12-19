// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/portfolio-server.test.ts
// The screenshot reader's schema stays within the model API's limits; its errors are told apart.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOLDINGS_SCHEMA, MAX_UNION_FIELDS, SCREENSHOT_ERROR, badImage } from "./portfolio-server";

/** Fields that are nullable or a union (anyOf, oneOf or a type array), as the API counts them. */
function unionFields(node: unknown): number {
  if (!node || typeof node !== "object") return 0;
  const n = node as Record<string, unknown>;
  let count = Array.isArray(n.anyOf) || Array.isArray(n.oneOf) || Array.isArray(n.type) ? 1 : 0;
  for (const child of Object.values((n.properties as Record<string, unknown>) ?? {})) count += unionFields(child);
  if (n.items) count += unionFields(n.items);
  return count;
}

test("the screenshot schema has at most 16 nullable or union fields (one more and every upload is a 400)", () => {
  assert.equal(MAX_UNION_FIELDS, 16);
  const count = unionFields(HOLDINGS_SCHEMA);
  assert.ok(count <= MAX_UNION_FIELDS, `${count} union fields`);
});

test("every schema property is required (structured outputs)", () => {
  const check = (node: Record<string, any>) => {
    if (node.properties) {
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort());
      for (const child of Object.values(node.properties)) check(child as Record<string, any>);
    }
    if (node.items) check(node.items);
  };
  check(HOLDINGS_SCHEMA as unknown as Record<string, any>);
});

test("a 400 about the image is the member's file; any other 400 is ours", () => {
  assert.ok(badImage('400 {"type":"error","error":{"type":"invalid_request_error","message":"Could not process image"}}'));
  assert.ok(badImage("400 Image does not match the provided media type image/png"));
  assert.ok(!badImage('400 {"type":"error","error":{"message":"Schemas contains too many parameters with union types (20 parameters with type arrays or anyOf)."}}'));
  assert.ok(!badImage("400 max_tokens: field required"));
});

test("the member-facing messages are plain: no em dash, middle dot or file-type advice", () => {
  for (const m of Object.values(SCREENSHOT_ERROR)) {
    assert.ok(!/[\u2014\u2013\u00b7]/.test(m), m);
    assert.ok(!/PNG|JPG/.test(m), m);
  }
});
