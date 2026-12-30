/**
 * The forecasts of the newest day in a pack: why stocks have none, which are far from the close, and whether every table
 * adds up. Prints totals only; the list for looking at them by hand goes to `--out`, which is never for git.
 *
 *   node --max-old-space-size=2500 --import tsx scripts/forecast/today.ts --pack DIR --figures FILE --out FILE [--day YYYY-MM-DD]
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { cutAt, readMarket } from "../../src/market.ts";
import { addsUpTo, falconForecast, forecastOf, inputsOn, readFilings, readParams, type Column, type By } from "../../src/price-forecast.ts";

const { pack, figures, out, day } = parseArgs({ options: { pack: { type: "string" }, figures: { type: "string" }, out: { type: "string" }, day: { type: "string" } } }).values;
if (!pack || !figures || !out) throw new Error("--pack, --figures and --out are needed");
const all = readMarket(pack);
const m = cutAt(all, day ?? all.days.at(-1)!);
const { closes } = JSON.parse(fs.readFileSync(path.join(pack, "pack.json"), "utf8")) as { closes: number[] };
const params = readParams();
const { site, filings } = await readFilings(figures, m.firms.map((f) => f.cik));
const started = Date.now();
const inputs = inputsOn(m, m.days.length - 1, { site, filings, closes }, params.margin);
const model = falconForecast(params);
const number = (t: string) => ((k) => Number(k[1]) * ({ T: 1e12, B: 1e9, M: 1e6, K: 1e3, "%": 0.01 }[k[2]!] ?? 1))(/^\$?([\d.]+)(.?)$/.exec(t)!);
const wrong = (by: By, { cells, price }: Column, close: number) => {
  const v = cells.map(number);
  const [each, times] = v.slice(-2) as [number, number];
  const exact = by === "lender" ? each : by === "profit" ? (v[0]! * v[1]!) / v[2]! : v[0]! / v[1]!;
  return [each, exact].some((n) => !(Math.abs(n * times - price) < addsUpTo(close)));
};
const count: Record<string, number> = {};
const add = (k: string) => (count[k] = (count[k] ?? 0) + 1);
const ratios: number[] = [];
const list = inputs.map((i) => {
  const a = forecastOf(model, i, params.errors);
  if ("none" in a) {
    add(`none: ${a.none}`);
    return { i, a };
  }
  add(`by ${a.by}`);
  add(`size ${i.size}`);
  const r = a.mid.price / i.close!;
  ratios.push(r);
  if (r > 1.6) add("far above");
  if (r < 0.5) add("far below");
  if (i.multiple!.own === null) add("no own past");
  if (a.oneTime) add("one-time losses left out");
  if (i.shares!.worked) add("shares worked out");
  if (!(a.low.price <= a.mid.price && a.mid.price <= a.high.price)) add("order wrong");
  for (const c of [a.last, a.low, a.mid, a.high]) if (wrong(a.by, c, i.close!)) add("does not add up");
  return { i, a };
});
ratios.sort((a, b) => a - b);
console.log(m.days.at(-1), `${inputs.length} stocks, ${ratios.length} forecasts, ${((Date.now() - started) / 1000).toFixed(1)} s, ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
console.log(count);
console.log("forecast / close:", Object.fromEntries([0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99].map((q) => [q, Number(ratios[Math.round(q * (ratios.length - 1))]!.toFixed(3))])));
fs.writeFileSync(out, JSON.stringify(list));
