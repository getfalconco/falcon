// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/desk/app-actions.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ActionInputError,
  actionFromTool,
  actionLabel,
  actionTicker,
  appContextText,
  cleanAppContext,
  parseAppAction,
  meetQuestionText,
  portfolioWeightsText,
} from "./app-actions";
import { deskToolCommand } from "./tools/command";

test("tickers normalize to the graph's form and bad ones are refused", () => {
  assert.equal(actionTicker(" nvda "), "NVDA");
  assert.equal(actionTicker("$brk.b"), "BRK-B");
  assert.throws(() => actionTicker("Nvidia Corporation"), ActionInputError);
  assert.throws(() => actionTicker(42), ActionInputError);
});

test("action tools become checked actions", () => {
  assert.deepEqual(actionFromTool("open_ticker", { ticker: "aapl" }), { type: "open_ticker", ticker: "AAPL" });
  assert.deepEqual(actionFromTool("open_dashboard", {}), { type: "open_dashboard" });
  assert.deepEqual(actionFromTool("open_dashboard", { view: "sightings" }), { type: "open_sightings" });
  assert.throws(() => actionFromTool("show_in_graph", { ticker: "NVDA" }), ActionInputError, "the Graph moved to the admin");
  assert.throws(() => actionFromTool("open_sighting", { card_id: "bad id with spaces" }), ActionInputError);
  assert.throws(() => actionFromTool("delete_everything", {}), ActionInputError);
});

test("stream and storage actions are re-checked", () => {
  const a = actionFromTool("open_sighting", { card_id: "c1", title: "NVDA beat" });
  assert.deepEqual(parseAppAction(JSON.parse(JSON.stringify(a))), a);
  assert.equal(parseAppAction({ type: "trade", ticker: "NVDA" }), null);
  assert.equal(parseAppAction({ type: "open_ticker", ticker: "not a ticker" }), null);
  assert.equal(parseAppAction({ type: "show_in_graph", ticker: "NVDA" }), null, "stored Graph actions are dropped");
  assert.equal(parseAppAction(null), null);
});

test("labels and commands", () => {
  assert.equal(actionLabel(actionFromTool("open_ticker", { ticker: "NVDA" })), "Opened NVDA");
  assert.equal(deskToolCommand("falcon_graph", { ticker: "nvda" }).cmd, "/graph NVDA");
  assert.equal(deskToolCommand("falcon_sightings", { list: "opportunities" }).cmd, "/sightings opportunities");
  assert.equal(deskToolCommand("falcon_options", { ticker: "NVDA" }).cmd, "/options NVDA");
  assert.equal(deskToolCommand("falcon_options", { ticker: "aapl", detail: "surface" }).cmd, "/options AAPL surface");
  assert.equal(deskToolCommand("falcon_options", { ticker: "SOUN", detail: "smile", expiration: "2026-12-18", live: true }).cmd, "/options SOUN smile 2026-12-18 live");
  // Graph actions from sessions saved before the Graph moved to the admin keep their command line.
  assert.equal(deskToolCommand("show_in_graph", { ticker: "NVDA" }).cmd, "/show-graph NVDA");
});

test("app context is trimmed and described", () => {
  assert.equal(cleanAppContext("nope"), null);
  assert.equal(cleanAppContext({}), null);
  const c = cleanAppContext({ view: "Ticker page for NVDA", ticker: "nvda", tabs: ["NVDA", 3, "Graph"], focus: ["AAPL", "bad ticker!"], extra: "ignored", sighting: { id: "c1", title: "NVDA beat", ticker: "NVDA" } });
  assert.deepEqual(c, { view: "Ticker page for NVDA", ticker: "NVDA", tabs: ["NVDA", "Graph"], focus: ["AAPL"], sighting: { id: "c1", title: "NVDA beat", ticker: "NVDA" } });
  const text = appContextText(c);
  assert.match(text, /Company on screen: NVDA/);
  assert.match(text, /card_id c1/);
  assert.match(text, /Portfolio \(tickers the member imported, or their paper portfolio's\): AAPL/, "the focus field carries the portfolio");
  assert.equal(appContextText(null), "");
});

test("the sizes block gives whole percents only, never amounts, and names the paper portfolio", () => {
  const text = portfolioWeightsText(
    [
      { ticker: "NVDA", kind: "equity", weightPct: 31, unrealisedPct: 152 },
      { ticker: "INTC", kind: "equity", weightPct: -2, unrealisedPct: -71 },
      { ticker: "BTC", kind: "crypto", weightPct: 5, unrealisedPct: null },
      { ticker: "THYAO.IS", kind: "equity", weightPct: null, unrealisedPct: 4 },
    ],
    true,
  );
  assert.match(text, /NVDA 31%, \+152% vs cost; INTC -2%, -71% vs cost; BTC \(crypto\) 5%; THYAO\.IS no weight \(other currency\), \+4% vs cost/);
  assert.match(text, /none may be stated or guessed/);
  assert.match(text, /paper portfolio/);
  assert.doesNotMatch(text, /\$/, "no dollar sign anywhere");
  assert.equal(portfolioWeightsText([], false), "");
});

test("Meet Falcon's open question: the ticker and question, thesis_save with source meet; nothing without one", () => {
  const text = meetQuestionText({ ticker: "aapl", text: 'AAPL is down 12% from what you paid. Why did you "buy" it?' });
  assert.match(text, /not answered yet: "AAPL is down 12% from what you paid\. Why did you 'buy' it\?" \(about AAPL\)/);
  assert.match(text, /thesis_save with source "meet"/);
  assert.match(text, /Otherwise do not bring the question up/);
  assert.equal(meetQuestionText(null), "");
  assert.equal(meetQuestionText({ ticker: "not a ticker!", text: "Why?" }), "");
  assert.equal(meetQuestionText({ ticker: "AAPL", text: "  " }), "");
});
