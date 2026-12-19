/**
 * Runs one Twin decision round for one member on demand (admin; the
 * schedules are off while OFFICE_TWIN is off). Same round as the queue's
 * handler (src/office/handlers/twin.ts), on the production database in
 * DATABASE_URL (apps/web/.env.local), with Sonnet when ANTHROPIC_API_KEY is
 * set. Prints what the round decided and its cost; never prints dollar
 * amounts or quantities of the member's real portfolio.
 *
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid>            # a real round (makes the book from their holdings first)
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid> --dry-run  # no model call (scripted "hold")
 *   pnpm --filter @falcon/engine run office-twin -- --fixture                # in memory: a fixture book and fixture research, real quotes and Sonnet
 *   pnpm --filter @falcon/engine run office-twin -- --fixture --last-close   # the fixture may fill at the last close (market shut)
 *
 * The fixture writes nothing anywhere: its book, research, documents, trades
 * and feed post live in memory and are printed.
 */

import { env } from "../env.ts";
import { anthropicModel, mockModel } from "../fund/llm.ts";
import { yahooQuotes } from "../fund/market.ts";
import { sectorOfTicker } from "../fund/sectors.ts";
import { openOfficeDb } from "../office/db.ts";
import { codeOnlyCompliance } from "../office/docs.ts";
import { defaultTwinDeps, memoryTwinStore, runTwinRound, type MemoryTwinState, type TwinRoundResult } from "../office/handlers/twin.ts";
import { nyDay } from "../office/keys.ts";
import { syncTwinBook } from "../office/twin-book.ts";
import type { OfficeDoc, TwinBook } from "../office/types.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] ?? null : null;
};

function report(r: TwinRoundResult, extra: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify(
      {
        status: r.status,
        day: r.day,
        events: r.events,
        view: r.view,
        decisions: r.decisions,
        orders: r.orders.map((o) => ({ ticker: o.ticker, side: o.side, action: o.action, size: o.size, weightBefore: +(o.weightBefore * 100).toFixed(2), weightAfter: +(o.weightAfter * 100).toFixed(2), clippedBy: o.clippedBy, reason: o.reason })),
        dropped: r.dropped,
        skipped: r.skipped,
        trades: r.trades.map((t) => ({ id: t.id, ticker: t.ticker, side: t.side, slippageBps: t.slippageBps, quoteAt: t.quoteAt })),
        docIds: r.docIds,
        feedItemId: r.feedItemId,
        model: r.model,
        costUsd: +r.costUsd.toFixed(5),
        error: r.error,
        ...extra,
      },
      null,
      2,
    ),
  );
}

async function real(userId: string) {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set");
  const db = openOfficeDb(url, 2);
  try {
    const sync = await syncTwinBook(db, userId, { reseed: false });
    console.log(`[office-twin] book: ${sync.action}${sync.book ? `, ${sync.book.positions.length} positions, last round ${sync.book.lastRoundDay ?? "never"}` : ""}`);
    const deps = await defaultTwinDeps(db, { log: (l) => console.log(`[office-twin] ${l}`) });
    if (flag("dry-run")) deps.model = mockModel();
    const r = await runTwinRound(deps, { userId, trigger: "system", triggerRef: "admin:office-twin" });
    report(r, { book: sync.action });
  } finally {
    await db.end();
  }
}

/* ------------------------------------------------------------------ the fixture */

const FIXTURE_USER = "00000000-0000-4000-8000-00000000f1c0";

/** A book like the owner's (AAPL, MP, XAR, VOOG), round numbers, no member's data. */
function fixtureBook(): TwinBook {
  const positions = [
    { ticker: "AAPL", shares: 3, cost: 190 },
    { ticker: "MP", shares: 12, cost: 62 },
    { ticker: "XAR", shares: 3, cost: 180 },
    { ticker: "VOOG", shares: 1, cost: 380 },
  ];
  return { id: "fixture-book", userId: FIXTURE_USER, status: "active", currency: "USD", seededAt: "2026-12-12T15:00:00Z", startValue: 2000, seed: positions, cash: 40, positions, lastRoundDay: null, createdAt: "2026-12-12T15:00:00Z", updatedAt: "2026-12-12T15:00:00Z" };
}

/** Fixture research on the book's names, clearly marked; it never leaves this process. */
function fixtureDocs(day: string, knownAt: string): OfficeDoc[] {
  const base = { origin: "office" as const, scope: "shared" as const, userId: null, inputs: [], facts: [], status: "cleared" as const, statusAt: null, supersededBy: null, runId: null, jobId: null, costUsd: 0, day, knownAt, createdAt: knownAt };
  return [
    {
      ...base,
      id: "fixture_event_mp",
      kind: "event_note",
      tickers: ["MP"],
      agent: "fixture",
      title: "MP Materials (fixture): the government price floor for rare earth oxide is under review",
      summary: "Fixture note. Reports say the price floor that supports MP's magnet business may be renegotiated next year, which would cut the guaranteed margin the bull case rests on.",
      body: { text: "Fixture note for a test run. The support price is the main reason MP's earnings are expected to rise. If it is renegotiated lower, the company's cash flow outlook weakens. The note sees the risk as real but not settled." },
    },
    {
      ...base,
      id: "fixture_test_mp",
      kind: "test_report",
      tickers: ["MP"],
      agent: "fixture",
      title: "Test of MP (fixture): policy reversal headlines on small cap materials names: weak",
      summary: "Fixture test. In past cases where a government support program for a small materials company came under review, the stock tended to keep falling over the next month.",
      body: { text: "Fixture test for a test run. The past pattern points the same way as the note, with wide spread in outcomes." },
    },
    {
      ...base,
      id: "fixture_event_xar",
      kind: "event_note",
      tickers: ["XAR"],
      agent: "fixture",
      title: "Aerospace and defense (fixture): next year's defense budget request lands in line with expectations",
      summary: "Fixture note. The budget request matched what was expected, so it changes little for defense names.",
      body: { text: "Fixture note for a test run. Nothing new for the sector beyond what was already expected." },
    },
    {
      ...base,
      id: "fixture_macro",
      kind: "macro_view",
      tickers: [],
      agent: "fixture",
      title: "Macro view (fixture): neutral",
      summary: "Fixture view. Rates and growth data were in line; no change in the backdrop.",
      body: { text: "Fixture view for a test run." },
    },
  ];
}

async function fixture() {
  const now = Date.now();
  const day = nyDay(now);
  const state: MemoryTwinState = { books: [fixtureBook()], trades: [], docs: fixtureDocs(day, new Date(now - 3_600_000).toISOString()), runs: [], feed: [] };
  const key = env("ANTHROPIC_API_KEY");
  const model = flag("dry-run") || !key ? mockModel() : anthropicModel(key);
  const r = await runTwinRound(
    {
      store: memoryTwinStore(state),
      model,
      compliance: codeOnlyCompliance,
      quotes: async (s, fresh) => {
        try {
          return await yahooQuotes(s, { fresh });
        } catch {
          return new Map();
        }
      },
      sectorLookup: sectorOfTicker,
      maxQuoteAgeMs: flag("last-close") ? 4 * 86_400_000 : undefined,
      log: (l) => console.log(`[office-twin fixture] ${l}`),
    },
    { userId: FIXTURE_USER, trigger: "system", triggerRef: "admin:office-twin:fixture" },
  );
  report(r, {
    fixture: true,
    feed: state.feed.map((f) => ({ body: f.body, label: f.data?.label })),
    documents: state.docs.filter((d) => d.kind === "twin_trade").map((d) => ({ id: d.id, status: d.status, title: d.title, summary: d.summary, facts: d.facts })),
    book: state.books[0] ? { cash: +state.books[0].cash.toFixed(2), positions: state.books[0].positions.map((p) => ({ ticker: p.ticker, shares: +p.shares.toFixed(4) })) } : null,
  });
}

if (flag("fixture")) await fixture();
else {
  const user = value("user");
  if (!user || !/^[0-9a-f-]{36}$/i.test(user)) {
    console.error("usage: office-twin --user <uuid> [--dry-run] | --fixture [--last-close] [--dry-run]");
    process.exit(2);
  }
  await real(user);
}
