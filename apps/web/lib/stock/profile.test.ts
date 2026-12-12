// Run: node --import tsx --test apps/web/lib/stock/profile.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import { liveClaims, pickLinkedIn, pickWebsite, pickX, profileFromWikidata, websiteDomain, type WikidataClaim } from "./profile";

const claim = (value: string, extra: Partial<WikidataClaim> = {}): WikidataClaim => ({ rank: "normal", mainsnak: { datavalue: { value } }, ...extra });
const lang = (id: string) => ({ P407: [{ datavalue: { value: { id } } }] });

test("website: preferred first, then English or no language, then a home page, then the shortest", () => {
  assert.equal(pickWebsite([claim("https://www.nvidia.com/zh-tw/"), claim("https://www.nvidia.com/"), claim("https://www.nvidia.cn/")]), "https://www.nvidia.com/");
  assert.equal(pickWebsite([claim("https://apple.com/de/", { qualifiers: lang("Q188") }), claim("https://apple.com/", { qualifiers: lang("Q1860") })]), "https://apple.com/");
  assert.equal(pickWebsite([claim("https://a.example.com/"), claim("https://example.com/en", { rank: "preferred" })]), "https://example.com/en");
  assert.equal(pickWebsite([claim("https://old.example.com/", { rank: "deprecated" })]), null);
  assert.equal(pickWebsite([claim("ftp://example.com/"), claim("not a url")]), null);
  assert.equal(pickWebsite(undefined), null);
  assert.equal(websiteDomain("https://www.nvidia.com/"), "nvidia.com");
  assert.equal(websiteDomain(null), null);
});

test("socials: live claims only, valid handles and ids", () => {
  const ended: WikidataClaim = claim("OldHandle", { qualifiers: { P582: [{ datavalue: { value: "+2020-01-01T00:00:00Z" } }] } });
  assert.equal(liveClaims([ended]).length, 0);
  assert.equal(pickX([ended, claim("Apple"), claim("AppleSupport")]), "https://x.com/Apple");
  assert.equal(pickX([claim("bad handle!")]), null);
  assert.equal(pickLinkedIn([claim("nvidia")]), "https://www.linkedin.com/company/nvidia");
  assert.equal(pickLinkedIn([]), null);
});

test("profile from claims, source only when something was found", () => {
  const p = profileFromWikidata("NVDA", "Q182477", { P856: [claim("https://www.nvidia.com/")], P2002: [claim("nvidia")], P4264: [claim("nvidia")] });
  assert.deepEqual(p, {
    ticker: "NVDA",
    website: "https://www.nvidia.com/",
    domain: "nvidia.com",
    x: "https://x.com/nvidia",
    linkedin: "https://www.linkedin.com/company/nvidia",
    description: null,
    source: "wikidata:Q182477",
  });
  assert.equal(profileFromWikidata("X", "Q1", {}).source, null);
});
