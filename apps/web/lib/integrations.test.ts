// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/integrations.test.ts
// The Integrations page's broker list: matches the marquee's brokers, every icon exists, search and region filter.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BROKERS, brokerDescription, filterBrokers } from "./integrations";

const WEB = join(__dirname, "..");

test("the list is exactly the README's brokers, each with a local icon", () => {
  const readme = readFileSync(join(WEB, "public/brokers/README.txt"), "utf8");
  const slugs = readme.split("\n").find((l) => l.startsWith("robinhood"))!.trim().split(/\s+/);
  assert.deepEqual(BROKERS.map((b) => b.slug), slugs);
  for (const b of BROKERS) assert.ok(existsSync(join(WEB, "public", b.icon.src)), b.icon.src);
});

test("descriptions: one factual line, no em dash", () => {
  assert.equal(brokerDescription({ name: "Robinhood" }), "Import your Robinhood positions. Read-only.");
  for (const b of BROKERS) assert.equal(brokerDescription(b).includes("—"), false);
});

test("search: by name, case and punctuation ignored; regions narrow it", () => {
  const names = (q: string, r: string[] = []) => filterBrokers(BROKERS, q, new Set(r as never[])).map((b) => b.name);
  assert.equal(names("").length, 12);
  assert.deepEqual(names("etrade"), ["E*TRADE"]);
  assert.deepEqual(names("E*T"), ["E*TRADE"]);
  assert.deepEqual(names("interactive"), ["Interactive Brokers"]);
  assert.deepEqual(names("212"), ["Trading 212"]);
  assert.deepEqual(names("nothing like it"), []);
  assert.deepEqual(names("", ["canada"]), ["Interactive Brokers", "Webull", "Questrade", "Wealthsimple"]);
  assert.deepEqual(names("", ["europe"]), ["Interactive Brokers", "Trading 212"]);
  assert.deepEqual(names("web", ["europe"]), []);
});
