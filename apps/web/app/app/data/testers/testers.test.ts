import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { cameBack, readTesters, type Tester } from "./testers";

const row = (id: string, email: string, days: string[] = [], more: object = {}) => ({ id, email, days, last_at: days[0] ? new Date(`${days[0]}T12:00:00Z`) : null, used: {}, feedback: [], ...more });
const OWNER = "11111111-1111-4111-8111-111111111111";
const ENV = { FALCON_TESTERS: "B@example.com, a@example.com a@example.com\nnew@example.com", ADMIN_USER_IDS: `${OWNER} not-an-id`, ADMIN_EMAILS: "owner@example.com" };

test("only the listed accounts are asked for, and those who never came are shown too", async () => {
  const asked: unknown[][] = [];
  const query = (async (_: string, params: unknown[]) => {
    asked.push(params);
    return [row(OWNER, "owner@example.com", ["2026-12-29"]), row("a", "A@example.com"), row("b", "b@example.com", ["2026-12-28"], { used: { "page events": 1200, "signed-in": 2, "page portfolio": 1, "page strange": 4 } })];
  }) as Query;
  const testers = await readTesters(query, ENV);
  assert.deepEqual(asked, [[["b@example.com", "a@example.com", "new@example.com", "owner@example.com"], [OWNER]]]);
  assert.deepEqual(testers.map((t) => [t.email, t.id !== null, t.owner]), [["b@example.com", true, false], ["A@example.com", true, false], ["new@example.com", false, false], ["owner@example.com", true, true]]);
  assert.deepEqual(testers[0].used, ["Signed in 2", "Portfolio page 1", "Events page 1,200"]);
});

test("who came back: 3 different days of the last 7, and the owner does not count", () => {
  const came = (days: string[], owner = false) => ({ owner, days }) as Tester;
  const now = new Date("2026-12-29T00:30:00Z");
  assert.equal(cameBack([came(["2026-12-29", "2026-12-26", "2026-12-23"])], now), 1, "the seventh day counts");
  assert.equal(cameBack([came(["2026-12-29", "2026-12-26", "2026-12-22"])], now), 0, "the eighth does not");
  assert.equal(cameBack([came(["2026-12-29", "2026-12-28"]), came([]), came(["2026-12-29", "2026-12-28", "2026-12-27", "2026-12-26"], true)], now), 0);
});

test("the page asks for the owner before anything else", () => {
  const page = readFileSync("app/app/data/testers/page.tsx", "utf8");
  assert.match(page, /export default async function \w+\(\) \{\s+await requireOwner\(\);/);
  assert.match(page, /const read = guarded\(requireOwner, readAny\);/);
});
