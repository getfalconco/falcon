/** What the page gets of the AI's forecast, when the formula's stays, and that the website cannot ask an AI. Numbers and names are invented. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { aiForecastOf, shownForecastOf } from "./ai";

const now = Date.parse("2026-12-30T12:00:00Z");
const said = (change: number, o: object = {}) => ({ change, low: -20, high: 30, price: 40 * (1 + change / 100), low_price: 32, high_price: 52, nothingNew: change === 0, reasons: change ? [{ text: "The plant opened \u2014 it is not in the figures \u00b7 yet.", sources: [{ id: "a", title: "INV 8-K: A plant", link: "https://www.sec.gov/a", date: "2026-12-28" }, { id: "b", title: "Bad", link: "javascript:alert(1)", date: "2026-12-28" }] }] : [], ...o });
const row = { cik: 1, day: "2026-12-29", until: "2027-12-29", close: 40, model: "m", prompt: "1", status: "forecast", why: ["filing", "price"], changed: Array.from({ length: 5 }, (_, i) => ({ title: `News ${i}`, link: `https://example.com/${i}`, date: "2026-12-29" })), previous: { day: "2026-12-20", change3: 2, change12: 4 }, months3: said(0), months12: said(10) };
const db = (rows: object[], finished: object[] = []) => (async (sql: string) => (sql.includes("to_regclass") ? [{ there: true }] : sql.includes("ai_forecast_record") ? finished : sql.includes("falcon.ai_forecasts") ? rows : [])) as Query;
const missing = (async (sql: string) => (sql.includes("to_regclass") ? [{ there: false }] : assert.fail(sql))) as Query;
const live = { now, env: { NODE_ENV: "production" }, local: () => assert.fail("read on a live server") };
/** The module remembers that the tables are there. */
const anew = () => {
  delete require.cache[require.resolve("./ai")];
  return require("./ai") as { aiForecastOf: typeof aiForecastOf; shownForecastOf: typeof shownForecastOf };
};

test("without the tables a live server has none, and a development server reads its own file: the newest that is a forecast", async () => {
  const { aiForecastOf } = anew();
  assert.equal(await aiForecastOf(missing, 1, live), null);
  const local = async () => [{ ...row, close: 39 }, row, { ...row, status: "rejected", months3: null, months12: null }, { ...row, cik: 2 }].map((r) => JSON.stringify(r)).join("\n");
  const got = await aiForecastOf(missing, "1", { now, env: { NODE_ENV: "development" }, local });
  assert.ok(got && "ai" in got && got.close === 40);
  assert.equal(await aiForecastOf(missing, 1, { now, env: { NODE_ENV: "development" }, local: () => Promise.reject(new Error("no file")) }), null);
});

test("the prices for the head and the chart, the reasons with safe links, and what it said before", async () => {
  const got = await aiForecastOf(db([row]), 1, live);
  assert.ok(got && !("none" in got) && got.ai);
  assert.deepEqual([got.day, got.until, got.close, got.months3, got.low, got.mid, got.high, got.rows, got.record], ["2026-12-29", "2027-12-29", 40, 40, 32, 44, 52, [], null]);
  assert.deepEqual(got.ai.months12.reasons, [{ text: "The plant opened, it is not in the figures, yet.", sources: [{ title: "INV 8-K: A plant", link: "https://www.sec.gov/a", date: "2026-12-28" }, { title: "Bad", link: null, date: "2026-12-28" }] }]);
  assert.deepEqual([got.ai.months3.nothingNew, got.ai.before!.news.length, got.ai.before!.moved, got.ai.before!.months12], [true, 3, true, 4]);
  const later = await aiForecastOf(db([row], [{ compared: 41, ai_error: 0.12, formula_error: 0.14, no_change_error: 0.121 }]), 1, live);
  assert.equal(later && "record" in later && later.record, "3 months: 41 finished, middle error 12%, formula 14%, no change 12%");
});

test("the formula's stays where the AI has none, or an old one", async () => {
  for (const rows of [[], [{ ...row, day: "2026-09-01" }]]) assert.deepEqual(await shownForecastOf(db(rows), 1, live), { none: "none is made yet" });
  // A database that does not answer is no "none".
  await assert.rejects(aiForecastOf((async () => Promise.reject(new Error("no connection"))) as Query, 1, live), /no connection/);
});

test("the website cannot ask an AI: it has no client, no key and loads nothing that has one", () => {
  const files = ["app", "lib"].flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name))).filter((name) => /\.(tsx?|mjs|js)$/.test(name) && !/\.test\.tsx?$/.test(name)).concat("middleware.ts", "next.config.mjs");
  assert.ok(files.length > 200);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const loads = [...text.matchAll(/(?:from|import|require)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
    assert.ok(!loads.some((name) => /anthropic|openai|openrouter|data-jobs|@falcon\/collectors/i.test(name)), file);
    assert.doesNotMatch(text, /ANTHROPIC_API_KEY|OPENROUTER_API_KEY|api\.anthropic\.com/, file);
  }
  const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, Record<string, string>>;
  assert.ok(!Object.keys({ ...dependencies, ...devDependencies }).some((name) => /anthropic|openai|data-jobs|collectors/.test(name)));
});
