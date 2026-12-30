/**
 * The Falcon Forecasts of all stocks (price-forecast.ts), locked once a week and measured 63 and 252 sessions later, as
 * the projections are (projection-locks.ts): after the first session of the week, never changed, never made up for.
 * supabase/migrations/20261230180000_falcon_price_forecasts.sql.
 *
 * ONE LOCK FOR EACH MODEL: `MODELS` has every model that is locked, each with its name and version, its own lock and its
 * own rows in the same week, from the same inputs. A new one (an AI that forecasts sales and margin) is added here and
 * locked next to the others; what was locked before stays and is measured on. Which one a page shows is decided in
 * apps/web/app/app/forecast/read.ts.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { addDays, firstOfWeek, sessionsAfter } from "./calendar.ts";
import type { Db } from "./db.ts";
import { FINANCIALS } from "./financials.ts";
import { cutAt, readMarket, type Market } from "./market.ts";
import { HORIZONS, SETTLE_WAIT, type Place } from "./projection-locks.ts";
import { addsUp, falconForecast, forecastOf, hashOf, inputsOn, readFilings, readParams, REASONS, ROWS, type Forecast, type Inputs, type Model, type Params, type Sources } from "./price-forecast.ts";

/** Figures that end longer before the start day than this are old. */
const OLD_DAYS = 7;
/** At least such a share of the companies has written something off since 2021; with fewer the job's kept files do not have it yet. */
const FEWEST_WRITTEN_OFF = 0.1;

export const modelsOf = (p: Params): Model[] => [falconForecast(p)];

/** The numbers that are kept of each forecast, in this order: what it was made from, then what the model made of it. */
const NUMBERS: ReadonlyArray<readonly [name: string, of: (i: Inputs, f: Forecast) => number | null]> = [
  ...(["last 12 months", "12 months before", "24 months before"] as const).flatMap((name, k) => [[`sales, ${name}`, (i) => i.sales[k]!], [`profit, ${name}`, (i) => i.profit[k]!]] as Array<readonly [string, (i: Inputs) => number | null]>),
  ["written off in one go", (i) => i.oneTime],
  ["own growth", (i) => i.growth.own],
  ["growth of its group", (i) => i.growth.middle],
  ["how much its growth jumped around", (i) => i.growth.jumps],
  ["shares", (i) => i.shares!.now],
  ["shares a year before", (i) => i.shares!.before],
  ["multiple today", (i) => i.multiple!.today],
  ["multiple, own middle", (i) => i.multiple!.own],
  ["multiple, sector middle", (i) => i.multiple!.sector],
  ["sales or profit ahead", (_, f) => f.parts.base],
  ["margin ahead", (_, f) => f.parts.margin],
  ["shares ahead", (_, f) => f.parts.shares],
  ["multiple ahead", (_, f) => f.parts.multiple],
];

/** A row of falcon.price_forecasts. */
export type Stock = { cik: number; close: number | null; low: number | null; mid: number | null; high: number | null; months3: number | null; measured: string; cells: string; one_time: boolean; inputs: Array<number | null> | null; inputs_sha256: string; reason: string };
export type Week = { day: string; about: { name: string; version: string } & Record<string, unknown>; stocks: Stock[] };

/** Every stock that was listed on `day`, by every model, from what was known after its close. */
export function forecastDay(m: Market, day: string, s: Sources, params: Params, models: readonly Model[] = modelsOf(params)): Week[] {
  const known = cutAt(m, day);
  if (known.days.at(-1) !== day) throw new Error(`the prices do not have ${day}`);
  if (!params.errors) throw new Error("the errors for Low and High are missing");
  const inputs = inputsOn(known, known.days.length - 1, s, params.margin);
  return models.map((model) => ({
    day,
    about: {
      name: model.name,
      version: model.version,
      tested: model.tested,
      sessions: HORIZONS,
      /** The first pack that has the results in it. */
      results_from: Object.fromEntries(HORIZONS.map((h) => [h, sessionsAfter(day, h + SETTLE_WAIT)])),
      /** The day of the forecast. */
      until: sessionsAfter(day, HORIZONS[1]),
      params_sha256: crypto.createHash("sha256").update(JSON.stringify(params)).digest("hex"),
      inputs: NUMBERS.map(([name]) => name),
      rows: ROWS,
      reasons: REASONS,
    },
    stocks: inputs.map((i): Stock => {
      const f = forecastOf(model, i, params.errors);
      const base = { cik: i.cik, close: i.close, inputs_sha256: `\\x${hashOf(i)}` };
      if ("none" in f) return { ...base, low: null, mid: null, high: null, months3: null, measured: "", cells: "", one_time: false, inputs: null, reason: f.none };
      const columns = [f.last, f.low, f.mid, f.high];
      if (columns.some((c) => !addsUp(f.by, c, i.close!)) || !(f.low.price <= f.mid.price && f.mid.price <= f.high.price)) throw new Error(`the table of company ${i.cik} does not add up`);
      return { ...base, low: f.low.price, mid: f.mid.price, high: f.high.price, months3: f.months3, measured: f.by, cells: columns.flatMap((c) => c.cells).join("|"), one_time: f.oneTime, inputs: NUMBERS.map(([, of]) => of(i, f)), reason: "" };
    }),
  }));
}

/** The figures of a pack's companies. Fails when they are missing or too old: then no week is locked, and it is tried again. */
export async function sourcesIn(dir: string, day: string, m: Market): Promise<Sources> {
  const file = path.join(dir, FINANCIALS);
  if (!fs.existsSync(file)) throw new Error("the pack has no financials");
  const { site, filings } = await readFilings(file, m.firms.map((f) => f.cik));
  const body = fs.readFileSync(file);
  const { through } = JSON.parse(body.toString("utf8", 4, 4 + body.readUInt32LE())) as { through: string };
  if (through < addDays(day, -OLD_DAYS)) throw new Error(`the financials end on ${through}`);
  const written = [...filings.values()].filter((f) => f.rows.some((r) => r.figure === "impairment")).length;
  if (written < FEWEST_WRITTEN_OFF * filings.size) throw new Error("the financials do not have what companies wrote off: see impairments.json in packages/data-jobs/PACK.md");
  const { closes } = JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8")) as { closes: number[] };
  return { site, filings, closes };
}

/** The forecasts of the newest week in the pack at `dir`, for the page of a development server. Nothing is locked. */
export async function newestForecasts(dir: string): Promise<{ lock: object; stocks: Stock[] }> {
  const m = readMarket(dir);
  const day = firstOfWeek(m.days.at(-1)!);
  const [{ about, stocks }] = forecastDay(m, day, await sourcesIn(dir, day, m), readParams()) as [Week];
  return { lock: { ...about, day, late: false }, stocks };
}

/** Where the weeks of a model are kept, for dueWork, writeMissed and settleWeek of projection-locks.ts. */
export const placeOf = ({ name, version }: Pick<Model, "name" | "version">): Place => {
  if (!/^[a-z0-9.-]+$/.test(name + version)) throw new Error(`${name} ${version} cannot be the name of a model`);
  return { locks: `price-forecast:${name}:${version}:%`, key: `falcon.price_forecast_key($1, '${name}', '${version}')`, rows: "falcon.price_forecasts", results: "falcon.price_forecast_results" };
};

/** Null: that week is locked or missed already. The database refuses a week that is over. */
export async function lockForecastWeek(db: Db, { day, about, stocks }: Week): Promise<number | null> {
  const [r] = await db.query(`select falcon.lock_price_forecasts($1, $2, $3)::float8 as seq`, [day, JSON.stringify(about), JSON.stringify(stocks)]);
  return r!.seq as number | null;
}
