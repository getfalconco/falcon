/**
 * The two services and the commands run by hand.
 *
 *   node --import tsx src/main.ts events
 *   node --import tsx src/main.ts daily
 *   node --import tsx src/main.ts check
 *
 * By hand, with the owner's DATABASE_URL (--env-file apps/web/.env.local):
 *
 *   ... copy-prices --disk-gb 8 [--apply] [--from 2026-01-01] [--gaps gaps.csv] [--quote]
 *                                                           the old price table into falcon.prices; a dry run without --apply
 *   ... copy-releases --disk-gb 8 [--apply]                 the old earnings releases into falcon.events, for the forecasts
 *   ... backfill [--symbols AAA,BBB] [--max-usd 1]          companies without any price: their names and a quote; it buys only the --symbols, with --max-usd
 *   ... fill-history --from 2026-12-10 [--max-usd 1 --disk-gb 8]   the days before the first price of companies whose first one is on that day or later
 *   ... fill-days [--max-usd 1]                             single days missing between a company's first and last price
 *   ... reader-login                                        a password for the website's read-only role, into the env file
 *   ... jobs-login                                          the same for the jobs' own role, to copy to Railway
 *
 * The Workflows page's data as files, with the read-only role; repeat it to add the new days:
 *
 *   ... pack [--out ../../apps/web/.data/workflows] [--full] [--prices-only]
 *
 * It ends with the numbers of all stocks for the company pages. They can be counted again by themselves, from the files that are there:
 *
 *   ... numbers [--out ../../apps/web/.data/workflows]
 *
 * This week's projections from that folder, for the page of a development server while their tables are not there (git-ignored, never read in production):
 *
 *   ... projection-file [--pack ../../apps/web/.data/workflows] [--out ../../apps/web/.data/projection/current.json]
 *
 * The same for the week's price forecasts (into .data/forecast/current.json):
 *
 *   ... forecast-file [--pack ...] [--out ...]
 *
 * Once, before `daily` can go on with it: that folder with its cache into the private bucket, and the pack named for the pages.
 *
 *   ... pack-seed [--out ...]
 *
 * What companies earned, spent, have and owe (financials.ts). The first time it reads SEC's files since 2021, one after the
 * other: about 3.5 GB and half an hour, on a disk with 3 GB free. From then on `pack` and `daily` go on with it. Then its part of
 * the cache into the private bucket, at an hour when no `daily` runs; the rest of the bucket stays as it is.
 *
 *   ... financials [--out ...]
 *   ... financials-seed [--out ...]
 *
 * The AI's price forecast (ai-forecast/). Both ask the AI only with --max-usd: without it they read free sources and say what
 * would be asked and what it would cost. The trial: 10 stocks, 3 times each, the same bytes. Then the stocks that are followed
 * (from the database) or named, and of them only those to which something happened. Kept in .data/ai-forecast, or with
 * --database in the falcon schema.
 *
 *   ... ai-trial [--symbols AAA,BBB] [--max-usd 5]
 *   ... ai-forecast [--symbols AAA,BBB] [--database] [--max-usd 1]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { DatabentoClient, loadEnvFile } from "@falcon/collectors";
import { runAi } from "./ai-forecast/command.ts";
import { discord } from "./alerts.ts";
import { addDays, newYork } from "./calendar.ts";
import { companyRows, facts, type CikMap } from "./companies.ts";
import { connect } from "./db.ts";
import { FINANCIALS, isKept, makeFinancials } from "./financials.ts";
import { backfill, companyList, copyPrices, copyReleases, dryRun, fillDays, fillHistory, priceGaps } from "./import.ts";
import { runDaily, runEvents, type Deps } from "./jobs.ts";
import { LOGINS, newLogin } from "./login.ts";
import { buildPack, type Built } from "./pack.ts";
import { keepCache, packStore, publishPack } from "./pack-store.ts";
import { addNumbers } from "./numbers.ts";
import { newestForecasts } from "./price-forecast-locks.ts";
import { newestWeek } from "./projection-locks.ts";
import { supabaseStore } from "./raw.ts";
import { readRates } from "./treasury.ts";

const log = (line: string) => console.log(line);
const env = (name: string) => process.env[name]?.trim() || null;

function need(...names: string[]): string {
  for (const n of names) if (env(n)) return env(n)!;
  throw new Error(`${names[0]} is not set`);
}

const BY_HAND = ["copy-prices", "copy-releases", "backfill", "fill-history", "fill-days", "reader-login", "jobs-login"];

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { "env-file": { type: "string" }, ciks: { type: "string" }, gaps: { type: "string" }, from: { type: "string" }, "disk-gb": { type: "string" }, quote: { type: "boolean" }, apply: { type: "boolean" }, out: { type: "string" }, pack: { type: "string" }, full: { type: "boolean" }, "prices-only": { type: "boolean" }, "max-usd": { type: "string" }, symbols: { type: "string" }, database: { type: "boolean" } },
  });
  if (values["env-file"]) loadEnvFile(values["env-file"]);
  const command = positionals[0] ?? "";
  const folder = path.resolve(values.out ?? path.join(import.meta.dirname, "../../../apps/web/.data/workflows"));
  if (command === "pack") {
    await buildPack({ databaseUrl: need("FALCON_READER_DATABASE_URL"), out: folder, keepPrices: !values.full, pricesOnly: values["prices-only"], log });
    return void (await addNumbers(folder, log));
  }
  if (command === "numbers") return void (await addNumbers(folder, log));
  if (command === "projection-file" || command === "forecast-file") {
    const data = path.join(import.meta.dirname, "../../../apps/web/.data");
    const file = path.resolve(values.out ?? path.join(data, command.replace("-file", ""), "current.json"));
    const pack = path.resolve(values.pack ?? path.join(data, "workflows"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const save = (week: { stocks: Array<{ reason: string }> }, what: string) => {
      fs.writeFileSync(file, JSON.stringify(week));
      log(`${week.stocks.filter((s) => !s.reason).length} ${what} and ${week.stocks.filter((s) => s.reason).length} reasons for none in ${file}`);
    };
    if (command === "forecast-file") return save(await newestForecasts(pack), "forecasts");
    // Not into the folder of the test's own inputs.
    const kept = fs.mkdtempSync(path.join(os.tmpdir(), "rates-"));
    const week = await newestWeek(pack, (day) => readRates(kept, Number(addDays(day, -10).slice(0, 4)), day), log);
    fs.rmSync(kept, { recursive: true });
    return save(week, "projections");
  }
  if (command === "ai-trial" || command === "ai-forecast") {
    const symbols = values.symbols?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
    return runAi(command, { data: path.join(import.meta.dirname, "../../../apps/web/.data"), pack: values.pack ? path.resolve(values.pack) : null, symbols, maxUsd: Number(values["max-usd"] ?? 0), database: values.database ? () => connect(need("FALCON_JOBS_DATABASE_URL")) : null, log });
  }
  if (command === "financials") {
    const { companies, benchmark } = JSON.parse(fs.readFileSync(path.join(folder, "pack.json"), "utf8")) as { companies: { cik: number[] }; benchmark: number };
    return makeFinancials(path.join(folder, "cache", "balance"), new Set(companies.cik.filter((_, i) => i !== benchmark)), path.join(folder, FINANCIALS), addDays(newYork(Date.now()).date, -1), log);
  }
  if (command === "financials-seed") {
    const kept = await keepCache(packStore(need("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY")), path.join(folder, "cache"), isKept);
    return log(`${kept.files} files of the financials sent, ${Math.round(kept.bytes / 1e6)} MB`);
  }
  const byHand = BY_HAND.includes(command);
  if (!byHand && !["events", "daily", "check", "pack-seed"].includes(command)) throw new Error(`commands: events, daily, check, pack, numbers, pack-seed, financials, financials-seed, projection-file, forecast-file, ai-trial, ai-forecast, ${BY_HAND.join(", ")}`);

  // Somebody is watching a command run by hand: its messages stay on the screen.
  const send = byHand || command === "check" || command === "pack-seed" ? async (text: string) => log(text) : discord(need("ALERTS_DISCORD_WEBHOOK_URL"));
  let db;
  try {
    db = await connect(byHand ? need("DATABASE_URL") : need("FALCON_JOBS_DATABASE_URL"));
  } catch (err) {
    // Without the database nothing remembers what was said, so this is said in one hour of the day only.
    if (command === "daily" && Math.floor(newYork(Date.now()).minute / 60) === 9) await send("Falcon data: the database cannot be reached, so no job runs.").catch(() => undefined);
    throw err;
  }
  try {
    if (command === "check") {
      const v = (await db.query(`select checked::float8 as checked, broken_at::float8 as broken from falcon.verify_locks()`))[0]!;
      const p = (await db.query(`select to_regclass('falcon.projections') is not null as there`))[0]!.there ? (await db.query(`select weeks::float8 as weeks, broken_at::float8 as broken from falcon.verify_projections()`))[0]! : null;
      const f = (await db.query(`select to_regclass('falcon.price_forecasts') is not null as there`))[0]!.there ? (await db.query(`select weeks::float8 as weeks, broken_at::float8 as broken from falcon.verify_price_forecasts()`))[0]! : null;
      const a = (await db.query(`select to_regclass('falcon.ai_forecasts') is not null as there`))[0]!.there ? (await db.query(`select forecasts::float8 as n, broken_at::float8 as broken, falcon.ai_spent() as spent from falcon.verify_ai_forecasts()`))[0]! : null;
      const m = (await db.query(`select spent_usd::float8 as spent, limit_usd::float8 as cap from falcon.databento_month()`))[0]!;
      const kept = (x: typeof p) => (!x ? "no tables yet" : `${x.weeks} weeks, ${x.broken === null ? "as locked" : `CHANGED in lock ${x.broken}`}`);
      return log(`locks: ${v.checked}, ${v.broken === null ? "chain intact" : `BROKEN at ${v.broken}`}; projections: ${kept(p)}; price forecasts: ${kept(f)}; AI forecasts: ${!a ? "no tables yet" : `${a.n}, ${a.broken === null ? "as locked" : `CHANGED in lock ${a.broken}`}, $${a.spent.toFixed(2)} this month`}; Databento this month: $${m.spent.toFixed(2)} of $${m.cap.toFixed(2)}`);
    }
    const storage = () => [need("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY")] as const;
    if (command === "pack-seed") {
      const { built, days, through } = JSON.parse(fs.readFileSync(path.join(folder, "pack.json"), "utf8")) as { built: string; days: string[]; through: Built["through"] };
      const store = packStore(...storage());
      const kept = await keepCache(store, path.join(folder, "cache"));
      log(`${kept.files} files of the cache sent, ${Math.round(kept.bytes / 1e6)} MB`);
      return log(`pack of ${days.at(-1)} sent, ${Math.round((await publishPack(db, store, folder, { built, last: days.at(-1)!, through, problems: [] })).bytes / 1e6)} MB`);
    }
    if (command === "reader-login" || command === "jobs-login") {
      const file = values["env-file"];
      if (!file) throw new Error("--env-file is needed: the new address is written there");
      const role = command === "jobs-login" ? "falcon_jobs" : "falcon_reader";
      await newLogin(db, role, need("DATABASE_URL"), file);
      return log(`${role} can sign in; ${LOGINS[role].name} is in ${file}`);
    }
    if (command === "copy-releases") {
      const n = await copyReleases(db, { diskGb: values["disk-gb"], apply: values.apply === true, log });
      return values.apply ? log(`Copied: ${n} new rows`) : undefined;
    }
    if (command === "copy-prices") {
      const ciks = values.ciks ? (JSON.parse(fs.readFileSync(values.ciks, "utf8")) as CikMap) : await companyList(log);
      const list = companyRows(ciks, facts());
      if (values.apply) return log(`Copied: ${await copyPrices(db, list, { diskGb: values["disk-gb"], from: values.from, log })} new rows`);
      const r = await dryRun(db, list, log, { from: values.from, diskGb: values["disk-gb"] });
      log("Dry run: nothing was saved");
      if (values.gaps) fs.writeFileSync(values.gaps, `ticker,kind,from,to\n${r.gaps.map((g) => `${g.ticker},${g.kind},${g.from},${g.to}`).join("\n")}\n`);
      if (values.quote) await priceGaps(new DatabentoClient({ apiKey: need("DATABENTO_API_KEY") }), r, log);
      return;
    }
    const deps: Deps = { db, send, databentoKey: need("DATABENTO_API_KEY"), finnhubKey: env("FINNHUB_API_KEY"), store: supabaseStore(...storage()), pack: { store: packStore(...storage()), build: (p) => buildPack({ ...p, databaseUrl: need("FALCON_JOBS_DATABASE_URL") }), numbers: addNumbers }, log };
    if (command === "events") await runEvents(deps);
    else if (command === "daily") await runDaily(deps);
    else if (command === "fill-history") await fillHistory(deps, values.from, Number(values["max-usd"] ?? 0), values["disk-gb"]);
    else if (command === "fill-days") await fillDays(deps, Number(values["max-usd"] ?? 0));
    else await backfill(deps, Number(values["max-usd"] ?? 0), values.symbols?.split(",").map((s) => s.trim()).filter(Boolean));
  } finally {
    await db.close();
  }
}

/**
 * Railway starts no new run while the last one is active, and never ends one itself. One that hangs is cut here: what
 * it saved stays, and the next run closes its row and goes on.
 */
const MAX_MINUTES: Record<string, number> = { events: 14, daily: 170, check: 5 };
const longest = MAX_MINUTES[process.argv.slice(2).find((a) => a in MAX_MINUTES) ?? ""];
if (longest)
  setTimeout(() => {
    console.error(`stopped: still running after ${longest} minutes`);
    process.exit(1);
  }, longest * 60_000).unref();

main().then(
  () => process.exit(0),
  (err: unknown) => {
    // Addresses can carry a password: only the message is shown, with any address cut out.
    console.error((err instanceof Error ? err.message : String(err)).replace(/\b[a-z]+:\/\/\S+/gi, "<address>"));
    process.exit(1);
  },
);
