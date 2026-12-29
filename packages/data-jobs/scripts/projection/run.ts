/**
 * Runs the test of the projections (research/projection/PLAN.md). Reads a Workflows pack and, if given, the prices of
 * companies that left; prints and saves totals only, never a price.
 *
 *   node --max-old-space-size=2500 --import tsx scripts/projection/run.ts develop --pack DIR [--left DIR] --work DIR
 *   ... develop2 ...           version 2, with version 1 as it was frozen; needs the figures of the companies
 *   ... rehearse ...           the code of the final run on the development period, with what is frozen
 *   ... final --final ...      once, after both versions are frozen and committed
 *
 * `--work`: for the Treasury's rates. The numbers of shares come from the pack's cache, `--shares`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Shares } from "../../src/buyback.ts";
import { readMarket, withOutside } from "../../src/market.ts";
import type { Ended, OutsideRow } from "../../src/pack.ts";
import type { Financials, Trades } from "../../src/projection-v2.ts";
import { type Params } from "../../src/projection.ts";
import { readRates } from "../../src/treasury.ts";
import { DEVELOPMENT, openFinal, openPeriod, startDays } from "./guard.ts";
import { buildRows, fitV2, interval, judge, leftOut, PULLS, report, saidByA, saidByB, saidByV1, shapeOf, TRIED, type Extra, type Frozen, type Report, type Row } from "./study.ts";

const root = path.resolve(import.meta.dirname, "../../../..");
const out = path.join(root, "research/projection");
const log = (line: string) => console.log(line);

/** The numbers of shares SEC has per quarter, as buyback.ts keeps them; nothing is asked for. */
export function sharesIn(dir: string): Shares {
  const all = new Map<number, Array<readonly [string, number, number]>>();
  for (const f of fs.readdirSync(dir).sort()) {
    const wait = f.startsWith("dei-") ? 30 : 100;
    for (const [cik, counted, n] of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Array<[number, string, number]>) {
      if (!(n > 0)) continue;
      const list = all.get(cik);
      if (list) list.push([counted, n, wait]);
      else all.set(cik, [[counted, n, wait]]);
    }
  }
  return all;
}

const json = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;

/** The companies' figures as they were filed. Task 1 brings them; without them version 2 is not fitted. */
const FIGURES: Financials | null = null;

export function load(pack: string, left: string | undefined) {
  let market = readMarket(pack);
  const { closes } = json<{ closes: number[] }>(path.join(pack, "pack.json"));
  const ciks = market.firms.map((f) => f.cik);
  const today = new Set(ciks);
  let gone = new Set<number>();
  if (left) {
    const ended = json<Ended[]>(path.join(left, "ended.json"));
    market = withOutside(market, json<OutsideRow[]>(path.join(left, "prices.json")), ended);
    gone = new Set([...ended.map((e) => e.cik), ...market.firms.map((f) => f.cik).filter((c) => !today.has(c))]);
  }
  const by = <T>(add: (put: (cik: number, v: T) => void) => void) => {
    const map = new Map<number, T[]>();
    add((cik, v) => void (map.get(cik)?.push(v) ?? map.set(cik, [v])));
    return map;
  };
  const insider = json<{ company: number[]; at: number[]; side: number[]; value: number[] }>(path.join(pack, "insider.json"));
  const bought: Trades = by((put) => insider.company.forEach((c, i) => insider.side[i] === 0 && put(ciks[c]!, { at: insider.at[i]!, value: insider.value[i]! })));
  const upcoming = json<{ company: number[]; at: number[] }>(path.join(pack, "upcoming.json"));
  const releases = by<number>((put) => upcoming.company.forEach((c, i) => put(ciks[c]!, upcoming.at[i]!)));
  const extra: Extra = { financials: FIGURES ?? (() => null), bought, releases, closes, gone };
  return { market, extra };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const num = (v: number) => v.toFixed(5);
export function tables(reports: Record<string, Report>): string {
  const names = Object.keys(reports);
  const lines = [`| | rows | ${names.map((n) => `${n}: in 50% | in 80% | loss`).join(" | ")} |`, `|---|---|${names.map(() => "---|---|---").join("|")}|`];
  const row = (label: string, pick: (r: Report) => Report["all"] | undefined) => lines.push(`| ${label} | ${pick(reports[names[0]!]!)?.n ?? 0} | ${names.map((n) => ((m) => (m ? `${pct(m.in50)} | ${pct(m.in80)} | ${num(m.loss)}` : "| |"))(pick(reports[n]!))).join(" | ")} |`);
  row("All", (r) => r.all);
  row("Today's companies only", (r) => r.today);
  for (const part of ["size", "sector", "month"] as const) for (const key of Object.keys(reports[names[0]!]![part])) row(key, (r) => r[part][key]);
  return lines.join("\n");
}
/** Without the losses of the single rows. */
const slim = ({ losses: _, ...rest }: Report) => rest;
const round = (_: string, v: unknown) => (typeof v === "number" ? Number(v.toPrecision(6)) : v);
export const save = (file: string, value: unknown) => fs.writeFileSync(path.join(out, file), `${JSON.stringify(value, round, 1)}\n`);

type Choice = Pick<Params, "measure" | "half" | "recent" | "pull" | "middle">;

async function develop(pack: string, left: string | undefined, sharesDir: string, work: string): Promise<void> {
  const t0 = Date.now();
  const { market, extra } = load(pack, left);
  const { market: m, days } = openPeriod(market, null);
  log(`${m.firms.length} companies, ${days.length} start days from ${days[0]} to ${days.at(-1)}, data up to ${m.days.at(-1)}`);
  const rates = await readRates(work, 2024, "2025-12-31");
  const { rows: all, reasons, unclear, early } = buildRows(m, days, sharesIn(sharesDir), rates, extra, null);
  const rows = all.filter((r): r is Row & { y3: number } => r.y3 !== null);
  const y = rows.map((r) => r.y3!);
  log(`${rows.length} rows, ${unclear} without a known outcome, ${early} ended early; none: ${JSON.stringify(reasons)}; ${Math.round((Date.now() - t0) / 1000)} s`);

  const loss = (said: ReturnType<typeof saidByA>, bySize = false) => report(rows, y, leftOut(rows, y, said, bySize));
  const mean = (c: Choice) => {
    const said = saidByV1(rows, c);
    const points = leftOut(rows, y, said);
    let sum = 0;
    for (let i = 0; i < y.length; i++) for (let k = 0; k < 5; k++) sum += ((q, l) => (y[i]! >= q ? l * (y[i]! - q) : (1 - l) * (q - y[i]!)))(points[i * 5 + k]!, [0.1, 0.25, 0.5, 0.75, 0.9][k]!) / 5;
    return sum / y.length;
  };
  const tried = TRIED.flatMap((t) => PULLS.map((pull): Choice => ({ ...t, pull, middle: "formula" }))).map((c) => ({ ...c, loss: mean(c) })).sort((p, q) => p.loss - q.loss);
  log(`first and last of ${tried.length}: ${JSON.stringify([...tried.slice(0, 6), tried.at(-1)], round)}`);
  const { loss: _, ...best } = tried[0]!;
  const one = loss(saidByV1(rows, best));
  const each = loss(saidByV1(rows, best), true);
  const bySize = each.all.loss < one.all.loss;
  log(`shape: one for all ${num(one.all.loss)}, one per size ${num(each.all.loss)}`);
  const formula = bySize ? each : one;
  const flat = loss(saidByV1(rows, { ...best, middle: "close" }), bySize);
  const middle = interval(rows, (i) => formula.losses[i]! - flat.losses[i]!);
  const difference = formula.all.loss - flat.all.loss;
  const keepsFormula = difference < 0 && middle[1] < 0;
  log(`middle: formula ${num(formula.all.loss)}, last close ${num(flat.all.loss)}, difference ${difference.toFixed(6)} from ${middle.map((v) => v.toFixed(6)).join(" to ")}: ${keepsFormula ? "formula" : "last close"}`);
  const chosen: Choice = { ...best, middle: keepsFormula ? "formula" : "close" };
  const v1 = keepsFormula ? formula : flat;
  const [a, b] = [loss(saidByA(rows)), loss(saidByB(rows))];
  const against = (o: Report) => ({ difference: v1.all.loss - o.all.loss, interval: interval(rows, (i) => v1.losses[i]! - o.losses[i]!) });
  const said = saidByV1(rows, chosen);
  const everything = () => true;
  const shape: Params["shape"] = bySize ? (Object.fromEntries(["large", "mid", "small", "tiny"].map((s) => [s, shapeOf(y, said, (i) => rows[i]!.size === s)])) as Extract<Params["shape"], { large: number[] }>) : { all: shapeOf(y, said, everything) };
  const five = [0.1, 0.25, 0.5, 0.75, 0.9];
  const compared = { a: shapeOf(y, saidByA(rows), everything, five), b: shapeOf(y, saidByB(rows), everything, five) };
  const params: Params & { compared: typeof compared } = { ...chosen, shape, compared };
  fs.writeFileSync(path.join(root, "packages/data-jobs/data/projection-v1.params.json"), `${JSON.stringify(params, round)}\n`);
  save("development.json", { days: [days[0], days.at(-1)], rows: rows.length, unclear, early, reasons, tried, shape: { oneForAll: one.all.loss, bySize: each.all.loss }, middle: { formula: formula.all.loss, close: flat.all.loss, difference, interval: middle }, chosen: { ...chosen, shape: bySize ? "by size" : "all" }, v1: slim(v1), a: slim(a), b: slim(b), againstA: against(a), againstB: against(b) });
  log(tables({ "Version 1": v1, "(a)": a, "(b)": b }));
  log(`against (a) ${JSON.stringify(against(a), round)}, against (b) ${JSON.stringify(against(b), round)}`);
  log(`intervals ${JSON.stringify({ v1: v1.intervals, a: a.intervals, b: b.intervals }, round)}; plain ratios ${JSON.stringify([v1, a, b].map((r) => r.ratioLoss), round)}; above the middle ${JSON.stringify([v1, a, b].map((r) => r.all.above), round)}`);
  log(`${Math.round((Date.now() - t0) / 1000)} s, ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
}

const PARAMS = "packages/data-jobs/data/projection-v1.params.json";
const PARAMS2 = "packages/data-jobs/data/projection-v2.params.json";
const frozen = (): Frozen => ({ v1: json(path.join(root, PARAMS)), v2: fs.existsSync(path.join(root, PARAMS2)) ? json<{ weights: Frozen["v2"] }>(path.join(root, PARAMS2)).weights : null });

async function develop2(pack: string, left: string | undefined, sharesDir: string, work: string): Promise<void> {
  if (!FIGURES) throw new Error("the figures of Task 1 are not connected yet");
  const { market, extra } = load(pack, left);
  const { market: m, days } = openPeriod(market, null);
  const { rows: all } = buildRows(m, days, sharesIn(sharesDir), await readRates(work, 2024, "2025-12-31"), extra, null);
  const rows = all.filter((r) => r.y3 !== null);
  const y = rows.map((r) => r.y3!);
  const { v1 } = frozen();
  const fit = fitV2(rows, y, saidByV1(rows, v1), !("all" in v1.shape));
  const [one, two] = [report(rows, y, fit.one), report(rows, y, fit.points)];
  const gain = { difference: two.all.loss - one.all.loss, interval: interval(rows, (i) => two.losses[i]! - one.losses[i]!) };
  fs.writeFileSync(path.join(root, PARAMS2), `${JSON.stringify({ penalty: fit.penalty, weights: fit.weights }, round)}\n`);
  save("development-v2.json", { tried: fit.tried, penalty: fit.penalty, weights: fit.weights, v1: slim(one), v2: slim(two), gain });
  log(tables({ "Version 1": one, "Version 2": two }));
  log(JSON.stringify({ tried: fit.tried, weights: fit.weights, gain }, round));
}

/** `opened` null: only a rehearsal, on the development period. */
async function last(pack: string, left: string | undefined, sharesDir: string, work: string, flag: boolean, rehearsal: boolean): Promise<void> {
  // Everything is read before the period is opened, so that a missing file does not cost the only run.
  const rates = await readRates(work, 2024, rehearsal ? "2025-12-31" : "2026-12-28");
  const { market, extra } = load(pack, left);
  const shares = sharesIn(sharesDir);
  const known = frozen();
  if (!known.v2 && !rehearsal) throw new Error("version 2 is not frozen: both are tested in the same run");
  const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const files = [...["pack.json", "prices.bin", "insider.json", "upcoming.json"].map((f) => path.join(pack, f)), ...(left ? ["ended.json", "prices.json"].map((f) => path.join(left, f)) : [])];
  const opened = rehearsal ? null : openFinal({
    root, file: "research/projection/final-run.json", flag, inputs: Object.fromEntries(files.map((f) => [path.basename(path.dirname(f)) + "/" + path.basename(f), sha(f)])),
    takesPart: [PARAMS, PARAMS2, "research/projection/PLAN.md", "packages/data-jobs/src", "packages/data-jobs/scripts/projection"],
  });
  const { market: m, days } = openPeriod(market, opened);
  const { rows, reasons, unclear, early } = buildRows(m, days, shares, rates, extra, opened);
  // A year after the start days of 2025: about one look, so it is shown and never judged.
  const year = opened ? buildRows(m, startDays(m.days, DEVELOPMENT.from, DEVELOPMENT.to), shares, rates, extra, opened, true).rows : [];
  const [three, twelve] = [judge(rows, known, 63)!, judge(year, known, 252)];
  const told = (j: NonNullable<ReturnType<typeof judge>>) => ({ ...j, reports: Object.fromEntries(Object.entries(j.reports).map(([k, r]) => [k, slim(r)])) });
  const result = { opened, days: [days[0], days.at(-1)], rows: rows.length, unclear, early, reasons, months3: told(three), months12NotTested: twelve && { ...told(twelve), v1: undefined, v2: undefined } };
  if (opened) save("final.json", result);
  log(tables(three.reports));
  log(JSON.stringify({ rows: rows.length, unclear, early, reasons, v1: three.v1, v2: three.v2, v1AgainstA: three.v1AgainstA, v1AgainstB: three.v1AgainstB, v2AgainstV1: three.v2AgainstV1, intervals: Object.fromEntries(Object.entries(three.reports).map(([k, r]) => [k, r.intervals])) }, round, 1));
  if (twelve) log(`12 months, not tested yet:\n${tables(twelve.reports)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { pack: { type: "string" }, left: { type: "string" }, shares: { type: "string" }, work: { type: "string" }, final: { type: "boolean" } } });
  const { pack, left, shares, work } = values;
  if (!pack || !shares || !work) throw new Error("--pack, --shares and --work are needed");
  const command = positionals[0];
  if (command === "develop") await develop(pack, left, shares, work);
  else if (command === "develop2") await develop2(pack, left, shares, work);
  else if (command === "rehearse" || command === "final") await last(pack, left, shares, work, values.final === true, command === "rehearse");
  else throw new Error("commands: develop, develop2, rehearse, final");
}
