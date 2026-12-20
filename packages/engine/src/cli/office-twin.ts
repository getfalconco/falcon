/**
 * Runs one Twin round for one member on demand (admin; the schedules are off
 * while OFFICE_TWIN is off): the build round while the member's book is not
 * built (Opus), else a decision round (Sonnet; `--review` for the weekly
 * review, an event round otherwise). Same round as the queue's handler
 * (src/office/handlers/twin.ts), on the production database in DATABASE_URL
 * (apps/web/.env.local), with the model when ANTHROPIC_API_KEY is set.
 * Prints what the round decided and its cost; never prints dollar amounts
 * or quantities of the member's real portfolio.
 *
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid>                 # a real round (only when the member has started Duo; makes the book as a copy of their portfolio first)
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid> --review        # the weekly review instead of an event round
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid> --dry-run       # mock model, real data, nothing written (the book copied into memory, as if Duo were on)
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid> --dry-run --last-close   # same, filling in memory at the last close
 *   pnpm --filter @falcon/engine run office-twin -- --fixture                     # in memory: a fixture book and fixture research, real quotes and the model
 *   pnpm --filter @falcon/engine run office-twin -- --fixture --last-close        # the fixture may fill at the last close (market shut)
 *   pnpm --filter @falcon/engine run office-twin -- --user <uuid> --force         # run even while Falcon Duo is switched off (skips the master switch check, below)
 *
 * The fixture and --dry-run write nothing anywhere: books, documents, trades
 * and feed posts live in memory and are printed.
 *
 * Master switch: a round that would spend (not --dry-run) stops with status
 * switched_off, before any model call, when Falcon Duo is off: the stored
 * settings' switches.master over OFFICE_TWIN (duoMasterOn; with "env", the
 * default, OFFICE_TWIN must be 1). --force skips that check (an admin run
 * while Duo is off). Real runs read the stored settings (loadDuoConfig), as
 * the queue's handler does; the fixture runs on the defaults.
 */

import { env } from "../env.ts";
import { anthropicModel, mockModel } from "../fund/llm.ts";
import { officeConfig } from "../office/budget.ts";
import { loadDuoConfig } from "../office/duo-config.ts";
import { yahooQuotes } from "../fund/market.ts";
import { sectorOfTicker } from "../fund/sectors.ts";
import { openOfficeDb } from "../office/db.ts";
import { codeOnlyCompliance } from "../office/docs.ts";
import { dbTwinStore, defaultTwinDeps, memoryTwinStore, runTwinRound, type MemoryTwinState, type TwinRoundResult } from "../office/handlers/twin.ts";
import { nyDay } from "../office/keys.ts";
import { seedFromPortfolio, syncTwinBook } from "../office/twin-book.ts";
import type { OfficeDoc, TwinBook } from "../office/types.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
/** The OFFICE_TWIN flag for the master check; undefined (no check) with --force or --dry-run (mock model, nothing spent). */
const envTwinOn = flag("force") || flag("dry-run") ? undefined : officeConfig().twinOn;
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] ?? null : null;
};

function report(r: TwinRoundResult, extra: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify(
      {
        status: r.status,
        kind: r.kind,
        day: r.day,
        events: r.events,
        view: r.view,
        decisions: r.decisions,
        orders: r.orders.map((o) => ({ ticker: o.ticker, side: o.side, action: o.action, size: o.size, weightBefore: +(o.weightBefore * 100).toFixed(2), weightAfter: +(o.weightAfter * 100).toFixed(2), clippedBy: o.clippedBy, reason: o.reason })),
        dropped: r.dropped,
        skipped: r.skipped,
        trades: r.trades.map((t) => ({ id: t.id, ticker: t.ticker, side: t.side, slippageBps: t.slippageBps, quoteAt: t.quoteAt })),
        docIds: r.docIds,
        feedItemIds: r.feedItemIds,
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
    const dry = flag("dry-run");
    const stored = await loadDuoConfig(db);
    const deps = await defaultTwinDeps(db, { log: (l) => console.log(`[office-twin] ${l}`), config: stored.config, configVersion: stored.version, envTwinOn });
    let state: MemoryTwinState | null = null;
    if (dry) {
      // Nothing written: the book is copied into memory; research, trade days and the risk brief are read from the database.
      // As if the member had pressed Start Duo: switched on, and an unbuilt book that never traded copies the portfolio as it is now.
      const stored = await deps.store.getBook(userId);
      let book = stored ? { ...stored, status: "active" as const, enabledAt: stored.enabledAt ?? new Date().toISOString() } : null;
      if (book && !book.builtAt && !(await deps.store.tradeDays(userId)).length) {
        const seed = await seedFromPortfolio(db, userId);
        if (seed.value > 0) book = { ...book, seed: seed.positions, positions: seed.positions, cash: seed.cash, seedCash: seed.cash, startValue: seed.value };
      }
      state = { books: book ? [book] : [], trades: [], docs: [], runs: [], feed: [] };
      const live = dbTwinStore(db);
      deps.store = { ...memoryTwinStore(state), sharedDocs: live.sharedDocs, riskBrief: live.riskBrief, tradeDays: live.tradeDays, keptNames: live.keptNames };
      deps.model = mockModel();
      if (flag("last-close")) deps.maxQuoteAgeMs = 4 * 86_400_000;
      console.log(`[office-twin] dry run: ${book ? `book ${book.builtAt ? "built" : "not built yet"}, ${book.positions.length} positions` : "no book"}`);
    } else {
      const sync = await syncTwinBook(db, userId, { reseed: false });
      console.log(`[office-twin] book: ${sync.action}${sync.book ? `, ${sync.book.builtAt ? "built" : "not built yet"}, ${sync.book.positions.length} positions, last round ${sync.book.lastRoundDay ?? "never"}` : ""}`);
    }
    const r = await runTwinRound(deps, { userId, trigger: "system", triggerRef: "admin:office-twin", mode: flag("review") ? "review" : "event" });
    report(r, dry && state ? { dryRun: true, feed: state.feed.map((f) => ({ title: f.title, body: f.body, label: f.data?.label })), book: state.books[0] ? { weights: weightsOf(state) } : null } : {});
  } finally {
    await db.end();
  }
}

/** The in-memory book's weights at its trades' fill prices (no amounts). */
function weightsOf(state: MemoryTwinState): Record<string, number> {
  const b = state.books[0]!;
  const price = new Map(state.trades.map((t) => [t.ticker, t.fillPrice]));
  const rows = b.positions.map((p) => ({ t: p.ticker, v: p.shares * (price.get(p.ticker) ?? 0) }));
  const total = b.cash + rows.reduce((s, r) => s + r.v, 0);
  return Object.fromEntries([...rows.map((r) => [r.t, +((r.v / total) * 100).toFixed(1)] as const), ["cash", +((b.cash / total) * 100).toFixed(1)] as const]);
}

/* ------------------------------------------------------------------ the fixture */

const FIXTURE_USER = "00000000-0000-4000-8000-00000000f1c0";

/** A book like an old copy of the owner's (AAPL, MP, XAR, VOOG), round numbers, no member's data; already built, so the fixture runs a decision round. */
function fixtureBook(): TwinBook {
  const positions = [
    { ticker: "AAPL", shares: 3, cost: 190 },
    { ticker: "MP", shares: 12, cost: 62 },
    { ticker: "XAR", shares: 3, cost: 180 },
    { ticker: "VOOG", shares: 1, cost: 380 },
  ];
  return { id: "fixture-book", userId: FIXTURE_USER, status: "active", enabledAt: "2026-12-12T15:00:00Z", archivedAt: null, promptHiddenAt: null, currency: "USD", seededAt: "2026-12-12T15:00:00Z", startValue: 2000, seed: positions, seedCash: 40, cash: 40, positions, lastRoundDay: null, builtAt: "2026-12-12T15:00:00Z", lastBuildDay: "2026-12-12", createdAt: "2026-12-12T15:00:00Z", updatedAt: "2026-12-12T15:00:00Z" };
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
      envTwinOn,
    },
    { userId: FIXTURE_USER, trigger: "system", triggerRef: "admin:office-twin:fixture" },
  );
  report(r, {
    fixture: true,
    feed: state.feed.map((f) => ({ title: f.title, body: f.body, label: f.data?.label })),
    documents: state.docs.filter((d) => d.kind === "twin_trade").map((d) => ({ id: d.id, status: d.status, title: d.title, summary: d.summary, facts: d.facts })),
    book: state.books[0] ? { cash: +state.books[0].cash.toFixed(2), positions: state.books[0].positions.map((p) => ({ ticker: p.ticker, shares: +p.shares.toFixed(4) })) } : null,
  });
}

if (flag("fixture")) await fixture();
else {
  const user = value("user");
  if (!user || !/^[0-9a-f-]{36}$/i.test(user)) {
    console.error("usage: office-twin --user <uuid> [--review] [--dry-run [--last-close]] [--force] | --fixture [--last-close] [--dry-run] [--force]");
    process.exit(2);
  }
  await real(user);
}
