// Run: node --import tsx --test apps/web/lib/stock/profile.test.ts (tsx from packages/engine)
import assert from "node:assert/strict";
import { test } from "node:test";
import { factsFromSec, fiscalYearEndLabel, headquartersLabel, liveClaims, pickLinkedIn, pickWebsite, pickX, profileFromWikidata, titleCase, websiteDomain, wikidataTickers, type WikidataClaim } from "./profile";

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
    facts: { sector: null, industry: null, exchange: null, headquarters: null, fiscalYearEnd: null },
    source: "wikidata:Q182477",
  });
  assert.equal(profileFromWikidata("X", "Q1", {}).source, null);
});

test("SEC facts: labels from a submissions record, nulls when missing", () => {
  const sector = (sic: number) => (sic === 3674 ? "Information Technology" : null);
  const nvda = factsFromSec(
    {
      sic: "3674",
      sicDescription: "Semiconductors & Related Devices",
      exchanges: ["Nasdaq"],
      fiscalYearEnd: "0131",
      website: "",
      addresses: { business: { city: "SANTA CLARA", stateOrCountry: "CA", stateOrCountryDescription: "CA", isForeignLocation: null } },
    },
    sector,
  );
  assert.deepEqual(nvda, {
    facts: { sector: "Information Technology", industry: "Semiconductors & Related Devices", exchange: "Nasdaq", headquarters: "Santa Clara, CA", fiscalYearEnd: "January 31" },
    website: null,
  });
  assert.equal(factsFromSec({ website: "www.example.com" }, sector).website, "https://www.example.com/");
  assert.deepEqual(factsFromSec({}, sector).facts, { sector: null, industry: null, exchange: null, headquarters: null, fiscalYearEnd: null });
  assert.equal(headquartersLabel({ city: "TOKYO", stateOrCountry: "M0", stateOrCountryDescription: "Japan", isForeignLocation: 1 }), "Tokyo, Japan");
  assert.equal(fiscalYearEndLabel("1399"), null);
  assert.equal(titleCase("SERVICES-PREPACKAGED SOFTWARE"), "Services-Prepackaged Software");
});

test("tickers a Wikidata item lists on an exchange", () => {
  const listing = (t: string, ended = false): WikidataClaim => ({ rank: "normal", mainsnak: { datavalue: { value: { id: "Q82059" } } }, qualifiers: { P249: [{ datavalue: { value: t } }], ...(ended ? { P582: [{ datavalue: { value: "+2020" } }] } : {}) } });
  assert.deepEqual(wikidataTickers([listing("SPCX"), listing("OLD", true)]), ["SPCX"]);
  assert.deepEqual(wikidataTickers(undefined), []);
});
