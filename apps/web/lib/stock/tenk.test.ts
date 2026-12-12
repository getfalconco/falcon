// Run: node --import tsx --test apps/web/lib/stock/tenk.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { businessDescription, clipAtSentence, isBoilerplateSentence, MAX_WORDS, sentences } from "./tenk";

// Trimmed from the companies' latest annual reports on SEC EDGAR (public domain): part of the table of contents, then the start of the business section.
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(dir, name), "utf8");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

test("10-K: past the table of contents to Item 1's first paragraphs, verbatim, under 120 words at a sentence end", () => {
  const nvda = businessDescription(fixture("nvda-annual.htm"), "10-K")!;
  assert.ok(nvda.startsWith("NVIDIA pioneered accelerated computing to help solve the most challenging computational problems. NVIDIA is now a data center scale AI infrastructure company"));
  assert.ok(words(nvda) >= 60 && words(nvda) <= MAX_WORDS, `${words(nvda)} words`);
  assert.match(nvda, /manufacturing\.$/);
});

test("10-K: the 'terms we, us' notice and the General heading are skipped", () => {
  const ko = businessDescription(fixture("ko-annual.htm"), "10-K")!;
  assert.ok(ko.startsWith("The Coca-Cola Company is a total beverage company"));
  assert.doesNotMatch(ko, /the terms|General/);
  const slnh = businessDescription(fixture("slnh-annual.htm"), "10-K")!;
  assert.ok(slnh.startsWith("Our mission is to make renewable energy a global superpower"));
  assert.doesNotMatch(slnh, /Unless the context/);
});

test("10-K: a subheading ends a short opening (Apple's Products section is left out)", () => {
  const aapl = businessDescription(fixture("aapl-annual.htm"), "10-K")!;
  assert.equal(
    aapl,
    "The Company designs, manufactures and markets smartphones, personal computers, tablets, wearables and accessories, and sells a variety of related services. The Company’s fiscal year is the 52- or 53-week period that ends on the last Saturday of September.",
  );
});

test("20-F: Item 4.B Business Overview, hard-wrapped lines joined back", () => {
  const tsm = businessDescription(fixture("tsm-annual.htm"), "20-F")!;
  assert.ok(tsm.startsWith("As a foundry, we manufacture semiconductors using our manufacturing processes for our customers based on proprietary integrated circuit designs provided by them."));
  assert.ok(words(tsm) <= MAX_WORDS);
  assert.equal(businessDescription(fixture("tsm-annual.htm"), "10-K"), null);
});

test("nothing to find: null", () => {
  assert.equal(businessDescription("<html><body><p>Item 1. Business</p><p>Item 1A. Risk Factors</p></body></html>", "10-K"), null);
  assert.equal(businessDescription("", "10-K"), null);
});

test("clip at a sentence end within the word limit", () => {
  const long = `${"Alpha beta gamma delta. ".repeat(40)}`.trim();
  const out = clipAtSentence(long, 10)!;
  assert.equal(out, "Alpha beta gamma delta. Alpha beta gamma delta.");
  assert.equal(clipAtSentence("one two three four five six", 3), null);
  assert.equal(clipAtSentence("Short and done.", 10), "Short and done.");
});

test("boilerplate opening (ABEO): the incorporation and defined-terms sentence is skipped, the next sentences say what the company does", () => {
  const abeo = businessDescription(fixture("abeo-annual.htm"), "10-K")!;
  assert.ok(abeo.startsWith("On April 28, 2025, the U.S. Food and Drug Administration (“FDA”) approved ZEVASKYN®"), abeo);
  assert.doesNotMatch(abeo, /Delaware corporation|together with our subsidiaries/);
  assert.match(abeo, /single surgical application\.$/);
});

test("segment opening (Sony 20-F): a business overview that only lists segments is hidden", () => {
  assert.equal(businessDescription(fixture("sony-annual.htm"), "20-F"), null);
});

test("boilerplate sentences", () => {
  assert.ok(isBoilerplateSentence("Abeona Therapeutics Inc., a Delaware corporation (together with our subsidiaries, “we,” “our,” “Abeona” or the “Company”), is a commercial-stage biopharmaceutical company."));
  assert.ok(isBoilerplateSentence("Walmart Inc. (\"Walmart,\" the \"Company\" or \"we\") is a people-led, technology-powered omnichannel retailer."));
  assert.ok(isBoilerplateSentence("The Boeing Company, together with its subsidiaries (herein referred to as “Boeing,” the “Company”), is one of the world’s major aerospace firms."));
  assert.ok(isBoilerplateSentence("We maintain an internet website at www.att.com."));
  // An abbreviation in brackets is not a defined term for the company.
  assert.equal(isBoilerplateSentence("Microsoft is a technology company committed to making artificial intelligence (“AI”) available broadly."), false);
  assert.equal(isBoilerplateSentence("Rivian is an American automotive technology company."), false);
});

test("sentences: abbreviations do not split, a trailing piece with no full stop is dropped", () => {
  assert.deepEqual(sentences("Apple Inc. makes phones. It sells services in the U.S. and abroad. Granted by the FDA"), ["Apple Inc. makes phones.", "It sells services in the U.S. and abroad."]);
});
