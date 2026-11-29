// Run (from apps/web): node ../../node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs --test lib/desk/stray-text.test.ts
// Leaked control text ("antml:reasoning_effort: 5") never reaches the member, however the stream splits it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STRAY_TEXT, StrayTextFilter, dropStrayText } from "./stray-text";

/** Streams `text` through a filter in pieces of `size` characters. */
function streamed(text: string, size: number): { out: string; dropped: boolean } {
  const f = new StrayTextFilter();
  let out = "";
  for (let i = 0; i < text.length; i += size) out += f.push(text.slice(i, i + size));
  return { out: out + f.flush(), dropped: f.dropped };
}

test("the leak seen in the chat is dropped whole: the reply is empty", () => {
  assert.equal(dropStrayText("antml:reasoning_effort: 5"), "");
  for (const size of [1, 2, 3, 5, 7, 100]) {
    const r = streamed("antml:reasoning_effort: 5", size);
    assert.equal(r.out, "", `size ${size}`);
    assert.equal(r.dropped, true);
  }
});

test("a leaked line before the answer goes, the answer stays", () => {
  const text = "antml:reasoning_effort: 5\n\nBugün 29 Kasım 2026.";
  for (const size of [1, 4, 9, 100]) assert.equal(streamed(text, size).out, "Bugün 29 Kasım 2026.", `size ${size}`);
});

test("tag forms and a leak mid-reply", () => {
  assert.equal(dropStrayText("<reasoning_effort>5</reasoning_effort>\nAnswer."), "Answer.");
  // A closing tag with the namespace prefix (built in pieces so no tool rewrites it).
  assert.equal(dropStrayText("First line.\n<" + "/" + "antml" + ":x>\nSecond line."), "First line.\nSecond line.");
  assert.equal(dropStrayText("Use </b> to close.\n"), "Use </b> to close.\n");
  for (const size of [1, 3, 100]) assert.equal(streamed("Today is the 29th.\nreasoning_effort: low\nMore.", size).out, "Today is the 29th.\nMore.", `size ${size}`);
});

test("ordinary text passes unchanged, held tails come out at the end", () => {
  const plain = "AAPL closed at $231.40 <b>up</b> 1.2%; reasons: an iPhone beat, a reasonable guide. Data: antmlike";
  for (const size of [1, 2, 6, 100]) {
    const r = streamed(plain, size);
    assert.equal(r.out, plain, `size ${size}`);
    assert.equal(r.dropped, false);
  }
  // A word that could start a marker waits for the next delta, then shows.
  const f = new StrayTextFilter();
  assert.equal(f.push("Price: rea"), "Price: ");
  assert.equal(f.push("sonable"), "reasonable");
  assert.equal(f.push(" <"), " ");
  assert.equal(f.flush(), "<");
});

test("the pattern the route checks", () => {
  assert.ok(STRAY_TEXT.test("antml:reasoning_effort: 5"));
  assert.ok(STRAY_TEXT.test("reasoning_effort"));
  assert.ok(!STRAY_TEXT.test("Bugün 29 Kasım."));
});
