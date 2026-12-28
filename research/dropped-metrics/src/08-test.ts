/**
 * The registered test and the exploratory ones. Reads local files only.
 * Writes events.csv, out/results.json and cache/peers.csv.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, OUT, readGz, ROOT, toCsv, writeAtomic } from "./lib/net.ts";
import { loadCompany } from "./lib/company.ts";
import { readYahoo, shareCounts, type Series } from "./lib/prices.ts";
import { abnormal, entryIndex, firstAtOrAfter, hold, rawBefore, sharesAsOf, type Held, type Px, type ShareCount } from "./lib/returns.ts";
import { clusteredOls, mde, mean, median, sd, type Fit } from "./lib/stats.ts";
import { readCsv } from "./lib/study.ts";

/* Settled in PREREGISTRATION.md */
const DAYS = 60, SHORT_DAYS = 20, WINDOW = 10, MIN_PEERS = 5, LO = 300, MID = 2000, HI = 10_000, QUIET = 60;

type R = { cik: number; name: string; accession: string; period: string; accepted: string; ticker: string; sector: string; sic: string; eligible: boolean; tracked: number; drops: number; firstDrop: boolean; clean: boolean };
const releases = JSON.parse(readFileSync(join(CACHE, "releases.json"), "utf8")) as R[];
const calendar = readYahoo("SPY")!.px.map((p) => p.date);
const plain = (t: string) => t.toUpperCase().replace(/[.\-\/ ]/g, "");

/* ---------------------------------------------------------------- prices */
type FailRow = { cusip: string; symbol: string; date: string; price: number; name: string };
const bySymbol = new Map<string, FailRow[]>(), byCusip = new Map<string, FailRow[]>();
for (const l of readGz(join(CACHE, "fails-index.txt.gz")).split("\n")) {
  const [cusip, symbol, date, price, ...name] = l.split("|");
  const r = { cusip: cusip!, symbol: symbol!, date: date!, price: Number(price), name: name.join("|") };
  for (const [m, k] of [[bySymbol, plain(r.symbol)], [byCusip, r.cusip]] as const) { const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
}
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(inc|corp|corporation|company|holdings?|group|ltd|the|common|stock|class|com|new|plc|trust|partners)$/.test(w));
const sameName = (a: string, b: string) => { const x = words(a), y = words(b); return x.some((w) => y.some((v) => v.startsWith(w.slice(0, 5)) || w.startsWith(v.slice(0, 5)))); };
const dedupe = (rows: FailRow[]): Px[] => { const m = new Map<string, Px>(); for (const r of rows) m.set(r.date, { date: r.date, raw: r.price, adj: r.price }); return [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1)); };

/** Closes from the fails-to-deliver files around `entry`, following the CUSIP even when the symbol changes. */
function failsSeries(r: R, entry: number, notes: string[]): Px[] {
  if (!r.ticker) return [];
  const from = calendar[Math.max(0, entry - 30)]!, to = calendar[Math.min(calendar.length - 1, entry + 10)]!;
  const near = (bySymbol.get(plain(r.ticker)) ?? []).filter((x) => x.date >= from && x.date <= to);
  const n = new Map<string, number>();
  for (const x of near) if (sameName(x.name, r.name) || near.length > 0) n.set(x.cusip, (n.get(x.cusip) ?? 0) + 1);
  const cusip = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!cusip) return [];
  if (!near.some((x) => x.cusip === cusip && sameName(x.name, r.name))) notes.push("name in the price file differs");
  let rows = byCusip.get(cusip)!;
  const end = rows.at(-1)!.date;
  // The same symbol goes on under a new CUSIP: a reverse split or a new holding company.
  const exit = calendar[Math.min(calendar.length - 1, entry + DAYS)]!;
  if (end < exit) {
    const next = (bySymbol.get(plain(r.ticker)) ?? []).filter((x) => x.cusip !== cusip && x.date > end && sameName(x.name, r.name));
    if (next.length && firstAtOrAfter(calendar, next[0]!.date) - firstAtOrAfter(calendar, end) <= 15) {
      const ratio = next[0]!.price / rows.at(-1)!.price, f = ratio > 1.7 ? Math.round(ratio) : ratio < 0.6 ? 1 / Math.round(1 / ratio) : 1;
      notes.push(`new CUSIP from ${next[0]!.date}, factor ${f}`);
      rows = [...rows, ...next.map((x) => ({ ...x, price: x.price / f }))];
    }
  }
  return dedupe(rows);
}
const cache = new Map<string, Series | null>();
const yahoo = (t: string) => { if (!cache.has(t)) cache.set(t, readYahoo(t)); return cache.get(t)!; };
type Source = { source: "Yahoo" | "SEC fails" | "none"; px: Px[]; splits: Series["splits"]; symbol: string; notes: string[] };
const today = new Map<number, string[]>();
async function sourceFor(r: R, entry: number): Promise<Source> {
  const notes: string[] = [];
  if (!today.has(r.cik)) today.set(r.cik, (await loadCompany(r.cik))!.tickers.map((t) => t.toUpperCase()));
  const list = today.get(r.cik)!;
  const fails = failsSeries(r, entry, notes);
  const t = list.find((x) => plain(x) === plain(r.ticker)) ?? list[0];
  const y = t ? yahoo(t) : null;
  if (y && (y.currency === "USD" || !y.currency)) {
    // The Yahoo series must be the company's own: its price as quoted then has to agree with the SEC file.
    const raw = new Map(y.px.map((p) => [p.date, p.raw]));
    const lo = calendar[Math.max(0, entry - 20)]!, hi = calendar[entry]!;
    const ratios = fails.filter((p) => p.date >= lo && p.date <= hi && raw.has(p.date)).map((p) => p.raw / raw.get(p.date)!);
    if (!ratios.length && y.px[0]!.date <= lo) return { source: "Yahoo", px: y.px, splits: y.splits, symbol: t!, notes: [...notes, "not cross-checked"] };
    if (ratios.length && Math.abs(median(ratios) - 1) < 0.03) return { source: "Yahoo", px: y.px, splits: y.splits, symbol: t!, notes };
    if (ratios.length) notes.push(`Yahoo price differs from the SEC file (ratio ${median(ratios).toFixed(3)})`);
  }
  return fails.length ? { source: "SEC fails", px: fails, splits: [], symbol: r.ticker, notes } : { source: "none", px: [], splits: [], symbol: r.ticker || list[0] || "", notes };
}

/* ---------------------------------------------------------- market value */
const concept = (tag: string, cik: number): ShareCount[] => { const p = join(CACHE, "shares", tag, `${String(cik).padStart(10, "0")}.json.gz`); return existsSync(p) ? shareCounts(readGz(p)) : []; };
const counts = new Map<number, { cover: ShareCount[]; average: ShareCount[] }>();
function shares(cik: number, s: Source, date: string): { shares: number; filed: string } | null {
  if (!counts.has(cik)) counts.set(cik, { cover: concept("EntityCommonStockSharesOutstanding", cik), average: concept("WeightedAverageNumberOfSharesOutstandingBasic", cik) });
  const c = counts.get(cik)!;
  const old = calendar[Math.max(0, firstAtOrAfter(calendar, date) - 320)]!;
  const a = sharesAsOf(c.cover, s.splits, date), b = sharesAsOf(c.average, s.splits, date);
  const cover = a && a.end >= old ? a : null, average = b && b.end >= old ? b : null;
  // One class only on the cover: the average count of all classes is the better one.
  if (cover && average && cover.shares < 0.6 * average.shares) return average;
  return cover ?? average;
}

/* -------------------------------------------------- one line per release */
type Line = { r: R; entry: number; src: Source; before: Px | null; shares: { shares: number; filed: string } | null; mv: number | null; h60: Held; h20: Held; announce: number | null };
const lines: Line[] = [];
for (const r of releases) {
  if (!r.tracked && !r.drops) continue;
  const entry = entryIndex(calendar, r.accepted);
  if (entry >= calendar.length) continue;
  const src = await sourceFor(r, entry);
  const before = rawBefore(src.px, calendar, entry);
  const sh = before ? shares(r.cik, src, before.date) : null;
  const h60 = hold(src.px, calendar, entry, entry + DAYS), h20 = hold(src.px, calendar, entry, entry + SHORT_DAYS);
  // The reaction to the release: from the last close before it to the entry close.
  const on = firstAtOrAfter(calendar, r.accepted.slice(0, 10));
  const prior = rawBefore(src.px, calendar, calendar[on] === r.accepted.slice(0, 10) && r.accepted.slice(11) >= "16:00:00" ? on + 1 : on);
  const priorAdj = prior ? src.px.find((p) => p.date === prior.date)!.adj : null;
  lines.push({ r, entry, src, before, shares: sh, mv: before && sh ? (before.raw * sh.shares) / 1e6 : null, h60, h20, announce: priorAdj && h60.entryAdj ? h60.entryAdj / priorAdj - 1 : null });
}
const band = (mv: number | null) => (mv === null ? "" : mv >= LO && mv < MID ? "small" : mv >= MID && mv <= HI ? "mid" : "outside");
const dropAt = new Map<number, number[]>();
for (const l of lines) if (l.r.drops) dropAt.set(l.r.cik, [...(dropAt.get(l.r.cik) ?? []), l.entry]);
const quiet = (cik: number, entry: number) => !(dropAt.get(cik) ?? []).some((e) => e <= entry && entry - e <= QUIET);
const candidates = lines.filter((l) => l.r.clean && l.r.eligible && (band(l.mv) === "small" || band(l.mv) === "mid"));
const byEntry = new Map<number, Line[]>();
for (const l of candidates) byEntry.set(l.entry, [...(byEntry.get(l.entry) ?? []), l]);

type Peers = { level: string; list: { line: Line; ret: number }[] };
function peersOf(e: Line, days: number): Peers {
  const pool: { line: Line; ret: number }[] = [];
  for (let d = e.entry - WINDOW + 1; d <= e.entry; d++) for (const p of byEntry.get(d) ?? []) {
    if (p.r.cik === e.r.cik || !quiet(p.r.cik, e.entry)) continue;
    // The peer is held over the event's own days.
    const h = hold(p.src.px, calendar, e.entry, e.entry + days);
    if (h.ret !== null) pool.push({ line: p, ret: h.ret });
  }
  const b = band(e.mv);
  for (const [level, f] of [["sector and size", (p: Line) => p.r.sector === e.r.sector && band(p.mv) === b], ["sector", (p: Line) => p.r.sector === e.r.sector], ["size", (p: Line) => band(p.mv) === b]] as const) {
    const list = pool.filter((x) => f(x.line));
    if (list.length >= MIN_PEERS) return { level, list };
  }
  return { level: "too few", list: [] };
}

/* ---------------------------------------------------------------- events */
const flagRows = readCsv(join(OUT, "flags-main.csv"));
const sample = new Map(readCsv(join(OUT, "main-sample.csv")).map((r) => [Number(r.cik), r]));
const funnel: Record<string, number> = {};
const step = (k: string) => { funnel[k] = (funnel[k] ?? 0) + 1; };
const events: { l: Line; car: number; car20: number | null; peers: Peers; row: Record<string, unknown>; falling: string }[] = [];
const rows: Record<string, unknown>[] = [], peerRows: Record<string, unknown>[] = [];
const checks: string[] = [];
const priceBy: Record<string, { events: number; withPrice: number }> = {};
for (const l of lines.filter((x) => x.r.firstDrop)) {
  const f = flagRows.filter((x) => x.accession === l.r.accession);
  const listed = sample.get(l.r.cik)?.listed_today === "yes" ? "listed today" : "not listed today";
  const falls = f.map((x) => (x.last_value && x.value_year_before ? (Number(x.last_value) < Number(x.value_year_before) ? "falling" : "not falling") : "unknown"));
  const falling = falls.includes("falling") ? "falling" : falls.includes("not falling") ? "not falling" : "unknown";
  let status = "used", car: number | null = null, car20: number | null = null;
  let peers: Peers = { level: "", list: [] };
  if (!l.r.eligible) status = "no annual report with a float in range yet";
  else if (l.entry + DAYS >= calendar.length) status = "60 days not over yet";
  else {
    const k = (priceBy[listed] ??= { events: 0, withPrice: 0 });
    k.events++;
    if (l.h60.ret !== null) k.withPrice++;
    if (l.h60.status === "no entry price" || l.h60.status === "no later price") status = `no price (${l.h60.status})`;
    else if (l.mv === null) status = "no market value";
    else if (band(l.mv) === "outside") status = "market value outside $300M to $10B";
    else {
      peers = peersOf(l, DAYS);
      if (!peers.list.length) status = "too few peers";
      else {
        car = abnormal(l.h60.ret!, peers.list.map((p) => p.ret));
        const p20 = peersOf(l, SHORT_DAYS);
        car20 = l.h20.ret !== null && p20.list.length ? abnormal(l.h20.ret, p20.list.map((p) => p.ret)) : null;
      }
    }
  }
  step(status);
  const row = {
    status, cik: l.r.cik, company: l.r.name, ticker: l.r.ticker, listed: listed, sector: l.r.sector, sic: l.r.sic, period: l.r.period, accepted_new_york: l.r.accepted, entry_date: l.h60.entryDate || calendar[l.entry], exit_date: l.h60.exitDate,
    metrics_dropped: f.map((x) => x.metric).join(" ; "), last_values: f.map((x) => x.last_value).join(" ; "), values_year_before: f.map((x) => x.value_year_before).join(" ; "), metric_trend: falling,
    market_value_musd: l.mv === null ? "" : Math.round(l.mv), size: band(l.mv), price_before: l.before?.raw ?? "", price_before_date: l.before?.date ?? "", shares_filed: l.shares?.filed ?? "", price_source: l.src.source, price_symbol: l.src.symbol, price_notes: l.src.notes.join("; "),
    return_status: l.h60.status, return_60d: l.h60.ret, peer_level: peers.level, peers: peers.list.length, peer_return_60d: peers.list.length ? mean(peers.list.map((p) => p.ret)) : "", abnormal_60d: car, abnormal_20d: car20, reaction_to_release: l.announce,
    release_url: f[0]?.url, exhibit_url: f[0]?.exhibit, previous_release_url: f[0]?.previous_url,
  };
  rows.push(row);
  if (car === null) continue;
  events.push({ l, car, car20, peers, row, falling });
  for (const p of peers.list) peerRows.push({ event: l.r.accession, event_cik: l.r.cik, level: peers.level, cik: p.line.r.cik, company: p.line.r.name, accession: p.line.r.accession, accepted: p.line.r.accepted, market_value_musd: Math.round(p.line.mv!), return_60d: p.ret });
  // Look-ahead: everything used to pick and size the trade is older than the entry close.
  const at = `${l.h60.entryDate}T16:00:00`;
  if (!(l.r.accepted < at)) checks.push(`${l.r.accession}: release after entry`);
  if (!(l.before!.date < l.h60.entryDate)) checks.push(`${l.r.accession}: size price not before entry`);
  if (!(l.shares!.filed <= l.before!.date)) checks.push(`${l.r.accession}: share count filed after the size price`);
  for (const p of peers.list) {
    if (!(p.line.r.accepted < at)) checks.push(`${l.r.accession}: peer release ${p.line.r.accession} after entry`);
    if (!(p.line.before!.date < l.h60.entryDate) || !(p.line.shares!.filed <= p.line.before!.date)) checks.push(`${l.r.accession}: peer size ${p.line.r.accession} not known at entry`);
  }
}

/* ------------------------------------------------------------------ tests */
const month = (e: (typeof events)[number]) => (e.row.entry_date as string).slice(0, 7);
const pct = (x: number) => Math.round(x * 10_000) / 100;
const show = (f: Fit, i = 0) => ({ estimate_pct: pct(f.beta[i]!), se_pct: pct(f.se[i]!), ci95_pct: [pct(f.lo[i]!), pct(f.hi[i]!)], t: Number(f.t[i]!.toFixed(2)), p: Number(f.p[i]!.toFixed(4)), n: f.n, months: f.clusters });
const avg = (es: typeof events, y: (e: (typeof events)[number]) => number) => (es.length > 2 && new Set(es.map(month)).size > 1 ? show(clusteredOls(es.map(() => [1]), es.map(y), es.map(month))) : { n: es.length });
const primary = clusteredOls(events.map(() => [1]), events.map((e) => e.car), events.map(month));
const withTwenty = events.filter((e) => e.car20 !== null), withReaction = events.filter((e) => e.l.announce !== null);
const reaction = withReaction.map((e) => e.l.announce!), mr = mean(reaction);
const contrast = (es: typeof events, one: (e: (typeof events)[number]) => boolean) => show(clusteredOls(es.map((e) => [1, one(e) ? 1 : 0]), es.map((e) => e.car), es.map(month)), 1);
const known = events.filter((e) => e.falling !== "unknown");
const cars = events.map((e) => e.car), sorted = [...cars].sort((a, b) => a - b);
const cut = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;
const results = {
  computed_at: new Date().toISOString(),
  first_drops: rows.length, funnel,
  primary: { ...show(primary), smallest_detectable_80pct_power_pct: pct(mde(primary.se[0]!, primary.df)), raw_event_return_pct: pct(mean(events.map((e) => e.l.h60.ret!))), peer_return_pct: pct(mean(events.map((e) => mean(e.peers.list.map((p) => p.ret))))), median_pct: pct(median(cars)), sd_pct: pct(sd(cars)), share_negative_pct: pct(cars.filter((c) => c < 0).length / cars.length) },
  // The trade the idea implies: short the company, hold the peers. Its profit is minus the abnormal return, less costs.
  short_side: { before_costs: avg(events, (e) => -e.car), after_half_percent: avg(events, (e) => -e.car - 0.005), after_one_percent: avg(events, (e) => -e.car - 0.01) },
  exploratory: {
    twenty_days: avg(withTwenty, (e) => e.car20!),
    metric_falling: avg(events.filter((e) => e.falling === "falling"), (e) => e.car), metric_not_falling: avg(events.filter((e) => e.falling === "not falling"), (e) => e.car), metric_trend_unknown: events.length - known.length, falling_minus_not: known.length > 5 ? contrast(known, (e) => e.falling === "falling") : null,
    small: avg(events.filter((e) => band(e.l.mv) === "small"), (e) => e.car), mid: avg(events.filter((e) => band(e.l.mv) === "mid"), (e) => e.car), small_minus_mid: contrast(events, (e) => band(e.l.mv) === "small"),
    after_controlling_for_reaction: show(clusteredOls(withReaction.map((e) => [1, e.l.announce! - mr]), withReaction.map((e) => e.car), withReaction.map(month))),
    reaction_slope: Number(clusteredOls(withReaction.map((e) => [1, e.l.announce! - mr]), withReaction.map((e) => e.car), withReaction.map(month)).beta[1]!.toFixed(3)),
    winsorized_5_95: avg(events, (e) => Math.min(cut(0.95), Math.max(cut(0.05), e.car))),
  },
  peers: { levels: Object.fromEntries(["sector and size", "sector", "size"].map((k) => [k, events.filter((e) => e.peers.level === k).length])), median_count: median(events.map((e) => e.peers.list.length)) },
  prices: { coverage: priceBy, source_of_used_events: Object.fromEntries(["Yahoo", "SEC fails"].map((s) => [s, events.filter((e) => e.l.src.source === s).length])), ended_early: events.filter((e) => e.l.h60.status === "ended early").length, not_listed_today_used: events.filter((e) => e.row.listed === "not listed today").length },
  lookahead: { events_checked: events.length, peer_rows_checked: peerRows.length, problems: checks },
};
writeAtomic(join(ROOT, "events.csv"), toCsv(rows));
writeAtomic(join(CACHE, "peers.csv"), toCsv(peerRows));
writeAtomic(join(OUT, "results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
