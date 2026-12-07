import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { attachNewsLabels, labelFilterSql, labelsFromSample, parseLabelFilter, readNewsLabels } from "./labels.ts";
import { countNews, readNewsPage } from "./store.ts";

type Call = { sql: string; args: unknown[] };

/** A pg pool stand-in: `answer` gets each query and returns its rows, or throws. */
function fakePool(answer: (sql: string, args: unknown[]) => unknown[]) {
  const calls: Call[] = [];
  const pool = {
    calls,
    async query(sql: string, args: unknown[] = []) {
      calls.push({ sql, args });
      return { rows: answer(sql, args) };
    },
  };
  return pool;
}

const missingTable = () => {
  throw Object.assign(new Error('relation "news_story_sources" does not exist'), { code: "42P01" });
};

const labelRow = (table: string, id: number, impact: string | null, extra: Record<string, unknown> = {}) => ({
  source_table: table,
  source_id: String(id),
  impact,
  event_type: "earnings_result",
  affected: [{ ticker: "mrvl", role: "primary", direction: "negative", channel: "sentiment" }],
  summary: "Marvell guided below estimates.",
  prompt_version: "news-v1.0",
  ...extra,
});

test("readNewsLabels reads a page's labels in one query keyed by article and filing ids", async () => {
  const pool = fakePool(() => [labelRow("news_items", 1, "high"), labelRow("news_filings", 1_000_000_000_000_002, "low"), labelRow("news_items", 3, null)]);
  const labels = await readNewsLabels(pool as never, [
    { kind: "news", id: 1 },
    { kind: "filing", id: 1_000_000_000_000_002 },
    { kind: "news", id: 3 },
    { kind: "news", id: 4 },
  ]);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0].sql, /distinct on \(l\.source_table, l\.source_id\)/);
  assert.match(pool.calls[0].sql, /order by l\.source_table, l\.source_id, c\.created_at desc, c\.id desc/);
  assert.deepEqual(pool.calls[0].args, [[1, 3, 4], [1_000_000_000_000_002]]);
  assert.deepEqual([...labels.keys()].sort(), ["filing:1000000000000002", "news:1"]);
  assert.deepEqual(labels.get("news:1"), {
    impact: "high",
    eventType: "earnings_result",
    affected: [{ ticker: "MRVL", role: "primary", direction: "negative", channel: "sentiment" }],
    summary: "Marvell guided below estimates.",
    promptVersion: "news-v1.0",
  });
});

test("readNewsLabels skips the query for an empty page", async () => {
  const pool = fakePool(() => []);
  assert.equal((await readNewsLabels(pool as never, [])).size, 0);
  assert.equal(pool.calls.length, 0);
});

test("readNewsLabels returns no labels when the classification tables are missing (42P01)", async () => {
  const pool = fakePool(missingTable);
  const labels = await readNewsLabels(pool as never, [{ kind: "news", id: 1 }], { sampleDir: null });
  assert.equal(labels.size, 0);
});

test("readNewsLabels returns no labels on any other read error, without throwing", async () => {
  const pool = fakePool(() => {
    throw Object.assign(new Error("timeout"), { code: "57014" });
  });
  assert.equal((await readNewsLabels(pool as never, [{ kind: "news", id: 1 }], { sampleDir: null })).size, 0);
});

test("readNewsLabels falls back to a sample run's files when the tables are missing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-labels-"));
  try {
    const lines = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "links.jsonl"), lines([{ storyId: "news:1", source: { table: "news_items", id: 1 } }]));
    fs.writeFileSync(
      path.join(dir, "classifications.jsonl"),
      lines([{ storyId: "news:1", status: "ok", promptVersion: "news-v1.0", createdAt: "2026-12-02T18:43:02.527Z", id: 1, label: { impact: "mid", event_type: "m_and_a", affected: [], summary: "Deal." } }]) + "{cut off",
    );
    const labels = await readNewsLabels(fakePool(missingTable) as never, [{ kind: "news", id: 1 }, { kind: "news", id: 2 }], { sampleDir: dir });
    assert.deepEqual([...labels.keys()], ["news:1"]);
    assert.equal(labels.get("news:1")?.eventType, "m_and_a");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("labelsFromSample keeps each story's newest usable label and maps it to every linked row", () => {
  const label = (impact: string) => ({ impact, event_type: "other", affected: [], summary: impact });
  const labels = labelsFromSample(
    [
      { storyId: "s1", source: { table: "news_items", id: 1 } },
      { storyId: "s1", source: { table: "news_items", id: 2 } },
      { storyId: "s2", source: { table: "news_filings", id: 9 } },
    ],
    [
      { storyId: "s1", status: "ok", promptVersion: "v1", createdAt: "2026-12-01T00:00:00Z", id: 1, label: label("low") },
      { storyId: "s1", status: "ok", promptVersion: "v2", createdAt: "2026-12-02T00:00:00Z", id: 5, label: label("high") },
      { storyId: "s1", status: "failed", promptVersion: "v3", createdAt: "2026-12-03T00:00:00Z", id: 9, label: null },
      { storyId: "s2", status: "prefiltered", promptVersion: "v1", createdAt: "2026-12-01T00:00:00Z", id: 2, label: label("none") },
    ],
  );
  assert.equal(labels.get("news:1")?.impact, "high");
  assert.equal(labels.get("news:1")?.promptVersion, "v2");
  assert.equal(labels.get("news:2")?.impact, "high");
  assert.equal(labels.get("filing:9")?.impact, "none");
});

test("attachNewsLabels sets null on rows without a label", async () => {
  const rows: { kind: "news" | "filing"; id: number; classification?: unknown }[] = [
    { kind: "news", id: 1 },
    { kind: "news", id: 2 },
  ];
  await attachNewsLabels(fakePool(() => [labelRow("news_items", 1, "mid")]) as never, rows as never);
  assert.equal((rows[0].classification as { impact: string }).impact, "mid");
  assert.equal(rows[1].classification, null);
});

const newsRow = (id: number, minute: number) => ({
  id: String(id),
  kind: "news",
  symbols: ["MRVL"],
  headline: `Marvell story ${id}`,
  summary: "",
  source: "Yahoo",
  url: `https://x.test/${id}`,
  image: "",
  category: "company",
  published_at: new Date(Date.UTC(2026, 11, 1, 21, minute)),
  form: "",
  items: [],
  documents: [],
});

test("readNewsPage with labels pages exactly as without, and labels only the returned rows", async () => {
  const stored = [newsRow(5, 50), newsRow(4, 40), newsRow(3, 30), newsRow(2, 20), newsRow(1, 10)];
  const answer = (sql: string) => (sql.includes("news_story_sources") ? [labelRow("news_items", 4, "high")] : stored);
  const plain = await readNewsPage(fakePool(answer) as never, { limit: 2, kind: "news" });
  const pool = fakePool(answer);
  const labelled = await readNewsPage(pool as never, { limit: 2, kind: "news", labels: true });
  assert.equal(labelled.next, plain.next);
  assert.deepEqual(
    labelled.rows.map((r) => r.id),
    plain.rows.map((r) => r.id),
  );
  assert.equal(plain.rows[0].classification, undefined);
  assert.equal(labelled.rows[0].classification, null);
  assert.equal(labelled.rows[1].classification?.impact, "high");
  const labelCall = pool.calls.find((c) => c.sql.includes("news_story_sources"));
  assert.deepEqual(labelCall?.args, [[5, 4], []]);
});

test("readNewsPage with labels still returns the news when the label tables are missing", async () => {
  const pool = fakePool((sql) => (sql.includes("news_story_sources") ? missingTable() : [newsRow(1, 10)]));
  const page = await readNewsPage(pool as never, { limit: 5, labels: true });
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].classification, null);
});

test("the impact and event filters parse strictly", () => {
  assert.deepEqual(parseLabelFilter("high,mid", null), { ok: true, filter: { impacts: ["high", "mid"] } });
  assert.deepEqual(parseLabelFilter(" High , unclassified,high", "m_and_a"), { ok: true, filter: { impacts: ["high", "unclassified"], eventTypes: ["m_and_a"] } });
  assert.deepEqual(parseLabelFilter(null, ""), { ok: true, filter: {} });
  assert.deepEqual(parseLabelFilter("huge", null), { ok: false, error: "Bad impact" });
  assert.deepEqual(parseLabelFilter(null, "m_and_a;drop table"), { ok: false, error: "Bad event_type" });
});

test("readNewsPage filters by label in the query, for every table read and with the cursor", async () => {
  const pool = fakePool((sql) => (sql.includes("filing_sweep_state") ? [] : [newsRow(9, 90), newsRow(8, 80)]));
  const page = await readNewsPage(pool as never, { limit: 2, order: "desc", cursor: { at: new Date(100_000).toISOString(), id: 10 }, labelFilter: { impacts: ["high", "mid"], eventTypes: ["m_and_a"] } });
  assert.deepEqual(
    page.rows.map((r) => r.id),
    [9, 8],
  );
  const main = pool.calls.find((c) => c.sql.includes("union all"))!;
  // Both tables get the newest-label conditions, with their own parameters; the cursor and limit stay.
  assert.equal(main.sql.match(/coalesce\(\(select c\.impact from public\.news_story_sources l join public\.news_classifications c/g)?.length, 2);
  assert.match(main.sql, /l\.source_table = 'news_items' and l\.source_id = t\.id/);
  assert.match(main.sql, /l\.source_table = 'news_filings' and l\.source_id = t\.id/);
  assert.match(main.sql, /order by c\.created_at desc, c\.id desc limit 1\), 'unclassified'\) = any\(\$\d+::text\[\]\)/);
  assert.match(main.sql, /published_at <= \$1::timestamptz and \(published_at < \$1::timestamptz or id < \$2::bigint\)/);
  assert.ok(main.args.some((a) => JSON.stringify(a) === JSON.stringify(["high", "mid"])));
  assert.ok(main.args.some((a) => JSON.stringify(a) === JSON.stringify(["m_and_a"])));
  assert.equal(labelFilterSql("news_items", "t", {}, []), null);
});

test("countNews counts the label filter's matches across the table", async () => {
  const pool = fakePool(() => [{ n: "7" }]);
  assert.equal(await countNews(pool as never, { kind: "news", symbol: "AAPL", labelFilter: { impacts: ["unclassified"] } }), 7);
  assert.match(pool.calls[0].sql, /from public\.news_items t where t\.symbols @> \$1::text\[\] and coalesce\(/);
  assert.deepEqual(pool.calls[0].args, [["AAPL"], ["unclassified"]]);
});

test("the label filter index migration is registered for migrate.ts", () => {
  const sql = fs.readFileSync(path.resolve(import.meta.dirname, "../../supabase/migrations/20261210_news_label_filter.sql"), "utf8");
  assert.match(sql, /create index if not exists news_classifications_story_latest_idx\s+on public\.news_classifications \(story_id, created_at desc, id desc\)/);
  const registry = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../packages/engine/scripts/migrate.ts"), "utf8");
  assert.match(registry, /"20261210_news_label_filter\.sql"/);
});
