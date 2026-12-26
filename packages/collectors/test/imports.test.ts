// The package's own walls: sources stand alone, nothing leaves the package, nothing stores.
import assert from "node:assert/strict";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = path.join(ROOT, "src");

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
}

/** Every module a file names: static, re-export, dynamic, require. */
function specifiers(file: string): string[] {
  const text = fs.readFileSync(file, "utf8");
  return [...text.matchAll(/^\s*(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\b(?:import|require)\(\s*["']([^"']+)["']/gm)].map((m) => (m[1] ?? m[2] ?? m[3])!);
}

/** "sources/news", "analysis", "shared" or "" (cli.ts, index.ts and what they share). */
function area(file: string): string {
  const [top, name] = path.relative(SRC, file).split(path.sep);
  if (top === "sources") return `sources/${name}`;
  return top === "analysis" || top === "shared" ? top : "";
}

const ALL = [...files(SRC), ...files(path.join(ROOT, "scripts")), ...files(path.join(ROOT, "test"))];
const relative = files(SRC).flatMap((f) => specifiers(f).filter((s) => s.startsWith(".")).map((s) => ({ from: f, to: path.resolve(path.dirname(f), s) })));
const say = (x: { from: string; to: string }) => `${path.relative(ROOT, x.from)} -> ${path.relative(ROOT, x.to)}`;

test("the scan sees the imports", () => {
  assert.ok(ALL.length > 80);
  assert.ok(relative.length > 150);
});

test("a source imports its own folder and shared, never another source or analysis", () => {
  const bad = relative.filter((x) => area(x.from).startsWith("sources/") && area(x.to) !== area(x.from) && area(x.to) !== "shared");
  assert.deepEqual(bad.map(say), []);
});

test("analysis imports analysis and shared", () => {
  const bad = relative.filter((x) => area(x.from) === "analysis" && !["analysis", "shared"].includes(area(x.to)));
  assert.deepEqual(bad.map(say), []);
});

test("shared imports only shared", () => {
  const bad = relative.filter((x) => area(x.from) === "shared" && area(x.to) !== "shared");
  assert.deepEqual(bad.map(say), []);
});

test("nothing reaches outside the package, and the only packages are the ones declared", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  assert.deepEqual(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) => /^(pg|postgres|@supabase|next|@netlify|netlify|@falcon|@meridian)/.test(d)), []);
  assert.deepEqual(Object.values({ ...pkg.dependencies, ...pkg.devDependencies }).filter((v) => /^(workspace|file|link):/.test(v)), []);
  for (const f of ALL) {
    for (const s of specifiers(f)) {
      const at = `${path.relative(ROOT, f)}: ${s}`;
      if (s.startsWith(".")) assert.ok(!path.relative(ROOT, path.resolve(path.dirname(f), s)).startsWith(".."), at);
      else assert.ok(s.startsWith("node:") || builtinModules.includes(s) || Object.keys(pkg.dependencies).some((d) => s === d || s.startsWith(`${d}/`)), at);
    }
  }
});

test("src writes no file", () => {
  const WRITES = /\b(?:write(?:v|File)?(?:Sync)?|append(?:File)?(?:Sync)?|createWriteStream|mkdir(?:temp)?(?:Sync)?|rename(?:Sync)?|copyFile(?:Sync)?|open(?:Sync)?)\(/;
  const bad = files(SRC).filter((f) => {
    const text = fs.readFileSync(f, "utf8");
    return /from "node:fs/.test(text) && new RegExp(`\\bfs(?:p|\\.promises)?\\.${WRITES.source.slice(2)}`).test(text);
  });
  assert.deepEqual(bad.map((f) => path.relative(ROOT, f)), []);
});
