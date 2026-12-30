/**
 * Fits and tests the Falcon Forecast (research/forecast/PLAN.md). Prints and saves totals only, never a price or a company.
 *
 *   node --max-old-space-size=2500 --import tsx scripts/forecast/run.ts fit --figures FILE
 *   ... rehearse ...           the business part of the final run on the fitting period, with what is fitted
 *   ... final --final --pack DIR --left DIR ...      once, after everything is committed
 *   ... prices --final --pack DIR --left DIR ...     once: the part with prices, for the final run stopped before it (PLAN.md, notes)
 *
 * `--figures`: what figures.ts wrote. `--pack`: a Workflows pack. `--left`: ended.json and prices.json of the companies that left the market.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { sectorForSic } from "../../../collectors/src/shared/sic-sectors.ts";
import { readMarket, withOutside, type Market } from "../../src/market.ts";
import type { Ended, OutsideRow } from "../../src/pack.ts";
import { readFilings, type Fitted } from "../../src/price-forecast.ts";
import { openFinal } from "../projection/guard.ts";
import { businessRows, errorsOf, fit, FITTING, judgeBusiness, judgePrice, judgeRange, priceRows, PRICED, startsIn, TESTING } from "./study.ts";

const root = path.resolve(import.meta.dirname, "../../../..");
const PARAMS = "packages/data-jobs/data/price-forecast.params.json";
const json = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const round = (_: string, v: unknown) => (typeof v === "number" ? Number(v.toPrecision(6)) : v);
const save = (file: string, value: unknown) => fs.writeFileSync(path.join(root, "research/forecast", file), `${JSON.stringify(value, round, 1)}\n`);
const log = (line: string) => console.log(line);

async function everybody(file: string) {
  const sics = json<Record<string, number | null>>(`${file}.sics.json`);
  const { site, filings } = await readFilings(file, Object.keys(sics).map(Number));
  const sector = (cik: number) => (sics[cik] === 6770 ? null : sectorForSic(sics[cik]));
  return { site, filings, sector };
}

const { positionals, values } = parseArgs({ allowPositionals: true, options: { pack: { type: "string" }, left: { type: "string" }, figures: { type: "string" }, final: { type: "boolean" } } });
const { pack, left, figures } = values;
if (!figures) throw new Error("--figures is needed");
const command = positionals[0];
const { site, filings, sector } = await everybody(figures);
log(`${filings.size} companies, ${Math.round(process.memoryUsage().rss / 1e6)} MB`);

if (command === "fit" || command === "rehearse") {
  const { rows, none, odd } = businessRows(filings, sector, startsIn(FITTING.from, FITTING.to), FITTING.known, site, null);
  const months = [...new Set(rows.map((r) => r.month))].sort();
  log(`${rows.length} rows from ${months[0]} to ${months.at(-1)}, ${none} without an outcome by ${FITTING.known}`);
  if (command === "fit") {
    const { fitted, ...how } = fit(rows);
    fs.writeFileSync(path.join(root, PARAMS), `${JSON.stringify({ ...fitted, errors: null }, round)}\n`);
    const top = <T>(t: { best: T; tried: unknown[]; rows: number }) => ({ best: t.best, rows: t.rows, tried: t.tried });
    save("fitting.json", { months, rows: rows.length, none, sales: top(how.sales), lenders: top(how.lenders), margin: top(how.margin) });
    for (const [name, t] of Object.entries(how)) log(`${name}: ${JSON.stringify(t.best)} of ${t.rows} rows; ${JSON.stringify(t.tried.slice(0, 5), round)} ... ${JSON.stringify(t.tried.at(-1), round)}`);
  } else log(JSON.stringify({ odd, ...judgeBusiness(rows, json<Fitted>(path.join(root, PARAMS))) }, (k, v) => (k === "months" ? undefined : round(k, v)), 1));
} else if (command === "final" || command === "prices") {
  if (!pack || !left) throw new Error("--pack and --left are needed");
  // Everything is read before the period is opened, so that a missing file does not cost the only run.
  const listed = readMarket(pack);
  const today = new Set(listed.firms.map((f) => f.cik));
  const ended = json<Ended[]>(path.join(left, "ended.json"));
  const market: Market = withOutside(listed, json<OutsideRow[]>(path.join(left, "prices.json")), ended);
  const gone = new Set(market.firms.flatMap((f) => (today.has(f.cik) && f.left === null ? [] : [f.cik])));
  const { closes } = json<{ closes: number[] }>(path.join(pack, "pack.json"));
  const params = json<Fitted>(path.join(root, PARAMS));
  const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const files = [path.join(pack, "pack.json"), path.join(pack, "prices.bin"), path.join(left, "ended.json"), path.join(left, "prices.json"), figures, `${figures}.sics.json`];
  const inputs = Object.fromEntries(files.map((f) => [`${path.basename(path.dirname(f))}/${path.basename(f)}`, sha(f)]));
  const first = command === "prices" ? json<{ commit: string; inputs: typeof inputs }>(path.join(root, "research/forecast/final-run.json")) : null;
  const before = first ? json<{ business: unknown; price?: unknown }>(path.join(root, "research/forecast/final.json")) : null;
  if (first) {
    if (before!.price) throw new Error("the part with prices is there");
    if (JSON.stringify(first.inputs) !== JSON.stringify(inputs)) throw new Error("other inputs than those of the final run");
    // Nothing that makes a forecast may have changed since. Fails when it did.
    execFileSync("git", ["diff", "--exit-code", "--quiet", first.commit, "--", PARAMS, "packages/data-jobs/src", "apps/web/lib/falcon/financials.ts"], { cwd: root });
  }
  const opened = openFinal({
    root, file: `research/forecast/final-run${first ? "-prices" : ""}.json`, flag: values.final === true, inputs,
    takesPart: [PARAMS, "research/forecast/PLAN.md", "research/forecast/fitting.json", "packages/data-jobs/src", "packages/data-jobs/scripts/forecast", "packages/data-jobs/scripts/projection", "apps/web/lib/falcon/financials.ts"],
  });
  const a = before?.business ?? (() => {
    const business = businessRows(filings, sector, startsIn(TESTING.from, TESTING.to), TESTING.known, site, market);
    return { rows: business.rows.length, withoutOutcome: business.none, sharesNotComparable: business.odd, ...judgeBusiness(business.rows, params) };
  })();
  // Kept before the prices are counted: the period is open only once.
  if (!first) save("final.json", { opened, business: a });
  const said = priceRows(market, startsIn(PRICED.from, PRICED.to), { site, filings, closes }, params, gone);
  const early = said.rows.filter((r) => r.early).length;
  const errors = errorsOf(said.rows);
  const b = { rows: said.rows.length, early, unclear: said.unclear, far: said.far, noForecast: said.reasons, months3: judgePrice(said.rows, 63), months12NotTestedEnough: judgePrice(said.rows, 252), errors };
  const all = (range: unknown) => ({ opened, business: a, ...before, price: { ...b, range, ...(first && { opened }) } });
  save("final.json", all(null));
  save("final.json", all(judgeRange(said.rows, market.days, "2025-08-01")));
  if (Object.keys(errors).length < 4) throw new Error("too few errors for a Low and a High");
  fs.writeFileSync(path.join(root, PARAMS), `${JSON.stringify({ ...params, errors }, round)}\n`);
  log(JSON.stringify({ business: a, price: b }, (k, v) => (k === "months" ? undefined : round(k, v)), 1));
} else throw new Error("commands: fit, rehearse, final");
log(`${Math.round(process.uptime())} s, ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
