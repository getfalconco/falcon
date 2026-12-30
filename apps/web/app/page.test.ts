// Run: pnpm --filter web test
// Prices are licensed for internal use: nothing the marketing home page sends, and no public file, may hold them.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const files = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`);

test("no public file holds closes, option prices or a row of decimal numbers", () => {
  const texts = files("public").filter((f) => /\.(json|js|csv|txt|ndjson|html|xml)$/i.test(f));
  assert.ok(texts.length > 0);
  for (const f of texts) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /"\w*(close|strike|spot|straddle|price)\w*"\s*:/i, f);
    assert.doesNotMatch(text, /(\d+\.\d+[\s,;"\]}[{]+){10}/, f);
  }
});

test("the home page's chart is generated: the page and its hero load no data file", () => {
  for (const f of ["app/page.tsx", ...files("app/components/hero-story")]) {
    if (/\.tsx?$/.test(f)) assert.doesNotMatch(readFileSync(f, "utf8"), /(from|import\(|require\(|fetch\()\s*["'`][^"'`]*(\.json|\.csv|public\/)/, f);
  }
});
