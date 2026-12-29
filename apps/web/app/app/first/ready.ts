/**
 * The first questions and the one ready workflow that fits the answers. A fixed table: what somebody wants to watch, times
 * how long they hold a stock. Each workflow is the plainest one of its kind, an event and a trade, and all of them have the
 * same form: they were written down before they were first counted and are not changed because of what comes out. They show
 * how Falcon works, not what to trade. What each did in the past: research/first-workflows/README.md.
 *
 * Nothing of it is saved until the user turns it on. It is not on the Workflows page (examples.ts has what stands there).
 */
import type { EventBox, Flow } from "../workflows/model";

export const HOLDS = {
  weeks: { name: "Weeks", about: "About 4 weeks", days: 20, said: "20 trading days, about 4 weeks" },
  months: { name: "Months", about: "About 3 months", days: 60, said: "60 trading days, about 3 months" },
} as const;
export type Hold = keyof typeof HOLDS;

type Ready = { /** The answer. */ name: string; about: string; /** The workflow's name, before how long it holds. */ workflow: string; events: EventBox[]; does: "buy" | "short"; /** In one sentence. `days`: how long it holds. */ said: (days: string) => string };

/** A short can lose more than was put in, so it has a limit, in percent. */
const LOSS_LIMIT = 15;

export const INTERESTS = {
  results: {
    name: "Results",
    about: "Companies say how much they sold and earned",
    workflow: "Buy after results",
    events: [{ kind: "event", event: "earnings" }],
    does: "buy",
    said: (days) => `When a company publishes its results, it buys the stock and sells it after ${days}.`,
  },
  insiders: {
    name: "Insiders",
    about: "Officers buy shares of their own company",
    workflow: "Buy when an officer buys",
    events: [{ kind: "event", event: "insider", side: "bought", least: 100, role: "officer", planned: false }],
    does: "buy",
    said: (days) => `When an officer reports buying shares of their own company for at least $100,000, and the purchase was not planned long before, it buys the stock too and sells it after ${days}.`,
  },
  buybacks: {
    name: "Buybacks",
    about: "Companies buy back their own shares",
    workflow: "Buy after a buyback",
    events: [{ kind: "event", event: "buyback" }],
    does: "buy",
    said: (days) => `When a company announces that it will buy back its own shares, it buys the stock and sells it after ${days}.`,
  },
  bad: {
    name: "Bad news",
    about: "Late reports, wrong figures, debt due early",
    workflow: "Short after bad news",
    events: [
      { kind: "event", event: "late" },
      { kind: "event", event: "restate" },
      { kind: "event", event: "impairment" },
      { kind: "event", event: "debt" },
    ],
    does: "short",
    said: (days) =>
      `When a company reports bad news (a late report, past figures that were wrong, something that lost its value or a debt due early), it bets that the price falls. It ends the bet after ${days}, or sooner after a loss of ${LOSS_LIMIT}%.`,
  },
} satisfies Record<string, Ready>;
export type Interest = keyof typeof INTERESTS;

export const isInterest = (value: unknown): value is Interest => typeof value === "string" && Object.hasOwn(INTERESTS, value);
export const isHold = (value: unknown): value is Hold => typeof value === "string" && Object.hasOwn(HOLDS, value);

/** What somebody answered. Null: skipped. */
export type Answers = { interest: Interest | null; hold: Hold | null };

/** A skipped second answer means weeks: one sees sooner how a trade ended. */
export const holdOf = ({ hold }: Answers): Hold => hold ?? "weeks";

/** The workflow for these two answers, by the rules of the Workflows page: 5% of the portfolio for each trade, 20 stocks at most. */
export function readyFor(interest: Interest, hold: Hold): { name: string; said: string; flow: Flow } {
  const { workflow, events, does, said }: Ready = INTERESTS[interest];
  const { name, days, said: long } = HOLDS[hold];
  const boxes = events.map((box, i) => ({ id: `event-${i + 1}`, ...box }));
  return {
    name: `${workflow}, hold for ${name.toLowerCase()}`,
    said: said(long),
    flow: { boxes: [...boxes, { id: "action-1", kind: "action", do: does, size: 5, days, lossLimit: does === "short" ? LOSS_LIMIT : null }], lines: boxes.map(({ id }) => ({ from: id, to: "action-1" })) },
  };
}

/** The newest event that came to an action of a workflow. */
export type Last = { ticker: string; name: string; day: string };
/** What a workflow did on past days. Shares are fractions, to a tenth of a percent. */
export type Past = { trades: number; /** Those that ended below what was paid. */ lost: number; average: number; worst: number; /** Against similar companies, null when chance or the costs could have made it. */ clear: "ahead" | "behind" | null; /** Trades whose result is not known, for their company left the market. */ left: number };
/** What is told of a workflow before it is turned on. `past` is worked out from prices and only there for those who may see that. */
export type Look = { times: number; from: string; through: string; last: Last | null; past?: Past | null };
