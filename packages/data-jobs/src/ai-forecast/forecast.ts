/** One forecast from the start to what is kept of it. */

import type { SpendGuard } from "@falcon/collectors";
import { lastClosedSession, sessions, sessionsAfter } from "../calendar.ts";
import { HORIZONS, SETTLE_WAIT } from "../projection-locks.ts";
import { check, dollars, type Said } from "./answer.ts";
import { notWhole, pay, type Ask, type Ledger, type Tokens } from "./call.ts";
import type { Changed, Why } from "./due.ts";
import { inputOf, type Input } from "./inputs.ts";
import { EFFORT, hashOfRequest, promptOf, requestOf, type Request } from "./request.ts";
import type { Settings } from "./settings.ts";
import { withPrices, type Start } from "./start.ts";
import type { Row, Shown } from "./store.ts";

/** A question that is ready: the same bytes however often it is asked. */
export type Ready = { input: Input; request: Request; sha256: string };
export function readyOf(gathered: Input, start: Pick<Start, "prices" | "formulaPrices">, settings: Settings, again = false): Ready {
  const input = inputOf({ ...gathered, items: withPrices(gathered.items, start) }, settings.priceInputs);
  const request = requestOf(input, settings, again);
  return { input, request, sha256: hashOfRequest(request) };
}

/** Sessions that may be over since the close it starts from. */
const OLDEST = 3;
/** Null, or why there is no forecast from that day. The AI may know what came after an old one, so there is no way to ask for it. */
export function tooOld(day: string, now: number): string | null {
  const last = lastClosedSession(now);
  if (day > last) return `the session of ${day} is not over`;
  return sessions(day, last).length > OLDEST + 1 ? `${day} is too long ago: the AI is never asked about the past` : null;
}

const shown = (s: Said, close: number, input: Input): Shown => {
  const items = new Map(input.items.map((i) => [i.id, i]));
  return { ...s, price: dollars(s.change, close), low_price: dollars(s.low, close), high_price: dollars(s.high, close), reasons: s.reasons.map((r) => ({ text: r.text, sources: r.sources.map((id) => ((i) => ({ id, title: i.title, link: i.link, date: i.date }))(items.get(id)!)) })) };
};

type Deps = { ask: Ask; settings: Settings; run: SpendGuard; month: Ledger; now: () => number; pauseMs?: number };
type From = Pick<Start, "cik" | "ticker" | "day" | "close" | "size" | "formula">;

/** Asks once and gives the row to keep, whatever came. Throws before anything is sent when it is too old or not in the budget. */
export async function makeForecast(d: Deps, from: From, ready: Ready, said: { why: Why[]; changed: Changed[]; previous: Row["previous"] }): Promise<Row> {
  const { settings } = d;
  const old = tooOld(from.day, d.now());
  if (old) throw new Error(old);
  if (from.day !== ready.input.day || from.cik !== ready.input.company.cik || ready.request.model !== settings.model || hashOfRequest(ready.request) !== ready.sha256) throw new Error("the question is not of this stock, day and model");
  const got = await pay(d.ask, ready.request, settings.price, d.run, d.month, from.ticker, d.pauseMs);
  const base = {
    cik: from.cik, ticker: from.ticker, day: from.day, close: from.close, model: settings.model, prompt: promptOf(settings), effort: EFFORT, ...said, items: ready.input.items.map((i) => i.id), request_sha256: ready.sha256,
    formula3: "none" in from.formula ? null : from.formula.months3, formula12: "none" in from.formula ? null : from.formula.months12, formula_none: "none" in from.formula ? from.formula.none : "",
    cost_usd: got.costUsd, until: sessionsAfter(from.day, HORIZONS[1]), results_from: Object.fromEntries(HORIZONS.map((h) => [h, sessionsAfter(from.day, h + SETTLE_WAIT)])),
  };
  const no = (status: "rejected" | "failed", reason: string, tokens: Tokens | null, answer: string): Row => ({ ...base, status, reason, months3: null, months12: null, tokens, answer });
  if ("failed" in got) return no("failed", got.failed, null, "");
  const { reply } = got;
  const broken = notWhole(reply, settings.model);
  if (broken) return no("failed", broken, reply.tokens, reply.text);
  const answer = check(reply.text, ready.input, from.size);
  if ("rejected" in answer) return no("rejected", answer.rejected, reply.tokens, reply.text);
  return { ...base, status: "forecast", reason: "", months3: shown(answer.months3, from.close, ready.input), months12: shown(answer.months12, from.close, ready.input), tokens: reply.tokens, answer: reply.text };
}
