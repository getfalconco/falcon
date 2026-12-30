/**
 * The trial: some stocks, each asked several times with the same bytes, to see how much the answer changes by itself.
 *
 * A dry run reads everything, freezes the questions in a folder and says what the calls will cost. With a budget the same
 * frozen questions are asked. Every answer is on the disk before the next question goes out, and a second start goes on
 * where the first one ended. The first answer of each stock is its forecast: that was decided before there was any.
 */

import fs from "node:fs";
import path from "node:path";
import { BudgetError, SpendGuard } from "@falcon/collectors";
import { usualOf, worstOf, type Ask } from "./call.ts";
import { makeForecast, tooOld, type Ready } from "./forecast.ts";
import { hashOfRequest, requestOf } from "./request.ts";
import type { Settings } from "./settings.ts";
import type { Start } from "./start.ts";
import { add, lines, type Row, type Store } from "./store.ts";

export const RUNS = 3;
/** The proposed stocks, of ten kinds. --symbols takes others. */
export const TRIAL = ["AAPL", "JPM", "NKE", "MRNA", "DORM", "DKNG", "AAL", "INSP", "EOLS", "HBCP"];
export type Frozen = { from: Pick<Start, "cik" | "ticker" | "day" | "close" | "size" | "formula"> } & Ready;
export type Answer = { run: number } & Row;
const usd = (n: number) => `$${n.toFixed(2)}`;

export const freeze = (dir: string, stocks: readonly Frozen[]): void => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "questions.json");
  // Questions that were asked already stay: other ones would make the runs unlike each other.
  if (fs.existsSync(path.join(dir, "answers.ndjson"))) throw new Error(`${dir} has answers already, so its questions stay as they are`);
  fs.writeFileSync(file, JSON.stringify(stocks));
};
export function frozenIn(dir: string): Frozen[] {
  const file = path.join(dir, "questions.json");
  if (!fs.existsSync(file)) throw new Error("there are no frozen questions: do the dry run first");
  const all = JSON.parse(fs.readFileSync(file, "utf8")) as Frozen[];
  for (const s of all) if (hashOfRequest(s.request) !== s.sha256) throw new Error(`the frozen question of ${s.from.ticker} was changed`);
  return all;
}

/** What a run will cost, by the size of the questions. The first call of a stock puts its input into the cache and the others read it there. */
export function estimate(stocks: readonly Frozen[], { price }: Pick<Settings, "price">, runs = RUNS): { usual: number; worst: number; largest: number; bytes: number } {
  const worst = stocks.map((s) => worstOf(s.request, price));
  return {
    usual: stocks.reduce((sum, s) => sum + usualOf(s.request, price, "writes") + (runs - 1) * usualOf(s.request, price, "cached"), 0),
    worst: runs * worst.reduce((a, b) => a + b, 0), largest: Math.max(0, ...worst),
    bytes: stocks.reduce((sum, s) => sum + Buffer.byteLength(JSON.stringify(s.request)), 0),
  };
}

type Deps = { ask: Ask; settings: Settings; store: Store; maxUsd: number; now: () => number; log: (line: string) => void; pauseMs?: number };

/** Asks what is not answered yet. Ends early, with what it has, when the budget does not reach for the next question. */
export async function runTrial(d: Deps, dir: string, runs = RUNS): Promise<Answer[]> {
  const stocks = frozenIn(dir);
  for (const s of stocks) {
    const old = tooOld(s.from.day, d.now());
    if (old) throw new Error(old);
    if (s.request.model !== d.settings.model) throw new Error(`the questions were frozen for ${s.request.model}, and the setting is ${d.settings.model}: do the dry run again`);
    // The sources of an answer are looked up in the input, so the question has to be made of exactly this one.
    if (hashOfRequest(requestOf(s.input, d.settings, true)) !== s.sha256) throw new Error(`the frozen question of ${s.from.ticker} was changed, or the words of the question were: do the dry run again`);
  }
  const file = path.join(dir, "answers.ndjson");
  const guard = new SpendGuard(d.maxUsd);
  const done = new Set(lines<Answer>(file).filter((a) => a.status !== "failed").map((a) => `${a.cik} ${a.run}`));
  for (const s of stocks) {
    for (let run = 1; run <= runs; run++) {
      if (done.has(`${s.from.cik} ${run}`)) continue;
      let row: Row;
      try {
        const previous = run === 1 ? (await d.store.newest(s.from.cik)).shown : null;
        row = await makeForecast({ ask: d.ask, settings: d.settings, run: guard, month: d.store, now: d.now, pauseMs: d.pauseMs }, s.from, s, { why: ["first"], changed: [], previous });
      } catch (err) {
        if (!(err instanceof BudgetError) && !/the month has/.test((err as Error).message)) throw err;
        d.log(`stopped: ${(err as Error).message}`);
        return lines<Answer>(file);
      }
      add(file, { run, ...row });
      if (run === 1) await d.store.save(row, JSON.stringify(s.request));
      d.log(`${s.from.ticker} ${run}/${runs}: ${row.status}${row.reason && ` (${row.reason})`}, ${usd(row.cost_usd)}; ${usd(guard.spentUsd)} so far`);
    }
  }
  return lines<Answer>(file);
}

const sign = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const wayOf = (n: number) => Math.sign(n);
/** How much of what two answers name is the same: 1 all, 0 nothing. Two that name nothing are the same. */
const alike = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => (a.size + b.size === 0 ? 1 : [...a].filter((x) => b.has(x)).length / new Set([...a, ...b]).size);
const mean = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export type Compared = {
  ticker: string; answers: number; rejected: string[]; failed: number;
  months3: Between | null; months12: Between | null; costUsd: number; tokens: { input: number; output: number };
};
/** `changes`: by run. `flips`: one run said up and another one down. `turns`: the runs do not all say the same of up, down and nothing. */
export type Between = { changes: number[]; spread: number; flips: boolean; turns: boolean; /** How many runs found nothing new. */ nothing: number; lows: number; highs: number; /** 0 to 1, over the pairs of runs. */ sources: number; /** The same first reason, by its first source. */ first: boolean };

/** What the runs of each stock have in common. Pure. */
export function compare(all: readonly Answer[]): Compared[] {
  const by = new Map<number, Answer[]>();
  for (const a of all) by.set(a.cik, [...(by.get(a.cik) ?? []), a]);
  return [...by.values()].map((own) => {
    const good = own.filter((a) => a.status === "forecast").sort((a, b) => a.run - b.run);
    const between = (h: "months3" | "months12"): Between | null => {
      const v = good.map((a) => a[h]!);
      if (!v.length) return null;
      const range = (n: number[]) => Math.round((Math.max(...n) - Math.min(...n)) * 10) / 10;
      const changes = v.map((x) => x.change);
      const cited = v.map((x) => new Set(x.reasons.flatMap((r) => r.sources.map((s) => s.id))));
      const pairs = cited.flatMap((a, i) => cited.slice(i + 1).map((b) => alike(a, b)));
      const ways = new Set(changes.map(wayOf));
      return { changes, spread: range(changes), flips: ways.has(1) && ways.has(-1), turns: ways.size > 1, nothing: v.filter((x) => x.nothingNew).length, lows: range(v.map((x) => x.low)), highs: range(v.map((x) => x.high)), sources: mean(pairs) ?? 1, first: new Set(v.map((x) => x.reasons[0]?.sources[0]?.id ?? "")).size === 1 };
    };
    const sum = (of: (a: Answer) => number) => own.reduce((n, a) => n + of(a), 0);
    return {
      ticker: own[0]!.ticker, answers: good.length, rejected: own.filter((a) => a.status === "rejected").map((a) => a.reason), failed: own.filter((a) => a.status === "failed").length, months3: between("months3"), months12: between("months12"), costUsd: sum((a) => a.cost_usd),
      tokens: { input: sum((a) => (a.tokens ? a.tokens.input + a.tokens.cacheRead + a.tokens.cacheWrite : 0)), output: sum((a) => a.tokens?.output ?? 0) },
    };
  });
}

/** For the screen. It has forecasts of named companies: it stays on this computer. */
export function report(all: readonly Answer[]): string {
  const rows = compare(all);
  const say = (name: string, b: Between | null) => (!b ? `  ${name}: no answer` : `  ${name}: ${b.changes.map(sign).join(", ")}; apart ${b.spread.toFixed(1)}${b.flips ? ", UP AND DOWN" : b.turns ? ", not the same direction" : ""}; low apart ${b.lows}, high apart ${b.highs}; nothing new in ${b.nothing}; same sources ${Math.round(100 * b.sources)}%, same first source: ${b.first ? "yes" : "no"}`);
  const out = rows.flatMap((r) => {
    const first = all.find((a) => a.ticker === r.ticker && a.run === 1 && a.status === "forecast");
    const reasons = (["months3", "months12"] as const).flatMap((h) => first?.[h]?.reasons.map((x) => `    ${h === "months3" ? "3 months" : "12 months"}: ${x.text} [${x.sources.map((s) => `${s.title}, ${s.date}`).join("; ")}]`) ?? []);
    return [`${r.ticker}: ${r.answers} answers, ${r.rejected.length} rejected${r.rejected.length ? ` (${r.rejected.join("; ")})` : ""}, ${r.failed} failed; ${r.tokens.input} tokens in, ${r.tokens.output} out, $${r.costUsd.toFixed(4)}`, say("3 months", r.months3), say("12 months", r.months12), ...reasons];
  });
  const over = (h: "months3" | "months12") => {
    const b = rows.flatMap((r) => (r[h] && r.answers > 1 ? [r[h]] : []));
    return `${h === "months3" ? "3 months" : "12 months"}: apart ${mean(b.map((x) => x.spread))?.toFixed(1) ?? "?"} points on average, ${Math.max(0, ...b.map((x) => x.spread)).toFixed(1)} at most; up and down in ${b.filter((x) => x.flips).length} of ${b.length}; same sources ${Math.round(100 * (mean(b.map((x) => x.sources)) ?? 0))}%`;
  };
  const cost = all.reduce((n, a) => n + a.cost_usd, 0);
  return [...out, "", over("months3"), over("months12"), `${all.length} answers, ${rows.reduce((n, r) => n + r.rejected.length, 0)} rejected, $${cost.toFixed(4)}, $${(cost / Math.max(1, all.length)).toFixed(4)} each`].join("\n");
}
