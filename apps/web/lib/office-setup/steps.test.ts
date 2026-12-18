// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/office-setup/steps.test.ts
// The office setup run with the model stood in for: no network, nothing paid.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefFromHoldings, SETUP_RUN_CAP_USD, type PriorWork, type SetupBrief } from "./shared";
import {
  SCHEMAS,
  agentForKey,
  buildBook,
  buildPlan,
  cleanBrief,
  cleanMarketFacts,
  cleanSetup,
  codeChecks,
  kindOf,
  marketFactsFrom,
  mockAnswer,
  rawOf,
  renderSections,
  sectionsOf,
  systemFor,
  userFor,
  withMarketFacts,
  type StepInput,
} from "./steps";
import { ceilingOf, claimStep, signRun, verifyRun } from "./server";

const AT = "2026-12-18T15:00:00.000Z";

const brief: SetupBrief = {
  accounts: [{ name: "Individual", broker: "Robinhood", cash: 10_000, currency: "USD" }],
  positions: [
    { ticker: "NVDA", symbol: "NVDA", name: "NVIDIA Corp", kind: "stock", value: 30_000, dayChangePct: 1.5, unrealizedPct: 40, currency: "USD" },
    { ticker: "AAPL", symbol: "AAPL", name: "Apple Inc.", kind: "stock", value: 10_000, dayChangePct: -0.5, unrealizedPct: 5, currency: "USD" },
    { ticker: "JPM", symbol: "JPM", name: "JPMorgan Chase", kind: "stock", value: 5_000, dayChangePct: null, unrealizedPct: null, currency: "USD" },
    { ticker: "QQQ", symbol: "QQQ", name: "Invesco QQQ Trust", kind: "etf", value: 5_000, dayChangePct: 0.2, unrealizedPct: 3, currency: "USD" },
    { ticker: null, symbol: "BTC", name: "Bitcoin", kind: "crypto", value: null, dayChangePct: null, unrealizedPct: null, currency: "USD" },
  ],
  benchmark: { symbol: "SPY", from: "2026-11-14", changePct: 2 },
  asOf: AT,
};

const setup = {
  version: 1,
  portfolio: { accountIds: ["a"], watch: ["XOM", "bad ticker"] },
  investing: { holding: "months", instruments: ["stocks", "etfs"], benchmark: "sp500", currency: "USD" },
  watching: { topics: ["earnings", "macro"], explainTerms: false },
  notes: { morningNote: "16:30", timeZone: "Europe/Istanbul", alerts: "important", language: "en", length: "short" },
};

function input(key: string, prior: StepInput["prior"] = []): StepInput {
  const book = buildBook(brief);
  const profile = cleanSetup(setup);
  return { key, brief, profile, book, facts: book.facts, prior, plan: buildPlan(brief, profile.watch).map((p) => p.key), runAt: AT };
}

test("the plan follows the org chart, with an analyst per held or watched sector", () => {
  const plan = buildPlan(brief, ["XOM"]);
  const keys = plan.map((p) => p.key);
  assert.deepEqual(keys, [
    "data",
    "research:Information Technology",
    "research:Financials",
    "research:Energy",
    "quant",
    "macro",
    "committee",
    "pm",
    "risk",
    "trading",
    "operations",
    "ir",
    "compliance",
  ]);
  assert.equal(plan[1]!.agent?.name, "Arjun Mehta");
  assert.equal(plan.find((p) => p.key === "macro")!.departmentName, "Macro / strategy");
});

test("no stocks: the analysts' slot is skipped without a call", () => {
  const plan = buildPlan({ ...brief, positions: [] }, []);
  const research = plan.find((p) => p.key.startsWith("research"))!;
  assert.equal(research.key, "research:none");
  assert.ok(research.skipped);
  assert.equal(research.agent, null);
});

test("facts come from the holdings: weights, the watch lines and code's checks", () => {
  const book = buildBook(brief);
  const weight = book.facts.find((f) => f.label === "NVDA weight")!;
  assert.equal(weight.value, 0.6); // 30k of 50k gross
  assert.ok(book.checks.some((c) => c.startsWith("NVDA weight {")));
  assert.ok(book.checks.some((c) => c.startsWith("BTC has no current value")));
  assert.ok(book.checks.some((c) => c.startsWith("Information Technology weight {")));
  // The same brief always gives the same ids.
  assert.deepEqual(buildBook(brief).facts, book.facts);
});

test("market facts continue the numbering, and only a matching list comes back from the browser", () => {
  const book = buildBook(brief);
  const market = withMarketFacts(book.facts, marketFactsFrom({ SPY: { price: 600, changePct: 0.4, at: Date.parse(AT) } }, [], AT)).slice(book.facts.length);
  assert.equal(market[0]!.id, `F${book.facts.length + 1}`);
  assert.deepEqual(cleanMarketFacts(market, book.facts), market);
  assert.deepEqual(cleanMarketFacts([{ ...market[0]!, id: "F1" }], book.facts), []);
});

test("settings become plain lines; bad values are dropped", () => {
  const p = cleanSetup(setup);
  assert.deepEqual(p.watch, ["XOM"]);
  assert.ok(p.lines.includes("Usually holds a stock for: Months"));
  assert.ok(p.lines.some((l) => l.startsWith("Morning note at 16:30 (Europe/Istanbul)")));
  assert.deepEqual(cleanSetup("nonsense").lines, []);
});

test("the brief from the browser is clipped and checked", () => {
  const b = cleanBrief({ positions: [{ symbol: "X", kind: "weird", value: "5" }, { nope: 1 }], accounts: [{ name: "A", cash: Infinity }], asOf: "bad" });
  assert.equal(b.positions.length, 1);
  assert.equal(b.positions[0]!.kind, "other");
  assert.equal(b.positions[0]!.value, null);
  assert.equal(b.accounts[0]!.cash, null);
});

test("briefFromHoldings keeps only the included accounts", () => {
  const data = {
    accounts: [
      { id: "a", name: "One", institution: "Robinhood", cash: 1, currency: "USD" },
      { id: "b", name: "Two", institution: null, cash: 2, currency: "USD" },
    ],
    positions: [
      { accountId: "a", ticker: "AAPL", symbol: "AAPL", name: "Apple", kind: "stock", value: 10, dayChangePct: 1, unrealizedPct: 2, currency: "USD" },
      { accountId: "b", ticker: "MSFT", symbol: "MSFT", name: "Microsoft", kind: "stock", value: 20, dayChangePct: 1, unrealizedPct: 2, currency: "USD" },
    ],
    benchmark: null,
    at: Date.parse(AT),
  } as unknown as Parameters<typeof briefFromHoldings>[0];
  const b = briefFromHoldings(data, ["a"]);
  assert.deepEqual(
    b.positions.map((p) => p.ticker),
    ["AAPL"],
  );
  assert.equal(b.accounts.length, 1);
});

test("every step's prompt carries the rules, the facts and the earlier desks; answers render and check", () => {
  const book = buildBook(brief);
  const prior: PriorWork[] = [];
  for (const key of input("data").plan) {
    const kind = kindOf(key)!;
    const x = input(key, prior);
    const agent = agentForKey(key)!;
    const system = systemFor(kind, agent);
    const user = userFor(kind, x);
    assert.match(system, /Never write a figure of your own/);
    assert.match(user, /FACTS \(cite as \{F#\}\)/);
    if (prior.length) assert.match(user, /## Data \(Nora Vale/);
    assert.ok((SCHEMAS[kind] as { required: string[] }).required.includes("reasoning"));
    const sections = sectionsOf(kind, mockAnswer(kind, x));
    const raw = rawOf(sections);
    const shown = renderSections(sections, book.facts);
    assert.ok(!JSON.stringify(shown).includes("{F"), `${key} renders every fact`);
    const notes = codeChecks(key, raw, book.facts, book, x.profile.watch);
    assert.ok(notes.length > 0);
    prior.push({ key, raw });
  }
});

test("code's compliance flags a figure without a fact, a made-up fact, a dash and a stranger", () => {
  const book = buildBook(brief);
  const notes = codeChecks("pm", "Focus:\n- TSLA, watch: up 12% this year {F999} — big", book.facts, book, []);
  const text = notes.map((n) => n.text).join(" ");
  assert.match(text, /12%/);
  assert.match(text, /F999/);
  assert.match(text, /em dash/);
  assert.match(text, /TSLA/);
  assert.ok(notes.every((n) => n.severity !== "ok"));
  const withOption = buildBook({ ...brief, positions: [...brief.positions, { ticker: "NVDA", symbol: "NVDA261218C00150000", name: "NVDA call", kind: "option", value: 4, dayChangePct: null, unrealizedPct: null, currency: "USD" }] });
  assert.equal(codeChecks("pm", "Focus:\n- NVDA261218C00150000, review: expiring.", withOption.facts, withOption, [])[0]!.severity, "ok");
  const clean = codeChecks("pm", "First view: hold {F1}.", book.facts, book, []);
  assert.equal(clean[0]!.severity, "ok");
});

test("the cap: a run's ceilings stay under the limit, and the ceiling is above the fund's estimate", () => {
  let total = 0;
  for (const key of input("data").plan) {
    const kind = kindOf(key)!;
    const x = input(key);
    const agent = agentForKey(key)!;
    total += ceilingOf(agent, systemFor(kind, agent).length + userFor(kind, x).length + JSON.stringify(SCHEMAS[kind]).length + 18_000);
  }
  assert.ok(total < SETUP_RUN_CAP_USD, `worst case of a full run ${total.toFixed(3)} stays under the cap`);
});

test("the run token: signed, bound to the member, expires; a step runs once per instance", () => {
  const t = signRun({ r: "run1", p: ["data"], n: 0, s: 0.1, m: false }, "secret", "user-1", 0);
  assert.deepEqual(verifyRun(t, "secret", "user-1", 1000), { r: "run1", p: ["data"], n: 0, s: 0.1, m: false });
  assert.equal(verifyRun(t, "secret", "user-2", 1000), null);
  assert.equal(verifyRun(t, "other", "user-1", 1000), null);
  assert.equal(verifyRun(t, "secret", "user-1", 31 * 60_000), null);
  const [body, mac] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), s: 0 })).toString("base64url");
  assert.equal(verifyRun(`${forged}.${mac}`, "secret", "user-1", 1000), null);
  assert.equal(claimStep("run-x", 0), true);
  assert.equal(claimStep("run-x", 0), false);
});
