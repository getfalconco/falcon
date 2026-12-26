import assert from "node:assert/strict";
import test from "node:test";
import { feedIndex, feedSymbols } from "../src/sources/news/market.ts";

const names = new Map([
  ["AAPL", "Apple Inc."],
  ["APLE", "Apple Hospitality REIT, Inc."],
  ["PINS", "Pinterest, Inc."],
  ["GPN", "GLOBAL PAYMENTS INC"],
  ["TGT", "TARGET CORP"],
  ["NVDA", "NVIDIA CORP"],
  ["DJT", "Trump Media & Technology Group Corp."],
  ["JMSB", "John Marshall Bancorp, Inc."],
  ["UNF", "UNIFIRST CORP"],
  ["GIC", "Global Industrial Co"],
  ["STZ", "CONSTELLATION BRANDS, INC."],
  ["CEG", "Constellation Energy Corp"],
]);
const universe = [...names.keys()].sort();
const trusted = new Set(["AAPL", "PINS", "GPN", "TGT", "NVDA", "DJT", "STZ", "CEG"]);
const index = feedIndex(universe, names, trusted);
const tag = (headline: string) => feedSymbols(index, new Set(universe), headline, names);

test("feedSymbols tags hot and warm names by their short names", () => {
  assert.deepEqual(tag("Pinterest gains amid renewed takeover speculation"), ["PINS"]);
  assert.deepEqual(tag("Global Payments gains amid conference cancellation"), ["GPN"]);
  assert.deepEqual(tag("Jensen Huang admitted that Nvidia chips had been diverted to China, lawmakers say"), ["NVDA"]);
});

test("feedSymbols skips headlines that name no company", () => {
  assert.deepEqual(tag("UAE pulls out of Sudan peace group as efforts to end war falter - Reuters"), []);
  assert.deepEqual(tag("Global industrial output slows for a third month"), []);
});

test("feedSymbols ignores everyday words and people's names that are also short names", () => {
  assert.deepEqual(tag("Goldman raises Nvidia price target to $250"), ["NVDA"]);
  assert.deepEqual(tag("Trump says US is not looking for an agreement with Iran - Reuters"), []);
});

test("feedSymbols gives a shared short name only to the company it fully names", () => {
  assert.deepEqual(tag("Apple unveils a cheaper iPhone"), ["AAPL"]);
  assert.deepEqual(tag("Constellation shares slide"), []);
  assert.deepEqual(tag("Constellation Energy to buy a gas plant"), ["CEG"]);
});

test("feedSymbols tags other universe companies by whole name or ticker form only", () => {
  assert.deepEqual(tag("John Marshall Bancorp, Eagle Financial get last regulatory approval for merger"), ["JMSB"]);
  assert.deepEqual(tag("UniFirst/Cintas deal spread widens on report FTC plans to sue"), []);
  assert.deepEqual(tag("Cintas deal for UniFirst (NYSE: UNF) faces FTC suit"), ["UNF"]);
});
