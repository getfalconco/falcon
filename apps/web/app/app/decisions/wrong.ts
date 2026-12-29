/**
 * Whether what somebody said would prove them wrong has happened, by the data and fixed rules. Only what became known
 * after the decision and while the position was open counts. Falcon tells it and closes nothing.
 *
 * - The price: a close that is so many percent from the open it was opened at, against the position, before costs. The
 *   same measure as a workflow's loss limit (account.ts).
 * - The next results: the first quarter that was reported after the decision, its sales against those of the same quarter
 *   a year before, as both were known then.
 * - An officer: a trade that was filed after the decision and that the filing does not mark as planned.
 */
import { known, type Financials } from "@/lib/falcon/financials";
import { OFFICERS } from "../overview";
import { longDate } from "../portfolio";
import type { Proof } from "../telling";
import { gainAt, type Position } from "../workflows/account";
import { money } from "../workflows/known";
import { closeOf, known as isKnown, type Pack } from "../workflows/pack";
import { WHO, urlOf } from "../workflows/reasons";
import type { Decision } from "./decision";

/** `proof`: it has happened. `note`: what else there is to say of it. */
export type Checked = { proof?: Proof; note?: string };

const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const on = (at: number) => longDate(NEW_YORK.format(at));

function price(percent: number, p: Position, pack: Pack, end: number): Checked {
  for (let day = p.opened; day < (p.closed ?? end); day++) {
    const close = closeOf(pack, p.company, day);
    if (isKnown(close) && gainAt(p, close) <= -percent) return { proof: { text: `On ${longDate(pack.days[day])} the price closed ${percent}% or more ${p.side === 1 ? "below" : "above"} where it was opened.` } };
  }
  return {};
}

function sales(since: number, until: number, short: boolean, financials: Financials | null): Checked {
  if (!financials) return { note: "Falcon does not have its sales right now, so it cannot check this." };
  const { rows, kind, foreign } = financials;
  if (kind !== "company" || foreign) return { note: "Its reports do not tell sales for each quarter, so Falcon cannot check this." };
  const before = known(rows, "revenue", 3, since).at(-1);
  if (!before) return { note: "Falcon knows no sales of it from before your decision, so it cannot check this." };
  const next = known(rows, "revenue", 3, until).find((r) => r.end > before.end);
  if (!next) return { note: "Its next results are not out yet." };
  // As it was first told, and what it is compared with as it was known then.
  const [first] = rows.filter((r) => r.figure === "revenue" && r.months === 3 && r.end === next.end).sort((a, b) => a.at - b.at);
  const month = `${Number(next.end.slice(0, 4)) - 1}${next.end.slice(4, 7)}`;
  const year = known(rows, "revenue", 3, first.at + 1).find((r) => r.end.startsWith(month) && r.currency === first.currency);
  if (!year) return { note: "Its next results are out, but Falcon does not have the same quarter of the year before." };
  const moved = first.value === year.value ? "were the same as" : first.value < year.value ? "were lower than" : "were higher than";
  const text = `Its results of ${on(first.at)} were out: sales ${moved} in the same quarter a year before.`;
  return (short ? first.value > year.value : first.value < year.value) ? { proof: { text, ...urlOf(first.url) } } : { note: text };
}

function officer(since: number, until: number, p: Position, pack: Pack): Checked {
  const side = p.side === 1 ? "sold" : "bought";
  let found = -1;
  pack.recorded.forEach(({ type, company, at, about }, n) => {
    if (type === "insider" && company === p.company && about?.side === side && about.planned === false && OFFICERS.includes(about.role) && at > since && at < until && (found < 0 || at < pack.recorded[found].at)) found = n;
  });
  if (found < 0) return {};
  const { at, about } = pack.recorded[found];
  return { proof: { text: `${WHO[about!.role!]} ${side} shares${about!.value === undefined ? "" : ` for ${money(about!.value)}`}, filed on ${on(at)}, and the filing does not call it planned.`, ...urlOf(pack.filing(found).url) } };
}

/** `end`: how many days of prices have been counted. */
export function checkWrong({ wrong, side, decidedAt }: Pick<Decision, "wrong" | "side" | "decidedAt">, p: Position, pack: Pack, end: number, financials: Financials | null, now: number): Checked {
  const [since, until] = [Date.parse(decidedAt), p.closed === null ? now : pack.opens[p.closed]];
  switch (wrong?.kind) {
    case "price":
      return price(wrong.percent, p, pack, end);
    case "sales":
      return sales(since, until, side === "short", financials);
    case "officer":
      return officer(since, until, p, pack);
    default:
      return {};
  }
}
