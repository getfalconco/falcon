// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/related.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formerNameOf, linksAsOf, roleOfRelation, type PitEdge } from "./links.ts";
import { RELATED_CAP, SOURCE_LABEL, industryPeers, rankGraphLinks, relatedAsOf, valueChainNeighbours } from "./related.ts";
import { auditTicker, sameCompany, type SecCompany } from "./ticker-audit.ts";
import { issuerInfo } from "../../../../../packages/engine/src/news/issuer.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PIT = (JSON.parse(fs.readFileSync(path.resolve(here, "../../../../../packages/engine/data/graph-pit.json"), "utf8")) as { edges: PitEdge[] }).edges;

// ---------------------------------------------------------------- ticker audit

const sec = (name: string, formerNames: SecCompany["formerNames"] = []): SecCompany => ({ cik: "1", name, exchange: "NYSE", formerNames });
const base = { firstSeen: "2026-03-25", listedFrom: null, firstFiled: "2009-11-03" };

test("audit: a filing's name that agrees with the SEC title is ok", () => {
  assert.equal(auditTicker({ ...base, toName: "NetApp, Inc.", ticker: "NTAP", sec: sec("NetApp, Inc.") }).verdict, "ok_name");
  assert.equal(auditTicker({ ...base, toName: "Dell EMC", ticker: "DELL", sec: sec("Dell Technologies Inc.") }).verdict, "ok_alias");
});

test("audit: P is Everpure, formerly Pure Storage: a renamed company, not a reused ticker", () => {
  const everpure = sec("Everpure, Inc.", [{ name: "Pure Storage, Inc.", from: "2015-05-15T04:00:00.000Z", to: "2026-01-09T05:00:00.000Z" }]);
  assert.equal(auditTicker({ ...base, toName: "Everpure, Inc.", ticker: "P", sec: everpure }).verdict, "ok_name");
  const r = auditTicker({ ...base, toName: "Pure Storage", ticker: "P", firstSeen: "2025-06-01", sec: everpure });
  assert.equal(r.verdict, "renamed");
  // The committed audit names P's former name, and the graph keeps P's link to NTAP.
  assert.equal(formerNameOf("P"), "Pure Storage");
  assert.ok(linksAsOf(PIT, "NTAP", "2026-12-01").some((l) => l.ticker === "P" && l.relation === "competitor"));
});

test("audit: a ticker reused after the link (another company's name) is dropped; the named company listing later is kept", () => {
  // Pandora Media named in 2016, ticker P now Everpure's since 2026: reused.
  const reused = auditTicker({ toName: "Pandora Media", ticker: "P", firstSeen: "2016-02-01", listedFrom: "2026-01-12", firstFiled: "2009-11-03", sec: sec("Everpure, Inc.", [{ name: "Pure Storage, Inc.", from: "2015", to: "2026-01-09" }]) });
  assert.equal(reused.verdict, "reused");
  // SpaceX named before its IPO took SPCX (bars before belonged to an ETF): the right company, listed later.
  const later = auditTicker({ toName: "Space Exploration Technologies Corp.", ticker: "SPCX", firstSeen: "2026-03-02", listedFrom: "2026-06-12", firstFiled: "2002-01-01", sec: sec("SPACE EXPLORATION TECHNOLOGIES CORP") });
  assert.equal(later.verdict, "listed_later");
  // SK hynix named in 2017, its US registrant first filed in 2026.
  assert.equal(auditTicker({ toName: "SK Hynix Inc.", ticker: "SKHY", firstSeen: "2017-03-01", listedFrom: null, firstFiled: "2026-03-24", sec: sec("SK hynix Inc.") }).verdict, "listed_later");
});

test("audit: unknown tickers and disagreeing names are flagged", () => {
  assert.equal(auditTicker({ ...base, toName: "Roku, Inc.", ticker: "ROKU", sec: null }).verdict, "not_listed");
  assert.equal(auditTicker({ ...base, toName: "American Express GBT", ticker: "AXP", sec: sec("AMERICAN EXPRESS CO") }).verdict, "mismatch");
  assert.equal(auditTicker({ ...base, toName: "Pandora Media", ticker: "P", sec: sec("Everpure, Inc.") }).verdict, "mismatch");
});

test("audit: abbreviations and run-together names match their SEC title", () => {
  assert.ok(sameCompany("UMC", "UNITED MICROELECTRONICS CORP"));
  assert.ok(sameCompany("Global Foundries", "GLOBALFOUNDRIES Inc."));
  assert.ok(!sameCompany("AMC", "UNITED MICROELECTRONICS CORP"));
  assert.ok(!sameCompany("Apple Hospitality", "Apple Inc."));
});

test("audit: the committed audit drops nothing it did not flag, and counts every link", () => {
  const a = JSON.parse(fs.readFileSync(path.resolve(here, "../../../../../packages/engine/data/graph-ticker-audit.json"), "utf8"));
  const total = ["ok_name", "ok_alias", "renamed", "listed_later", "reused", "not_listed", "mismatch"].reduce((s, k) => s + a.counts[k], 0);
  assert.equal(total, a.counts.links);
  for (const d of a.drop) assert.ok(["reused", "mismatch"].includes(d.verdict));
});

// ---------------------------------------------------------------- the helper's ranking

const edge = (from: string, to: string, category: string, tier = "marginal", firstSeen = "2025-01-01", basis = "source"): PitEdge => ({ id: `${from}:${category}:${to}`, from, to, toName: null, category, tier, firstSeen, endedAt: null, basis });
const TABLE: Record<string, readonly [number, number | null]> = {
  AAA: [3572, 30],
  BBB: [3572, 100], // same SIC, bigger
  CCC: [3572, 0.1], // same SIC, too small
  DDD: [3571, 500], // same industry group
  EEE: [7372, 900], // other industry
  FFF: [3576, 50], // networking: not in the storage group
  GGG: [3570, 40], // graph competitor, same group
  HHH: [5045, 20], // graph customer (distributor)
  III: [7372, 10], // graph partner, important
};

test("helper: peers are the same SIC by market cap, then the same industry group; tiny names left out", () => {
  const peers = industryPeers("AAA", TABLE, () => true).map((p) => p.ticker);
  assert.deepEqual(peers, ["BBB", "DDD", "GGG"]);
});

test("helper: graph links rank by tier (partners a step down), then same industry, then supplier/customer before competitor before partner", () => {
  const links = linksAsOf([edge("GGG", "AAA", "competitor"), edge("HHH", "AAA", "supplier"), edge("AAA", "III", "partner", "important"), edge("AAA", "EEE", "competitor")], "AAA", "2026-01-01");
  const sic = (t: string) => TABLE[t]?.[0] ?? null;
  assert.deepEqual(rankGraphLinks(links, 3572, sic).map((l) => `${l.ticker}:${l.relation}`), ["GGG:competitor", "HHH:customer", "EEE:competitor", "III:partner"]);
});

test("helper: graph links first, every source labelled, one slot per company, capped", () => {
  const edges = [edge("GGG", "AAA", "competitor"), edge("HHH", "AAA", "supplier")];
  const r = relatedAsOf(edges, "AAA", "2026-01-01", { industry: TABLE });
  assert.deepEqual(r.map((x) => x.ticker), ["GGG", "HHH", "BBB", "DDD"]);
  assert.deepEqual(r[0]!.sources, ["graph", "peer"]);
  assert.equal(r[0]!.sourceLabel, SOURCE_LABEL.graph);
  assert.equal(r[2]!.source, "peer");
  assert.equal(r[2]!.relation, "peer");
  assert.equal(r[2]!.firstSeen, "");
  assert.ok(r.every((x) => x.measurable));
  assert.equal(roleOfRelation("peer"), "peer");
  assert.equal(relatedAsOf(edges, "AAA", "2026-01-01", { industry: TABLE, cap: 3 }).length, 3);
  // A link stated after the story's date is not known yet; the peer stays.
  assert.ok(!relatedAsOf([edge("GGG", "AAA", "competitor", "marginal", "2026-06-01")], "AAA", "2026-01-01", { industry: TABLE }).some((x) => x.source === "graph"));
});

test("helper: value-chain neighbours come round robin over a theme's groups and respect the universe", () => {
  const all = valueChainNeighbours("TSLA", () => true).map((x) => x.ticker);
  assert.deepEqual(all.slice(0, 3), ["RIVN", "ALB", "CHPT"]);
  assert.ok(!all.includes("TSLA"));
  assert.ok(!valueChainNeighbours("TSLA", (t) => t !== "ALB").some((x) => x.ticker === "ALB"));
  assert.deepEqual(valueChainNeighbours("KO", () => true), []);
});

test("helper on the real graph: NTAP lists memory and NAND makers and the storage competitors", () => {
  const r = relatedAsOf(PIT, "NTAP", "2026-12-01");
  const t = r.map((x) => x.ticker);
  assert.equal(r.length, RELATED_CAP);
  for (const want of ["MU", "SNDK", "WDC", "P", "DELL", "HPE"]) assert.ok(t.includes(want), `${want} missing: ${t.join(" ")}`);
  // Graph links lead; P carries Pure Storage's name.
  const firstOther = r.findIndex((x) => x.source !== "graph");
  assert.ok(r.slice(firstOther).every((x) => x.source !== "graph"));
  assert.equal(r.find((x) => x.ticker === "P")!.formerName, "Pure Storage");
  assert.equal(r.find((x) => x.ticker === "MU")!.sourceLabel, SOURCE_LABEL.value_chain);
});

test("helper on the real graph: TSLA gets EV makers, lithium and charging", () => {
  const t = relatedAsOf(PIT, "TSLA", "2026-12-01").map((x) => x.ticker);
  assert.ok(t.includes("RIVN") && t.includes("XPEV"), t.join(" "));
  assert.ok(t.some((x) => ["ALB", "SQM", "LAC"].includes(x)), t.join(" "));
  assert.ok(t.some((x) => ["CHPT", "EVGO", "BLNK"].includes(x)), t.join(" "));
});

// ---------------------------------------------------------------- link hygiene

test("hygiene: another share class of the primary is never related; a spin-off is marked a corporate relation", () => {
  const industry = { WLY: [2731, 2.5], WLYB: [2731, 2.5], SCHL: [2731, 2.6], FDX: [4513, 60], FDXF: [4513, 15], UPS: [4513, 90] } as const;
  const issuer = issuerInfo({ "107140": ["JOHN WILEY & SONS, INC.", ["WLY", "WLYB"]], "1": ["SCHOLASTIC CORP", ["SCHL"]], "1048911": ["FEDEX CORP", ["FDX"]], "2082247": ["FedEx Freight Holding Company, Inc.", ["FDXF"]], "2": ["UNITED PARCEL SERVICE INC", ["UPS"]] });
  const wly = relatedAsOf([], "WLY", "2026-12-01", { industry, issuer });
  assert.deepEqual(wly.map((r) => r.ticker), ["SCHL"]);
  // Without issuer data the share class would come back as a peer.
  assert.ok(relatedAsOf([], "WLY", "2026-12-01", { industry }).some((r) => r.ticker === "WLYB"));
  const fdx = relatedAsOf([], "FDX", "2026-12-01", { industry, issuer });
  const fdxf = fdx.find((r) => r.ticker === "FDXF")!;
  assert.match(fdxf.corporateRelation ?? "", /spun off from FDX/);
  assert.match(fdxf.why, /^FDXF was spun off from FDX/);
  assert.equal(fdx.find((r) => r.ticker === "UPS")!.corporateRelation, undefined);
});
