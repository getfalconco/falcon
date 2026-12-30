/**
 * The AI's price forecast of one company (packages/data-jobs/src/ai-forecast), as it was saved, in the place of the
 * formula's. Where the AI has none, or none that may still be shown, the formula's stays. Worked out from licensed prices
 * and only for its owner: ask only for somebody `maySeeForecast` lets in.
 *
 * Nothing here, and nothing that the website loads, can ask the AI (ai.test.ts).
 *
 * A development server without the tables reads .data/ai-forecast/forecasts.ndjson instead (git-ignored).
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Query } from "@/lib/falcon/db";
import { forecastOf } from "./read";
import type { AiForecast, AiHorizon, ShownForecast } from "./types";

type Source = { title: string; link: string | null; date: string };
type Said = { change: number; price: number; low_price: number; high_price: number; nothingNew: boolean; reasons: { text: string; sources: Source[] }[] };
type Row = { cik: number; day: string; until: string; close: number; model: string; prompt: string; status: string; why: string[]; changed: Source[]; previous: { day: string; change3: number; change12: number } | null; months3: Said | null; months12: Said | null };
type Asked = { env?: Readonly<Record<string, string | undefined>>; now?: number; local?: () => Promise<string> };

/** Its 3 months are over by then, and results came in between: without a newer one the formula's is shown again. */
const OLD_DAYS = 92;
const MOST_NEWS = 3;

const fromFile = () => fs.readFile(path.join(process.cwd(), ".data", "ai-forecast", "forecasts.ndjson"), "utf8");
/** Other people's titles and a model's sentences, in the signs that the app uses. */
const plain = (text: string) => text.replace(/\s*[\u2014\u00b7]\s*/g, ", ").replace(/\u2013/g, "-").trim();
/** Only a page on the web, never a script or an address inside the app. */
const page = (link: string | null) => (link && /^https:\/\/[^\s"'<>]+$/.test(link) ? link : null);
const source = ({ title, link, date }: Source): Source => ({ title: plain(title), link: page(link), date });

/** Asked once more only while the tables are missing, as in read.ts. */
let there = false;
async function areThere(query: Query): Promise<boolean> {
  if (!there) there = (await query<{ there: boolean }>("select to_regclass('falcon.ai_forecasts') is not null as there"))[0]?.there === true;
  return there;
}

const horizon = ({ change, price, low_price, high_price, nothingNew, reasons }: Said): AiHorizon => ({ change, mid: price, low: low_price, high: high_price, nothingNew, reasons: reasons.map((r) => ({ text: plain(r.text), sources: r.sources.map(source) })) });

type Finished = { compared: number; ai_error: number; formula_error: number; no_change_error: number };
const whole = (share: number) => `${Math.round(100 * share)}%`;
/** Of all its forecasts whose 3 months are over: the three next to each other. */
async function recordOf(query: Query, { model, prompt }: Row): Promise<string | null> {
  const [r] = await query<Finished>("select compared::int, ai_error, formula_error, no_change_error from falcon.ai_forecast_record() where model = $1 and prompt = $2 and sessions = 63 and compared > 0", [model, prompt]);
  return r ? `3 months: ${r.compared.toLocaleString("en-US")} finished, middle error ${whole(r.ai_error)}, formula ${whole(r.formula_error)}, no change ${whole(r.no_change_error)}` : null;
}

/** Null when there is none to show. */
export async function aiForecastOf(query: Query, cik: string | number, { env = process.env, now = Date.now(), local = fromFile }: Asked = {}): Promise<ShownForecast | null> {
  const saved = await areThere(query);
  let row: Row | undefined;
  if (saved)
    [row] = await query<Row>(
      `select cik, day::text as day, until::text as until, close, model, prompt, status, why, changed, previous, months3, months12
       from falcon.ai_forecasts where cik = $1 and status = 'forecast' order by lock_seq desc limit 1`,
      [cik],
    );
  else if (env.NODE_ENV === "development") {
    const text = await local().catch(() => "");
    row = text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Row).findLast((r) => r.cik === Number(cik) && r.status === "forecast");
  }
  if (!row?.months3 || !row.months12 || now - Date.parse(row.day) > OLD_DAYS * 86_400_000) return null;
  const { day, until, close, previous, changed, why } = row;
  const [three, twelve] = [horizon(row.months3), horizon(row.months12)];
  const before: AiForecast["before"] = previous && { day: previous.day, months3: previous.change3, months12: previous.change12, news: changed.slice(0, MOST_NEWS).map(source), moved: why.includes("price") };
  return { day, until, close, months3: three.mid, low: twelve.low, mid: twelve.mid, high: twelve.high, rows: [], record: saved ? await recordOf(query, row) : null, ai: { months3: three, months12: twelve, before } };
}

/** What stands in the place of the forecast: the AI's, else the formula's. */
export const shownForecastOf = async (query: Query, cik: string | number, asked: Asked = {}): Promise<ShownForecast> => (await aiForecastOf(query, cik, asked)) ?? forecastOf(query, cik, asked);
