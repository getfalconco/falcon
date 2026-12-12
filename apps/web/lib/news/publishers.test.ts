// Run: node --import tsx --test apps/web/lib/news/publishers.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import { PUBLISHER_DOMAIN_SET, iconLinks, publisherDomain } from "./publishers";

test("stored sources map to their home domains", () => {
  for (const [source, domain] of [
    ["Yahoo", "finance.yahoo.com"],
    ["Benzinga", "benzinga.com"],
    ["SeekingAlpha", "seekingalpha.com"],
    ["Fintel", "fintel.io"],
    ["ChartMill", "chartmill.com"],
    ["CNBC", "cnbc.com"],
    ["Reuters", "reuters.com"],
    ["BusinessWire", "businesswire.com"],
    ["Bloomberg", "bloomberg.com"],
    ["Barron's", "barrons.com"],
    ["Investing.com", "investing.com"],
    ["The Motley Fool", "fool.com"],
    ["PR Newswire", "prnewswire.com"],
  ] as const) {
    assert.equal(publisherDomain(source), domain, source);
  }
  assert.equal(publisherDomain("Some Blog"), null);
  assert.equal(publisherDomain(""), null);
  assert.ok(PUBLISHER_DOMAIN_SET.has("sec.gov"));
  assert.ok(!PUBLISHER_DOMAIN_SET.has("evil.com"));
});

test("icon links: apple-touch-icon first, larger first, SVG skipped", () => {
  const html = `<head>
    <link rel="icon" href="/favicon.ico">
    <link rel="icon" type="image/svg+xml" href="/icon.svg">
    <link rel="icon" sizes="32x32" href="/icon-32.png">
    <link rel='apple-touch-icon' sizes='152x152' href='/touch-152.png'>
    <link rel="apple-touch-icon" sizes="180x180" href="https://cdn.example.com/touch.png?v=1&amp;x=2">
    <link rel="stylesheet" href="/a.css">
  </head>`;
  assert.deepEqual(iconLinks(html), ["https://cdn.example.com/touch.png?v=1&x=2", "/touch-152.png", "/icon-32.png", "/favicon.ico"]);
  assert.deepEqual(iconLinks("<p>no links</p>"), []);
});
