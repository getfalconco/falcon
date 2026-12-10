// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/news/process/repeats.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { groupByLinkEvent, repeatsOf, type ClaimSighting } from "./repeats.ts";
import { independent } from "../../../../../packages/engine/src/news/link-learning.ts";
import { windowOf } from "../../../../../packages/engine/src/news/claim-score.ts";

// The ten SNPS > CDNS claims stored after Synopsys' Q4 report (news_claims 178 to 456, processing times as stored).
const at = ["2026-12-08T22:24:23Z", "2026-12-08T22:25:01Z", "2026-12-09T02:23:57Z", "2026-12-09T04:23:42Z", "2026-12-09T12:53:35Z", "2026-12-09T14:39:45Z", "2026-12-09T19:00:06Z", "2026-12-09T20:24:26Z", "2026-12-09T20:25:29Z", "2026-12-09T20:30:37Z"];
const snps: ClaimSighting[] = at.map((t, i) => ({ claimId: String(178 + i), storyId: `news:${i}`, primary: "SNPS", ticker: "CDNS", direction: "positive", windowSessions: 5, headline: `Synopsys story ${i}`, startsAfter: t, eventAt: t }));

test("repeats: ten stories on one Synopsys report are one SNPS > CDNS link and event", () => {
  const groups = groupByLinkEvent(snps);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.length, 10);
  const r = repeatsOf("news:6", snps).get("CDNS")!;
  assert.equal(r.stories, 10);
  assert.equal(r.link, "SNPS>CDNS:positive");
  assert.equal(r.windowStart, "2026-12-09");
  assert.equal(r.headlines[0], "Synopsys story 0");
});

test("repeats: the scorer's link record counts the same claims once (independent windows)", () => {
  const w = snps.map((c) => ({ key: "SNPS>CDNS:competitor", claimId: Number(c.claimId), ...(({ entry, exit }) => ({ windowStart: entry, windowEnd: exit }))(windowOf(c.startsAfter, 5)!) }));
  assert.equal(independent(w).length, 1);
});

test("repeats: another direction, another primary, a later event or one story twice are kept apart", () => {
  const other: ClaimSighting[] = [
    ...snps.slice(0, 2),
    { ...snps[0]!, claimId: "900", storyId: "news:neg", direction: "negative" },
    { ...snps[0]!, claimId: "901", storyId: "news:cdns", primary: "ANSS" },
    // Three weeks later: a new event.
    { ...snps[0]!, claimId: "902", storyId: "news:late", startsAfter: "2026-12-30T15:00:00Z", eventAt: "2026-12-30T15:00:00Z" },
    // The same story processed twice counts as one story.
    { ...snps[1]!, claimId: "903" },
  ];
  const groups = groupByLinkEvent(other);
  assert.equal(groups.length, 4);
  assert.equal(repeatsOf("news:0", other).get("CDNS")!.stories, 2);
  assert.equal(repeatsOf("news:late", other).get("CDNS")!.stories, 1);
});
