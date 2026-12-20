/**
 * Exports public/hero/story.json, the data behind the landing page's scroll
 * story (app/components/hero-story). Every number the story shows comes from
 * this file, and every value here comes from Falcon's own stored data:
 *
 *   event      the newest scored row of public.earnings_forecasts for MU; when
 *              MU's newest report is missing anything below, the newest
 *              large-cap report (market value >= LARGE_CAP_BN, data/
 *              company-industry.json) that has all of it, ties broken by the
 *              later release (after the close before before the open), then
 *              the larger market value
 *   prices     public.prices_daily (split-adjusted with prices_splits, the
 *              fund's reader packages/engine/src/fund/data.ts): the
 *              PRE_SESSIONS closes up to the last close before the release
 *              and the POST_SESSIONS closes from the reaction session on
 *   filing     public.news_filings (the SEC EDGAR sweep): form, items,
 *              acceptance time, accession and the EX-99.1 press release URL;
 *              the quoted sentence is fetched from that URL and must appear
 *              in it word for word (QUOTES below is the editor's pick)
 *   test       packages/engine/src/fund/quant.ts testIdea, the Quant desk's
 *              earnings_gap test, run as of the reaction session's open (no
 *              look-ahead): past earnings reactions in the stock's sector
 *              fund that gapped at least 1% the same way, outcome from that
 *              open over HORIZON sessions against the fund. Each past
 *              outcome is listed again from the same exported functions and
 *              checked against testIdea's own count.
 *   options    public.earnings_forecasts (the daily options job's locked
 *              Falcon v2 row): the event-only implied move from the 15:45
 *              New York OPRA straddle (Databento) and Falcon v2's expected
 *              move, with the snapshot and write timestamps
 *   tested on  research/earnings-forecast/predictions_v2.csv, the rows
 *              scored in the v2 backtest (scored_v2 = 1)
 *   note time  the morning note's default (08:30 New York, the setup
 *              wizard's morningNoteDefault) on the morning after the release,
 *              in NOTE_ZONE
 *   portfolio  a demo: the stock plus the first four other names of the
 *              app's old demo list (lib/workspace/own-card.ts), the same
 *              amount put in each at the first close of the window and valued
 *              at the last close before the release (prices_daily)
 *
 * Read only: every query is a SELECT. Run from apps/web:
 *   pnpm --filter web hero:story            write public/hero/story.json
 *   pnpm --filter web hero:story -- --probe list the candidates, write nothing
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { pgFundData, type Bar } from "../../../packages/engine/src/fund/data.ts";
import { GAP_MIN, MAX_EARNINGS_EVENTS, MIN_N, earningsGapObservations, score, testIdea, type Direction, type Horizon } from "../../../packages/engine/src/fund/quant.ts";
import { etfOfTicker, marketCapBn } from "../../../packages/engine/src/fund/sectors.ts";
import { addDays, nyInstantMs, nyseSessions } from "../../../packages/engine/src/study/abnormal.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "..");
const ROOT = path.resolve(WEB, "..", "..");
const OUT = path.join(WEB, "public", "hero", "story.json");

const PREFERRED = "MU";
const LARGE_CAP_BN = 10;
const PRE_SESSIONS = 60;
const POST_SESSIONS = 10;
const HORIZON: Horizon = 5;
const NOTE_NY = "08:30";
const NOTE_ZONE = "Europe/Istanbul";
const DEMO_LIST = ["AAPL", "MSFT", "NVDA", "AMD", "TSM", "AMZN", "GOOGL"]; // lib/workspace/own-card.ts DEMO_PORTFOLIO, in order
const SEC_UA = "Falcon research bot (getfalcon.co)";

/**
 * The editor's pick per filing (accession): one sentence from the press
 * release, its key figure (a substring shown in orange) and a two-sentence
 * summary that uses no number the release does not state, and the morning
 * note's headline (its {implied} and {model} are filled from the options
 * values below). The script checks the sentence and every figure in the
 * summary against the fetched release.
 */
const QUOTES: Record<string, { sentence: string; key: string; summary: string; noteHeadline: string }> = {
  // Veeva Systems, fiscal 2027 third quarter (EX-99.1 of 0001393052-26-000046).
  "0001393052-26-000046": {
    sentence: "Total revenues for the third quarter were $953.4 million, up from $811.2 million one year ago, an increase of 18% year over year.",
    key: "$953.4 million",
    summary:
      "Veeva grew third quarter revenue 18% from a year earlier to $953.4 million, and its finance chief said the results exceeded guidance on all metrics. Its outlook for the fourth quarter calls for total revenues between $950 and $953 million, about level with the quarter it just reported.",
    noteHeadline: "Veeva beat its own guidance. Options price a {implied} move, Falcon expects {model}.",
  },
};

type ForecastRow = {
  ticker: string;
  report_date: string;
  report_time: string;
  react_day: string | null;
  base_day: string | null;
  snapshot_session: string;
  as_of: Date;
  written_at: Date;
  written_before_reaction: boolean;
  forecast: number;
  lo80: number;
  hi80: number;
  lo50: number;
  hi50: number;
  event_implied: number;
  straddle_raw: number;
  naive: number;
  fallback: boolean;
  expiry: string;
  strike: number;
  spot: number;
  model: string;
  model_version: string;
  params_as_of: string;
  params_fit_month: string;
  realized_raw: number | null;
  resolved_at: Date | null;
  key: string;
};

type FilingRow = { accession: string; company: string; form: string; items: string[] | null; headline: string; url: string; documents: Array<{ url: string; type: string; description: string }> | null; published_at: Date; fetched_at: Date };

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 2 });
pg.types.setTypeParser(1082, (v: string) => v);

async function ro<R extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<R[]> {
  const c = await db.connect();
  try {
    await c.query("begin transaction read only");
    const r = await c.query<R>(sql, params);
    await c.query("commit");
    return r.rows;
  } finally {
    c.release();
  }
}

const names: Record<string, string> = JSON.parse(fs.readFileSync(path.join(WEB, "data", "graph", "_names.json"), "utf8"));
const nameOf = (t: string) => names[t] ?? t;
const round = (x: number, d = 6) => Math.round(x * 10 ** d) / 10 ** d;

function zonedClock(ms: number, zone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** Plain text of an HTML document: tags dropped, entities decoded, whitespace collapsed. */
function htmlText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;|&#x2019;/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;|&#x201c;|&#x201d;/gi, '"')
    .replace(/&#8212;|&mdash;|&#x2014;/gi, "\u2014")
    .replace(/&#8211;|&ndash;|&#x2013;/gi, "\u2013")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n");
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

async function fetchRelease(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": SEC_UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`EDGAR ${res.status} for ${url}`);
  return htmlText(await res.text());
}

/** Candidate releases newest first: MU's newest, then large caps (see the header). */
async function candidates(): Promise<ForecastRow[]> {
  const rows = await ro<ForecastRow>(
    `select key, ticker, report_date, report_time, react_day, base_day, snapshot_session, as_of, written_at, written_before_reaction,
            forecast, lo80, hi80, lo50, hi50, event_implied, straddle_raw, naive, fallback, expiry, strike, spot,
            model, model_version, params_as_of, params_fit_month, realized_raw, resolved_at
       from public.earnings_forecasts where scored and status = 'ok' and resolved_at is not null`,
  );
  const timeRank = (t: string) => (t === "after_close" ? 2 : t === "during" ? 1 : 0);
  const mu = rows.filter((r) => r.ticker === PREFERRED).sort((a, b) => (a.report_date < b.report_date ? 1 : -1)).slice(0, 1);
  const large = rows
    .filter((r) => r.ticker !== PREFERRED && (marketCapBn(r.ticker) ?? 0) >= LARGE_CAP_BN)
    .sort((a, b) => (a.report_date !== b.report_date ? (a.report_date < b.report_date ? 1 : -1) : timeRank(b.report_time) - timeRank(a.report_time) || (marketCapBn(b.ticker) ?? 0) - (marketCapBn(a.ticker) ?? 0)));
  return [...mu, ...large];
}

type Checked = { ok: true; row: ForecastRow; filing: FilingRow; release: string; bars: Bar[]; etf: string; etfBars: Bar[]; gap: number } | { ok: false; row: ForecastRow; missing: string };

async function check(row: ForecastRow, data: ReturnType<typeof pgFundData>, nowIso: string): Promise<Checked> {
  const react = row.react_day;
  const base = row.base_day;
  if (!react || !base) return { ok: false, row, missing: "no reaction session stored" };
  const bars = (await data.bars([row.ticker], addDays(base, -120), addDays(react, 30), nowIso)).get(row.ticker) ?? [];
  const bi = bars.findIndex((b) => b.date === base);
  const ri = bars.findIndex((b) => b.date === react);
  if (bi < PRE_SESSIONS - 1 || ri !== bi + 1) return { ok: false, row, missing: `fewer than ${PRE_SESSIONS} closes up to ${base}` };
  if (bars.length < ri + POST_SESSIONS) return { ok: false, row, missing: `fewer than ${POST_SESSIONS} closes from ${react} (have ${bars.length - ri})` };
  const expected = nyseSessions(addDays(base, -120), base).slice(-PRE_SESSIONS);
  if (bars.slice(bi - PRE_SESSIONS + 1, bi + 1).map((b) => b.date).join() !== expected.join()) return { ok: false, row, missing: "a session is missing from the price window" };
  const filings = await ro<FilingRow>(
    `select accession, company, form, items, headline, url, documents, published_at, fetched_at from public.news_filings
      where $1 = any(symbols) and form = '8-K' and '2.02' = any(items) and published_at >= $2::date - 1 and published_at < $2::date + 2
      order by published_at`,
    [row.ticker, row.report_date],
  );
  const filing = filings[0];
  if (!filing) return { ok: false, row, missing: "no 8-K (item 2.02) in news_filings" };
  const ex = filing.documents?.find((d) => d.type.startsWith("EX-99"));
  if (!ex) return { ok: false, row, missing: "no EX-99 press release in the filing" };
  const etf = etfOfTicker(row.ticker);
  const etfBars = (await data.bars([etf], addDays(base, -10), addDays(react, 30), nowIso)).get(etf) ?? [];
  const e0 = etfBars.find((b) => b.date === base);
  const e1 = etfBars.find((b) => b.date === react);
  if (!e0 || !e1) return { ok: false, row, missing: `no ${etf} bars around the reaction` };
  const gap = bars[ri]!.open / bars[bi]!.close - 1 - (e1.open / e0.close - 1);
  if (Math.abs(gap) < GAP_MIN) return { ok: false, row, missing: `opening gap against ${etf} under ${GAP_MIN * 100}% (${(gap * 100).toFixed(2)}%), so the earnings_gap test does not apply` };
  const release = await fetchRelease(ex.url);
  return { ok: true, row, filing, release, bars, etf, etfBars, gap };
}

async function main() {
  const probe = process.argv.includes("--probe");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (run with --env-file=.env.local)");
  const data = pgFundData(db);
  const nowIso = new Date().toISOString();

  let picked: Extract<Checked, { ok: true }> | null = null;
  const skipped: Array<{ ticker: string; reportDate: string; missing: string }> = [];
  for (const row of await candidates()) {
    const c = await check(row, data, nowIso);
    if (!c.ok) {
      skipped.push({ ticker: row.ticker, reportDate: row.report_date, missing: c.missing });
      if (probe) console.log(`skip ${row.ticker} ${row.report_date}: ${c.missing}`);
      continue;
    }
    // The test needs enough past events.
    const dir: Direction = c.gap > 0 ? "long" : "short";
    const asOf = new Date(nyInstantMs(row.react_day!, 9 * 60 + 30)).toISOString();
    const lastBar = row.base_day!;
    const { tests } = await testIdea({ ideaId: "hero-story", ticker: row.ticker, direction: dir, horizon: HORIZON, eventType: "earnings_result", impact: "high", labelDirection: null, sectorEtf: c.etf }, data, asOf, lastBar);
    const gapTest = tests.find((t) => t.test === "earnings_gap")!;
    if (probe) console.log(`${row.ticker} ${row.report_date} ${row.report_time} cap ${marketCapBn(row.ticker)}bn gap ${(c.gap * 100).toFixed(2)}% ${c.etf} test ${gapTest.status} n=${gapTest.n} hit=${gapTest.hitRate?.toFixed(3)} quote=${QUOTES[c.filing.accession] ? "yes" : "no"} ${c.filing.accession}`);
    if (gapTest.status !== "ok") {
      skipped.push({ ticker: row.ticker, reportDate: row.report_date, missing: `earnings_gap test ${gapTest.status}: ${gapTest.reason}` });
      continue;
    }
    if (probe) {
      if (!picked) picked = c;
      continue;
    }
    picked = c;
    break;
  }
  if (probe) {
    if (picked) {
      const lines = flat(picked.release).split(/(?<=[.!?])\s+(?=[A-Z"])/).filter((s) => /\$|percent|%|guidance|outlook|revenue/i.test(s));
      console.log(`\nfirst complete: ${picked.row.ticker} ${picked.row.report_date} ${picked.filing.accession}\n${picked.filing.documents?.find((d) => d.type.startsWith("EX-99"))?.url}\n`);
      for (const s of lines.slice(0, 40)) console.log(`- ${s}`);
    }
    await db.end();
    return;
  }
  if (!picked) throw new Error("no candidate release has every value; nothing written");

  const { row, filing, release, bars, etf, etfBars, gap } = picked;
  const quote = QUOTES[filing.accession];
  if (!quote) throw new Error(`no editor's quote for ${row.ticker} ${filing.accession}; run with --probe and add one to QUOTES`);
  const text = flat(release);
  if (!text.includes(quote.sentence)) throw new Error("the quoted sentence is not in the release word for word");
  if (!quote.sentence.includes(quote.key)) throw new Error("the key figure is not in the quoted sentence");
  if (/\d/.test(quote.noteHeadline.replace(/\{(implied|model)\}/g, ""))) throw new Error("the note headline may hold no figure besides {implied} and {model}");
  for (const fig of quote.summary.match(/\$?\d[\d,.]*\s?%?/g) ?? []) if (!text.includes(fig.trim())) throw new Error(`summary figure ${fig} is not in the release`);

  // Prices.
  const bi = bars.findIndex((b) => b.date === row.base_day);
  const window = bars.slice(bi - PRE_SESSIONS + 1, bi + 1 + POST_SESSIONS);

  // The test, as the Quant desk runs it, as of the reaction session's open.
  const direction: Direction = gap > 0 ? "long" : "short";
  const asOf = new Date(nyInstantMs(row.react_day!, 9 * 60 + 30)).toISOString();
  const lastBar = row.base_day!;
  const idea = { ideaId: "hero-story", ticker: row.ticker, direction, horizon: HORIZON, eventType: "earnings_result", impact: "high" as const, labelDirection: null, sectorEtf: etf };
  const { tests, inputs } = await testIdea(idea, data, asOf, lastBar);
  const t = tests.find((x) => x.test === "earnings_gap")!;
  // Every past outcome, from the same functions and reads testIdea uses (fund/quant.ts).
  const history = (await data.bars([etf], "2024-07-01", lastBar, asOf)).get(etf) ?? [];
  const events = await data.earningsEvents(etf === "SPY" ? null : etf, "2024-07-01", addDays(lastBar, -2 * HORIZON - 3), MAX_EARNINGS_EVENTS);
  const windows = await data.eventWindows(events.map((e) => ({ ticker: e.ticker, date: e.eventDate })), 7, Math.ceil(HORIZON * 1.6) + 6, asOf);
  const obs = earningsGapObservations(events, windows, history, HORIZON, direction, lastBar);
  const again = score(obs, direction, []);
  if (again.n !== t.n || again.hits !== t.hits) throw new Error(`outcome list (${again.n}, ${again.hits}) differs from testIdea (${t.n}, ${t.hits})`);
  const s = direction === "long" ? 1 : -1;
  // This event's own outcome, measured the same way once its sessions had closed.
  const ownWindows = new Map([[row.ticker, bars]]);
  const own = earningsGapObservations([{ ticker: row.ticker, eventDate: row.react_day! }], ownWindows, etfBars, HORIZON, direction, window[window.length - 1]!.date)[0];
  if (!own) throw new Error("this event's own outcome could not be measured");

  // Tested on: the v2 backtest's scored rows.
  const csvPath = path.join(ROOT, "research", "earnings-forecast", "predictions_v2.csv");
  const csv = fs.readFileSync(csvPath, "utf8").trim().split("\n");
  const col = csv[0]!.split(",").indexOf("scored_v2");
  const testedOn = csv.slice(1).filter((l) => l.split(",")[col] === "1").length;

  // Morning note: 08:30 New York on the morning after the release, in NOTE_ZONE.
  const [nh, nm] = NOTE_NY.split(":").map(Number);
  const noteDay = row.react_day!;
  const noteMs = nyInstantMs(noteDay, nh! * 60 + nm!);

  // Demo portfolio.
  const others = DEMO_LIST.filter((x) => x !== row.ticker).slice(0, 4);
  const first = window[0]!.date;
  const last = window[PRE_SESSIONS - 1]!.date;
  const demoBars = await data.bars(others, first, last, nowIso);
  const holdings = [row.ticker, ...others].map((tk) => {
    const b = tk === row.ticker ? window.slice(0, PRE_SESSIONS) : demoBars.get(tk) ?? [];
    const b0 = b.find((x) => x.date === first);
    const b1 = b.find((x) => x.date === last);
    if (!b0 || !b1) throw new Error(`no ${tk} closes on ${first} and ${last}`);
    return { ticker: tk, name: nameOf(tk), growth: b1.close / b0.close, startClose: round(b0.close, 4), endClose: round(b1.close, 4) };
  });
  const total = holdings.reduce((a, h) => a + h.growth, 0);

  const story = {
    version: 1,
    generatedAt: nowIso,
    command: "pnpm --filter web hero:story",
    selection: {
      rule: `MU's newest scored earnings_forecasts row when it has every value; else the newest large-cap release (market value >= $${LARGE_CAP_BN}bn, packages/engine/data/company-industry.json) with every value, later release time then larger market value first`,
      skipped,
    },
    company: { ticker: row.ticker, name: nameOf(row.ticker), marketCapBn: marketCapBn(row.ticker), sectorEtf: etf },
    event: {
      reportDate: row.report_date,
      reportTime: row.report_time,
      baseSession: row.base_day,
      reactionSession: row.react_day,
      filing: {
        form: filing.form,
        items: filing.items,
        acceptedAt: filing.published_at.toISOString(),
        acceptedNy: zonedClock(filing.published_at.getTime(), "America/New_York"),
        accession: filing.accession,
        indexUrl: filing.url,
        releaseUrl: filing.documents!.find((d) => d.type.startsWith("EX-99"))!.url,
        headline: filing.headline,
        source: "public.news_filings (SEC EDGAR sweep)",
        fetchedAt: filing.fetched_at.toISOString(),
      },
      quote: { sentence: quote.sentence, key: quote.key, checkedVerbatimAt: nowIso },
      summary: quote.summary,
      noteHeadline: quote.noteHeadline,
    },
    prices: {
      source: "public.prices_daily, split-adjusted with public.prices_splits (packages/engine/src/fund/data.ts bars)",
      preSessions: PRE_SESSIONS,
      postSessions: POST_SESSIONS,
      eventIndex: PRE_SESSIONS - 1,
      readAt: nowIso,
      closes: window.map((b) => ({ date: b.date, close: round(b.close, 4) })),
    },
    test: {
      source: "packages/engine/src/fund/quant.ts testIdea, earnings_gap",
      asOf,
      lastBarDate: lastBar,
      label: t.label,
      condition: t.condition,
      direction,
      horizonSessions: t.horizonSessions,
      gapAtOpen: round(gap),
      n: t.n,
      hits: t.hits,
      hitRate: round(t.hitRate!),
      wilsonLo: round(t.wilsonLo!),
      wilsonHi: round(t.wilsonHi!),
      pValue: round(t.pValue!),
      meanSigned: round(t.meanSigned!),
      meanLo: round(t.meanLo!),
      meanHi: round(t.meanHi!),
      baseRate: t.baseRate === null ? null : round(t.baseRate),
      baseN: t.baseN,
      firstDate: t.firstDate,
      lastDate: t.lastDate,
      inputs: inputs.filter((i) => i.id.includes(etf)),
      /** Each past event's outcome, signed in the tested direction (positive: moved the same way). */
      outcomes: obs.map((o) => ({ ticker: o.ticker, date: o.date, signed: round(s * o.abnormal) })),
      thisEvent: { date: own.date, signed: round(s * own.abnormal), measuredAt: nowIso },
    },
    options: {
      source: "public.earnings_forecasts (packages/engine/src/forecast/earnings-lock-store.ts), straddle from options_daily, OPRA via Databento",
      key: row.key,
      snapshotSession: row.snapshot_session,
      snapshotAt: row.as_of.toISOString(),
      writtenAt: row.written_at.toISOString(),
      writtenBeforeReaction: row.written_before_reaction,
      impliedMove: round(row.event_implied),
      straddleRaw: round(row.straddle_raw),
      fallback: row.fallback,
      expiry: row.expiry,
      strike: row.strike,
      spot: row.spot,
      model: { name: row.model, version: row.model_version, paramsAsOf: row.params_as_of, fitMonth: row.params_fit_month, expectedMove: round(row.forecast), lo80: round(row.lo80), hi80: round(row.hi80), lo50: round(row.lo50), hi50: round(row.hi50), naive: round(row.naive) },
      realizedMove: row.realized_raw === null ? null : round(row.realized_raw),
      resolvedAt: row.resolved_at?.toISOString() ?? null,
      testedOn: { reports: testedOn, source: "research/earnings-forecast/predictions_v2.csv rows with scored_v2 = 1 (research/earnings-forecast/report_v2.md)" },
    },
    note: {
      source: "apps/web/app/app/_components/today/AnalystSetup.tsx morningNoteDefault: 08:30 New York, shown on the member's clock",
      day: noteDay,
      newYork: NOTE_NY,
      zone: NOTE_ZONE,
      local: zonedClock(noteMs, NOTE_ZONE),
      at: new Date(noteMs).toISOString(),
    },
    portfolio: {
      demo: true,
      rule: `Demo: ${row.ticker} plus the first four other names of lib/workspace/own-card.ts DEMO_PORTFOLIO, the same amount in each at the ${first} close, valued at the ${last} close (prices_daily)`,
      from: first,
      to: last,
      holdings: holdings.map((h) => ({ ticker: h.ticker, name: h.name, weight: round(h.growth / total), startClose: h.startClose, endClose: h.endClose })),
    },
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(story, null, 2)}\n`);
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${row.ticker} ${row.report_date}, test n=${t.n}, implied ${(row.event_implied * 100).toFixed(1)}%, v2 ${(row.forecast * 100).toFixed(1)}%`);
  await db.end();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await db.end().catch(() => undefined);
  process.exit(1);
});
