/**
 * Fixed words for the emails. Nothing here may have a price, a result, a percent or a number of shares, for nobody
 * (EMAILS.md): the notes of the account (workflows/account.ts) have some, so they are not passed on but said anew.
 */
import type { StopCode } from "@/app/app/workflows/account";
import type { EventType } from "@/app/app/workflows/model";

/** Why a buy or short was skipped, for "Skipped Fenlark Apparel: ...". */
export const SKIPPED: Record<StopCode, string> = {
  price: "it did not trade that morning",
  cheap: "the stock is below Falcon's limits for trading",
  history: "there is too little history of the stock",
  thin: "the stock is below Falcon's limits for trading",
  held: "the stock was already held",
  places: "all places were taken",
  share: "the share you set was too small for it",
  shorts: "the limit for shorts was reached",
  cash: "not enough cash was free",
  "same-event": "another box took the same event",
  "later-signal": "a later event at the company came before the open",
  off: "it was off before the open",
  "first-day": "it came before the first day of the prices",
};

/** How a position ended, by the beginning of its note. The first that fits. */
const CLOSED: [begins: string, words: string][] = [
  ["Its horizon", "the days you gave it are over"],
  ["Reached its", "a limit that you set was reached"],
  ["The view", "a later event changed the view on it"],
  ["Closed after", "a later event closed it"],
  ["You closed it", "you closed it early"],
  ["It was bought for cash", "the company was bought for cash"],
  ["It was bought for shares", "the company was bought by another one"],
  ["It went bankrupt", "the company went bankrupt"],
  ["It was delisted", "the company was delisted"],
  ["Its shares stopped", "its shares stopped trading"],
];
export const closedBecause = (note: string) => CLOSED.find(([begins]) => note.startsWith(begins))?.[1] ?? "its prices could not be compared any more";

const EVENTS: Record<EventType, string> = {
  metric: "A number is no longer reported",
  contract: "Major contract ended",
  impairment: "Impairment",
  late: "Late filing",
  officer: "Officer or director change",
  insider: "Insider trade",
  earnings: "Earnings released",
  debt: "Debt accelerated",
  restate: "Past financials unreliable",
  delist: "Delisting or listing change",
  offering: "New shares or notes offered",
  buyback: "Buyback announced",
  upcoming: "Results expected soon",
  jump: "A price move that you asked about",
  volume: "Unusual volume",
  month: "First trading day of the month",
};
/** For an event that has no title of the Events page (events/plain-words.ts). */
export const eventWords = (type: EventType, side?: "bought" | "sold") => (type === "insider" && side ? `An insider ${side} shares` : EVENTS[type]);

/** "A", "A and B", "A, B and C", and from the seventh on "and 3 more". */
export function names(all: string[], most = 6): string {
  const shown = all.length > most ? [...all.slice(0, most), `${all.length - most} more`] : all;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
}

const LONG = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
/** "Monday, December 28" */
export const dayWords = (day: string) => LONG.format(new Date(day));
