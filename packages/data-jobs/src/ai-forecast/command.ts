/** The two commands (main.ts). Whether the AI is asked is decided by --max-usd alone, and openAi still refuses where it may not be. */

import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db.ts";
import { readMarket } from "../market.ts";
import { openAi } from "./call.ts";
import { readyOf, tooOld } from "./forecast.ts";
import { ciksOf, inputFor, inTodaysShares, network, prepare } from "./prepare.ts";
import { promptOf } from "./request.ts";
import { settingsOf } from "./settings.ts";
import { dbStore, fileStore } from "./store.ts";
import { estimate, freeze, report, runTrial, RUNS, TRIAL, type Frozen } from "./trial.ts";
import { atMost, update } from "./update.ts";

type Options = { data: string; pack: string | null; symbols: string[] | null; maxUsd: number; database: (() => Promise<Db>) | null; log: (line: string) => void };
const usd = (n: number) => `$${n.toFixed(2)}`;

/** The folder itself, or the newest pack in it. */
function newestPack(folder: string): string {
  if (fs.existsSync(path.join(folder, "pack.json"))) return folder;
  const packs = fs.existsSync(folder) ? fs.readdirSync(folder).filter((n) => fs.existsSync(path.join(folder, n, "pack.json"))).sort() : [];
  if (!packs.length) throw new Error(`there is no pack in ${folder}: run the command pack first`);
  return path.join(folder, packs.at(-1)!);
}

export async function runAi(command: "ai-trial" | "ai-forecast", o: Options): Promise<void> {
  const settings = settingsOf(process.env);
  if (!Number.isFinite(o.maxUsd) || o.maxUsd < 0) throw new Error("--max-usd is not an amount of dollars");
  // Before any work: a run that may not ask ends here.
  const ask = o.maxUsd > 0 ? openAi(process.env) : null;
  const dir = path.join(o.data, "ai-forecast");
  const trials = path.join(dir, "trial");
  const now = () => Date.now();
  o.log(`${settings.model}, prompt ${promptOf(settings)}, prices to the AI ${settings.priceInputs ? "ON" : "off"}, at most ${usd(settings.monthUsd)} a month`);

  if (command === "ai-trial" && ask) {
    const newest = fs.existsSync(trials) ? fs.readdirSync(trials).sort().at(-1) : undefined;
    if (!newest) throw new Error("there are no frozen questions: do the dry run first, without --max-usd");
    const store = fileStore(dir, settings.monthUsd);
    try {
      const text = report(await runTrial({ ask, settings, store, maxUsd: o.maxUsd, now, log: o.log }, path.join(trials, newest)));
      fs.writeFileSync(path.join(trials, newest, "report.txt"), text);
      o.log(`\n${text}`);
    } finally {
      store.close();
    }
    return;
  }

  const pack = o.pack ?? newestPack(path.join(o.data, "workflows"));
  const net = network(process.env.FINNHUB_API_KEY?.trim() || null, () => undefined);
  const market = readMarket(pack);
  const old = tooOld(market.days.at(-1)!, now());
  if (old) throw new Error(old);

  if (command === "ai-trial") {
    const ciks = ciksOf(market, o.symbols ?? TRIAL);
    const p = await prepare(net, pack, market, ciks, dir, o.log);
    const stocks: Frozen[] = [];
    for (const cik of ciks) {
      const s = p.starts.get(cik);
      if (!s || "none" in s) throw new Error(`${cik} cannot be in the trial: ${s?.none ?? "it is not listed"}`);
      const { ticker, day, close, size, formula } = s;
      const ready = readyOf(await inputFor(net, p, s, dir), s, settings, true);
      stocks.push({ from: { cik, ticker, day, close, size, formula }, ...ready });
      const of = (type: string) => ready.input.items.filter((i) => i.type === type).length;
      o.log(`${ticker}: ${ready.input.items.length} items (${of("results")} reports, ${of("filing")} filings, ${of("news")} headlines), ${Math.round(Buffer.byteLength(JSON.stringify(ready.request)) / 1000)} KB`);
    }
    const folder = path.join(trials, `${p.day}-${new Date(now()).toISOString().slice(0, 19).replace(/\D/g, "")}`);
    freeze(folder, stocks);
    const e = estimate(stocks, settings);
    o.log(`\nDry run: nothing was asked and nothing was spent. The questions are in ${folder}`);
    o.log(`${stocks.length} stocks, ${RUNS} runs, ${stocks.length * RUNS} calls: about ${usd(e.usual)}, never over ${usd(e.worst)}. One call reserves up to ${usd(e.largest)}; what it does not use is given back.`);
    return;
  }

  const db = o.database ? await o.database() : null;
  const files = db ? null : fileStore(dir, settings.monthUsd, now);
  try {
    if (!o.symbols && !db) throw new Error("name the stocks with --symbols, or read the followed ones with --database");
    const ciks = atMost(o.symbols ? ciksOf(market, o.symbols) : (await db!.query(`select cik from falcon.ai_forecast_ciks()`)).map((r) => Number(r.cik)));
    const p = await prepare(net, pack, market, ciks, dir, o.log);
    const e = await update({ ask, settings, store: db ? dbStore(db, settings.monthUsd) : files!, maxUsd: o.maxUsd, now, log: o.log, start: (cik) => p.starts.get(cik), gather: (s) => inputFor(net, p, s, dir), inTodaysShares: (cik, day, close) => inTodaysShares(market, cik, day, close) }, ciks);
    o.log(`${ciks.length} stocks, ${e.due} with something new: about ${usd(e.usualUsd)}, never over ${usd(e.worstUsd)}. ${ask ? `${e.made} asked for ${usd(e.spentUsd)}` : "Dry run: nothing was asked"}`);
  } finally {
    files?.close();
    await db?.close();
  }
}
