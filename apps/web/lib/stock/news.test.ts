// Run: node --import tsx --test apps/web/lib/stock/news.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import { shownByDefault, sortNewsList, storyLabels } from "./news";

test("labels: impact, relation to this ticker, a direction for the story's own company only", () => {
  const cls = { impact: "mid", affected: [{ ticker: "OPENAI" }, { ticker: "ANT", role: "competitor", direction: "negative" }] };
  // A linked company (here a competitor) never gets a direction, from the classification or the processing.
  assert.deepEqual(storyLabels("ANT", cls, null), { impact: "mid", relation: "competitor", direction: null, processed: false });
  assert.deepEqual(storyLabels("ANT", cls, { affected: [{ ticker: "ANT", direction: "negative", directionBasis: "record" }] }), { impact: "mid", relation: "competitor", direction: null, processed: true });
  // The primary keeps the classification's direction; mixed and unclear give none.
  assert.equal(storyLabels("NVDA", { impact: "high", affected: [{ ticker: "NVDA", role: "primary", direction: "positive" }] }, null).direction, "positive");
  assert.equal(storyLabels("NVDA", { impact: "high", affected: [{ ticker: "NVDA", role: "primary", direction: "mixed" }] }, null).direction, null);
  // A processing from before claims-v3 (no directionBasis) falls back to the primary rule.
  assert.equal(storyLabels("NVDA", { impact: "low", affected: [{ ticker: "NVDA", role: "peer", direction: "positive" }] }, { affected: [{ ticker: "NVDA", direction: "positive" }] }).direction, null);
  // Peer and other roles carry no relation label; unclassified stories have no labels.
  assert.equal(storyLabels("AMD", { impact: "low", affected: [{ ticker: "AMD", role: "peer" }] }, null).relation, null);
  assert.deepEqual(storyLabels("AMD", null, null), { impact: null, relation: null, direction: null, processed: false });
});

test("order: high, mid, then the rest, newest first within each; low and unclassified hidden by default", () => {
  const items = [
    { id: "a", impact: null, at: "2026-12-12T10:00:00Z" },
    { id: "b", impact: "mid", at: "2026-12-10T10:00:00Z" },
    { id: "c", impact: "high", at: "2026-12-01T10:00:00Z" },
    { id: "d", impact: "low", at: "2026-12-12T11:00:00Z" },
    { id: "e", impact: "mid", at: "2026-12-11T10:00:00Z" },
  ] as const;
  assert.deepEqual(sortNewsList(items).map((n) => n.id), ["c", "e", "b", "d", "a"]);
  assert.deepEqual(items.filter(shownByDefault).map((n) => n.id), ["b", "c", "e"]);
});
