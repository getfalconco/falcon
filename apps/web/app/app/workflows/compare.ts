/**
 * Whether the signals that were stopped did better or worse than the trades that were made. Both are followed in the same
 * way, for what a workflow really did with a trade depends on more than the trade: bought or shorted at the open they were
 * for, held for the days their box says and no longer or shorter, with the costs of the account (account.ts), against the
 * middle one of the similar companies (evidence.ts). So a loss limit and a "close" change nothing here.
 *
 * It is worked out from prices: only for those who may see that (lib/auth/price-views.ts); whoever calls it asks that.
 */
import { Account, type Ask } from "./account";
import { aheadOf, comparedOf, moves, type Compared } from "./evidence";
import { ENOUGH } from "./limits";
import { comparable, hasLeft, type Pack } from "./pack";
import type { Case } from "./stops";

/** How many of the stopped ones and of the trades could be followed to their end. `ahead`: of the trades, as a fraction; null when there is no clear difference, missing when there are too few on one of the two sides. */
export type Against = { cases: number; trades: number; ahead?: number | null };

/** What it would have been worth, by the account's own rules. Undefined: it could not be bought then, or it has not ended. */
function followed({ company, box, day }: Case, pack: Pack, end: number) {
  if (day < 1 || day >= end) return undefined;
  const account = new Account(pack, null, true);
  const ask: Ask = { company, at: 0, box: { kind: "action", do: box.do, size: box.size, days: box.days, lossLimit: null }, event: null };
  account.trade(day, [ask]);
  const { position } = ask;
  for (let d = day; position && position.closed === null && d < end; d++) {
    // Between the first and the last open nothing is traded, only its company can leave or its prices end.
    if (d > day && (d >= day + box.days || hasLeft(pack, company, d) || !comparable(pack, company, d - 1, d))) account.trade(d, []);
    account.settle(d);
  }
  return position;
}

/** `groups`: stopped ones, each with the trades they are compared with. `end`: how many days are counted. */
export function* against(groups: { stopped: Case[]; trades: Case[] }[], pack: Pack, end: number): Generator<void, Against[]> {
  const movesOf = moves(pack, end - 1);
  const known = new Map<Case[], Compared[]>();
  function* of(cases: Case[]): Generator<void, Compared[]> {
    const had = known.get(cases);
    if (had) return had;
    const all: Compared[] = [];
    for (const [i, one] of cases.entries()) {
      if (i % 20 === 19) yield;
      const position = followed(one, pack, end);
      const compared = position && comparedOf(position, movesOf, pack.days);
      if (compared) all.push(compared);
    }
    known.set(cases, all);
    return all;
  }
  const results: Against[] = [];
  for (const { stopped, trades } of groups) {
    const [some, others] = [yield* of(stopped), yield* of(trades)];
    results.push({ cases: some.length, trades: others.length, ...(some.length >= ENOUGH && others.length >= ENOUGH && { ahead: aheadOf(some, others) }) });
    yield;
  }
  return results;
}
