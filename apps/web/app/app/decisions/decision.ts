/**
 * A trade that somebody decides on by hand, with virtual money and a reason: what it is made of, how it is checked, and
 * its fixed words. The database keeps it with its own clock and lets nobody change it afterwards
 * (supabase/migrations/20261230140000_demo_decisions.sql). What came of it is counted with the workflows (workflows/together.ts).
 */
import { isCik } from "../follow/known";
import { openAt } from "../market";
import { LIMITS } from "../workflows/model";

export const REASON = { min: 15, max: 500 };
export const NOTE = { max: 500 };
/** In percent. The other numbers have the limits of a workflow's trade. */
export const PRICE = { min: 1, max: 50, whole: false };

/** What would prove a decision wrong. The first three Falcon can check, and tells. It never closes the position. */
export type Wrong = { kind: "price"; percent: number } | { kind: "sales" } | { kind: "officer" } | { kind: "self" };
export type WrongKind = Wrong["kind"];
export const ANSWERS = { yes: "Yes", partly: "Partly", no: "No" } as const;
export type Answer = keyof typeof ANSWERS;

/** As it is sent. `accession`: the filing it was decided on, when it was one. */
export type Wish = { cik: string; side: "buy" | "short"; size: number; days: number; reason: string; wrong: Wrong | null; accession: string | null };
export type Decision = Wish & {
  id: string;
  /** Moments of the database's clock. */
  decidedAt: string;
  /** Taken back before the next open: it never was a trade. */
  takenBackAt: string | null;
  /** Decided to end it before its time. */
  closedAt: string | null;
  answer: Answer | null;
  answeredAt: string | null;
  /** Oldest first. */
  notes: { text: string; at: string }[];
};

/** Many spaces in a row count as one, as in the database, and so do signs that nobody can see. */
export const tidy = (text: string) => text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
/** Letters as the database counts them: a rare sign is one there and two in JavaScript. */
export const lengthOf = (text: string) => [...tidy(text)].length;

const isIn = (n: unknown, { min, max, whole }: { min: number; max: number; whole: boolean }): n is number => typeof n === "number" && n >= min && n <= max && (whole ? Number.isInteger(n) : Math.abs(n * 10 - Math.round(n * 10)) < 1e-9);
export const PROBLEMS = {
  size: `The share has to be from ${LIMITS.size.min}% to ${LIMITS.size.max}% of your portfolio, with one decimal at most.`,
  days: `Choose from ${LIMITS.days.min} to ${LIMITS.days.max} whole trading days.`,
  reason: `Write why, in at least ${REASON.min} characters.`,
  long: `The reason can have ${REASON.max} characters at most.`,
  percent: `The price move has to be from ${PRICE.min}% to ${PRICE.max}%, with one decimal at most.`,
} as const;

/** What of a form is not right yet, or null. */
export function problemOf({ size, days, reason, wrong }: Pick<Wish, "size" | "days" | "reason" | "wrong">): string | null {
  if (!isIn(size, LIMITS.size)) return PROBLEMS.size;
  if (!isIn(days, LIMITS.days)) return PROBLEMS.days;
  if (lengthOf(reason) < REASON.min) return PROBLEMS.reason;
  if (lengthOf(reason) > REASON.max) return PROBLEMS.long;
  return wrong?.kind === "price" && !isIn(wrong.percent, PRICE) ? PROBLEMS.percent : null;
}

const isAccession = (text: unknown): text is string => typeof text === "string" && /^\d{10}-\d\d-\d{6}$/.test(text);
function readWrong(value: unknown): Wrong | null | undefined {
  if (value === null) return null;
  const { kind, percent } = value as { kind?: unknown; percent?: number };
  if (kind === "price") return { kind, percent: percent! };
  return kind === "sales" || kind === "officer" || kind === "self" ? { kind } : undefined;
}
/** What a browser sent, or null when it is none. */
export function readWish(sent: Record<string, unknown>): Wish | null {
  const { cik, side, size, days, reason, accession = null } = sent;
  const wrong = readWrong(sent.wrong ?? null);
  if (!isCik(cik) || (side !== "buy" && side !== "short") || typeof reason !== "string" || wrong === undefined || (accession !== null && !isAccession(accession))) return null;
  // The numbers are looked at below.
  const wish: Wish = { cik, side, size: size as number, days: days as number, reason: tidy(reason), wrong, accession };
  return problemOf(wish) ? null : wish;
}

/** The choices of the form. What speaks against a short is the opposite of what speaks against buying. */
export const WRONG = (short: boolean): Record<WrongKind, string> => ({
  price: short ? "The price rises by so many percent" : "The price falls by so many percent",
  sales: short ? "Sales rise in the next results" : "Sales fall in the next results",
  officer: short ? "An officer buys" : "An officer sells",
  self: "I decide by myself",
});
export const wrongIn = (wrong: Wrong, short: boolean): string => (wrong.kind === "price" ? `The price ${short ? "rises" : "falls"} by ${wrong.percent}%` : WRONG(short)[wrong.kind]);

const DAY = 86_400_000;
/** The days whose 9:30 in New York lies after one moment and not after the other, without weekends. The database counts like this as well, and holidays with it. */
function weekdayOpens(since: number, until: number): string[] {
  const days: string[] = [];
  for (let at = since - DAY; at <= until + DAY; at += DAY) {
    const day = new Date(at).toISOString().slice(0, 10);
    if (new Date(at).getUTCDay() % 6 !== 0 && openAt(day) > since && openAt(day) <= until) days.push(day);
  }
  return days;
}

/** Until the next open. The row then stays, as one that was taken back. */
export const mayTakeBack = ({ decidedAt, takenBackAt, closedAt }: Decision, now: number) => takenBackAt === null && closedAt === null && weekdayOpens(Date.parse(decidedAt), now).length === 0;
/** From that open on. */
export const mayClose = (d: Decision, now: number) => d.takenBackAt === null && d.closedAt === null && d.answer === null && !mayTakeBack(d, now);
/** When its time is over. The page also waits until the position has been closed. */
export const isOver = ({ decidedAt, closedAt, days }: Decision, now: number) => weekdayOpens(Date.parse(decidedAt), now).length > days || (closedAt !== null && weekdayOpens(Date.parse(closedAt), now).length > 0);
/** The weekday at whose open taking it back ends. */
export const lastChance = (decidedAt: string): string => weekdayOpens(Date.parse(decidedAt), Date.parse(decidedAt) + 5 * DAY)[0];
