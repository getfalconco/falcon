// Run: pnpm --filter web test
// Only the terms, the privacy page and Agree.tsx say that the money is virtual (CLAUDE.md). Comments may.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const FOLDERS = ["app/app", "app/account", "lib", "../../packages/data-jobs/src"];

/** Every text in a file that could be shown: strings, templates and what stands between tags. */
function textsOf(file: string, source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

const tells = (file: string, source: string) => textsOf(file, source).filter((text) => /virtual|test\s+version|In demo portfolio/i.test(text));

test("nothing in the app or its emails says that the money is virtual", () => {
  assert.equal(tells("a.tsx", "const a = <p title={`${b} virtual`}>Virtual money{/* virtual */}</p>; // virtual").length, 2);
  const files = FOLDERS.flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name)));
  const shown = files.filter((file) => /\.tsx?$/.test(file) && !/\.(test|fixture)\.tsx?$/.test(file) && !file.endsWith("Agree.tsx"));
  assert.ok(shown.length > 100);
  assert.deepEqual(shown.flatMap((file) => tells(file, readFileSync(file, "utf8")).map((text) => `${file}: ${text}`)), []);
});
