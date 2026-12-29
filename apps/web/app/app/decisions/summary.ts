/** What is known of a decision on its page, and of all of them together. For the browser too, so nothing of the server is in here. */
import type { Proof } from "../telling";
import type { Answer, Decision } from "./decision";

export type State = "waiting" | "open" | "closed" | "refused" | "back" | "unpriced";
export type Shown = Pick<Decision, "id" | "size" | "days" | "reason" | "decidedAt" | "notes" | "answer" | "answeredAt" | "takenBackAt" | "closedAt"> & {
  ticker: string;
  name: string;
  short: boolean;
  /** What would prove it wrong. */
  wrong: string | null;
  proof: Proof | null;
  proofNote: string | null;
  event: { title: string; /** It was filed on. */ day: string; url: string | null } | null;
  state: State;
  /** Days. `opens`: the next open, for one that waits. */
  opens?: string | null;
  opened?: string;
  /** Null: the calendar does not reach that far. */
  ends?: string | null;
  closed?: string;
  day?: number;
  value?: number;
  /** Null: nobody knows what remained. */
  profit?: number | null;
  share?: number | null;
  /** The result less that of similar companies over the same days. */
  against?: number | null;
  /** Why it ended or was not opened. */
  note?: string;
  can: ("back" | "close" | "answer")[];
  /** The day at whose open taking it back ends. */
  until?: string;
};

/** So many finished ones before anything is said about all of them together. */
export const ENOUGH = 20;
export type Summary = { finished: number; /** Only from ENOUGH on. Averages of one trade, as fractions. `against`: null when none could be compared. */ groups: { answer: Answer; count: number; share: number; against: number | null }[] | null };

const average = (list: number[]) => (list.length > 0 ? Math.round((1000 * list.reduce((a, b) => a + b, 0)) / list.length) / 1000 : null);

/** Finished: closed with a result that is known, and answered. */
export function summaryOf(shown: Shown[]): Summary {
  const finished = shown.filter((s) => s.state === "closed" && s.share !== null && s.answer !== null);
  if (finished.length < ENOUGH) return { finished: finished.length, groups: null };
  const groups = (["yes", "partly", "no"] as const).flatMap((answer) => {
    const of = finished.filter((s) => s.answer === answer);
    return of.length === 0 ? [] : [{ answer, count: of.length, share: average(of.map((s) => s.share!))!, against: average(of.flatMap((s) => (typeof s.against === "number" ? [s.against] : []))) }];
  });
  return { finished: finished.length, groups };
}
