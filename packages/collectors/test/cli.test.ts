// The command line: usage, NDJSON in and out, and no spending without --max-usd. No network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { COMMANDS, helpText, main, type Io } from "../src/cli.ts";
import { parseLines, Rows } from "../src/rows.ts";
import { databentoClient } from "../src/shared/databento.ts";

function io(env: Io["env"] = {}) {
  const rows: Array<{ kind: string; data: unknown }> = [];
  const logs: string[] = [];
  return { rows, logs, io: { env, row: (kind: string, data: unknown) => void rows.push({ kind, data }), log: (l: string) => void logs.push(l), signal: new AbortController().signal } };
}
const tmp = (t: { after: (f: () => void) => void }, text: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "collect-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "in.ndjson"), text);
  return dir;
};
const line = (kind: string, data: unknown) => `${JSON.stringify({ kind, data })}\n`;

test("--help lists every collector, and each has its own", async () => {
  const x = io();
  assert.equal(await main(["--help"], x.io), 0);
  for (const name of Object.keys(COMMANDS)) {
    assert.match(x.logs[0]!, new RegExp(`^  ${name} `, "m"));
    assert.match(helpText(name), /--env-file/);
  }
  assert.match(helpText("options"), /--max-usd/);
  assert.equal(await main([], io().io), 2);
  assert.equal(await main(["nope"], io().io), 2);
});

test("wrong options and missing keys end with a message, never a value", async () => {
  for (const args of [["news", "--limit", "x"], ["news", "--since", "yesterday"], ["news", "--what"], ["options", "--max-usd", "0"], ["chokepoints", "--gates", "x"], ["calendar", "--types", "x"], ["classify"]]) {
    const x = io({ FINNHUB_API_KEY: "sekret", DATABENTO_API_KEY: "sekret" });
    assert.equal(await main(args, x.io), 2, args.join(" "));
    assert.doesNotMatch(x.logs.join("\n"), /sekret/);
  }
  const x = io();
  assert.equal(await main(["news"], x.io), 1);
  assert.deepEqual(x.logs, ["news: FINNHUB_API_KEY is not set"]);
});

test("rows: other text is skipped, the last next wins, a cut line is ignored", () => {
  const lines = parseLines(`> @falcon/collectors@0.1.0 collect\n${line("bar", { a: 1 })}${line("next", { n: 1 })}${line("next", { n: 2 })}{"kind":"bar","da`);
  const rows = new Rows(lines);
  assert.deepEqual(rows.of("bar"), [{ a: 1 }]);
  assert.deepEqual(rows.next(), { n: 2 });
  assert.equal(new Rows([]).next(), null);
});

test("news: ids and cursor of --previous are used, --env-file fills the keys, new rows and next come out", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const at = Math.floor(Date.now() / 1000) - 3600;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url instanceof Request ? url.url : url);
    asked.push(u);
    if (u.includes("company_tickers_exchange")) return Response.json({ fields: ["cik", "name", "ticker", "exchange"], data: [[320193, "Apple Inc.", "AAPL", "Nasdaq"]] });
    return Response.json([1, 2].map((id) => ({ id, headline: `Apple opens plant ${id}`, summary: "", source: "Yahoo", url: `https://example.com/${id}`, datetime: at, related: "AAPL" })));
  }) as typeof fetch;
  const dir = tmp(t, line("article", { id: 1 }) + line("next", { lastSymbol: "AAPL", tick: 3, universe: ["AAPL"] }));
  fs.writeFileSync(path.join(dir, "keys.env"), 'FINNHUB_API_KEY="k1"\n');
  const x = io({});
  assert.equal(await main(["news", "--symbols", "aapl", "--previous", "in.ndjson", "--env-file", "keys.env"], x.io, dir), 0, x.logs.join("\n"));
  assert.deepEqual(x.rows.map((r) => r.kind), ["article", "next"]);
  assert.equal((x.rows[0]!.data as { id: number }).id, 2);
  assert.deepEqual(x.logs.filter((l) => l.includes("k1")), []);
  assert.ok(asked.some((u) => u.includes("symbol=AAPL")));
});

test("classify and process without --max-usd print an estimate and call no model", async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url instanceof Request ? url.url : url);
    assert.match(u, /^https:\/\/www\.sec\.gov\/files\//, "only SEC's free company list may be read");
    return Response.json({ fields: ["cik", "name", "ticker", "exchange"], data: [[320193, "Apple Inc.", "AAPL", "Nasdaq"]] });
  }) as typeof fetch;
  const story = { id: "news:1", kind: "news", headline: "Apple cuts its outlook", publishedAt: "2026-12-24T15:00:00.000Z", symbols: ["AAPL"] };
  const dir = tmp(
    t,
    line("article", { id: 1, symbols: ["AAPL"], headline: "Apple cuts its outlook for the holiday quarter", summary: "Apple lowered guidance.", source: "Yahoo", url: "https://example.com/1", publishedAt: "2026-12-24T15:00:00.000Z" }) +
      line("story", story) +
      line("label", { storyId: "news:1", status: "ok", label: { impact: "high" } }),
  );
  const c = io({ ANTHROPIC_API_KEY: "k" });
  assert.equal(await main(["classify", "--in", "in.ndjson"], c.io, dir), 0, c.logs.join("\n"));
  assert.match(c.logs.at(-1)!, /1 for the model: about \$0\.\d+, at most \$0\.\d+ \(dry run/);
  const p = io({ ANTHROPIC_API_KEY: "k" });
  assert.equal(await main(["process", "--in", "in.ndjson"], p.io, dir), 0, p.logs.join("\n"));
  assert.match(p.logs.at(-1)!, /1 stories: about \$0\.09/);
  assert.deepEqual([...c.rows, ...p.rows], []);
});

test("--redo-free takes only what a free model wrote and Claude has not replaced; its dry run asks no model either", async (t) => {
  t.mock.method(globalThis, "fetch", (async (url: string | URL | Request) => {
    assert.match(String(url instanceof Request ? url.url : url), /^https:\/\/www\.sec\.gov\/files\//, "only SEC's free company list may be read");
    return Response.json({ fields: ["cik", "name", "ticker", "exchange"], data: [[320193, "Apple Inc.", "AAPL", "Nasdaq"]] });
  }) as typeof fetch);
  const headlines = ["Apple cuts its outlook for the holiday quarter", "Apple names a new finance chief", "Apple settles a patent case in Texas"];
  const articles = headlines.map((headline, i) => ({ id: i + 1, symbols: ["AAPL"], headline, summary: "", source: "Yahoo", url: `https://example.com/${i + 1}`, publishedAt: "2026-12-24T15:00:00.000Z" }));
  const label = (id: number, free: boolean) => line("label", { storyId: `news:${id}`, model: free ? "a/b:free" : "claude-haiku-5-5", ...(free ? { service: "openrouter" } : {}), status: "ok", label: { impact: "high" } });
  const known = articles.map((a) => ({ id: `news:${a.id}`, kind: "news", headline: a.headline, url: a.url, symbols: a.symbols, publishedAt: a.publishedAt }));
  const dir = tmp(t, articles.map((a) => line("article", a)).join("") + known.map((k) => line("story", k)).join(""));
  // 1 is Claude's, 2 a free model's, 3 was a free model's and is Claude's now.
  fs.writeFileSync(path.join(dir, "labels.ndjson"), label(1, false) + label(2, true) + label(3, false) + label(3, true) + line("next", { known, highs: {} }));
  const env = { ANTHROPIC_API_KEY: "k", OPENROUTER_API_KEY: "k" };
  const c = io(env);
  assert.equal(await main(["classify", "--in", "in.ndjson", "--previous", "labels.ndjson", "--redo-free"], c.io, dir), 0, c.logs.join("\n"));
  assert.match(c.logs.at(-1)!, /^(classify: )?1 stories, 1 for the model/);
  const analysis = (id: number, free: boolean) => line("analysis", { info: {}, result: { storyId: `news:${id}`, ...(free ? { service: "openrouter" } : {}) } });
  fs.writeFileSync(path.join(dir, "analyses.ndjson"), analysis(1, false) + analysis(2, true));
  const p = io(env);
  assert.equal(await main(["process", "--in", "in.ndjson", "--previous", "analyses.ndjson", "--redo-free"], p.io, dir), 0, p.logs.join("\n"));
  assert.match(p.logs.at(-1)!, /1 stories: about/);
  fs.writeFileSync(path.join(dir, "claude.ndjson"), label(1, false));
  const none = io(env);
  assert.notEqual(await main(["classify", "--in", "in.ndjson", "--previous", "claude.ndjson", "--redo-free"], none.io, dir), 0);
});

test("a Databento client made with 0 dollars cannot buy", async () => {
  const client = databentoClient({ DATABENTO_API_KEY: "k" }, 0);
  assert.equal(client.guard.leftUsd, 0);
  assert.throws(() => databentoClient({}, 5), /DATABENTO_API_KEY is not set/);
});
