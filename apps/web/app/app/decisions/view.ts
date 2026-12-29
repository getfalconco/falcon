/**
 * What the page of the decisions sends to the browser: each with its reason, what came of it and the answer. What a
 * position is worth is as exact as on the Portfolio page and no more (overview.ts): no price, no number of shares.
 */
import type { Financials } from "@/lib/falcon/financials";
import { companyName } from "../names";
import { endOf, resultOf, tenth, worthOf } from "../overview";
import { endsAt, type Position } from "../workflows/account";
import { moves, similarTo } from "../workflows/evidence";
import { firstNewDay } from "../workflows/follow";
import type { Pack } from "../workflows/pack";
import type { Time } from "../workflows/saved";
import type { Together } from "../workflows/together";
import { isOver, lastChance, mayClose, mayTakeBack, wrongIn, type Decision } from "./decision";
import type { Filed } from "./store";
import type { Shown } from "./summary";
import { checkWrong, type Checked } from "./wrong";

/** What became of a decision in the count of all trades together. */
export type Fate = { position: Position } | { refused: string } | { waiting: true } | { back: true } | { unpriced: true };
export function fateOf(d: Decision, times: Time[], count: Together | null): Fate {
  if (d.takenBackAt !== null) return { back: true };
  const time = times.findIndex((t) => t.hand && t.workflow === d.id);
  if (time < 0 || !count) return { unpriced: true };
  const placed = count.placed.find((p) => p.time === time);
  if (placed) return { position: placed.position };
  const refused = count.refused.find((s) => s.time === time);
  if (!refused) return { waiting: true };
  const holder = refused.holder === undefined ? null : times[refused.holder];
  return { refused: holder ? `${refused.note}: ${holder.hand ? "you" : holder.name} opened it` : refused.note };
}

/** Whether it still asks if its reason held. */
export const asks = (d: Decision, fate: Fate, now: number) => "position" in fate && fate.position.closed !== null && d.answer === null && isOver(d, now);

/** What the checks say of every decision that was opened, by its id. */
export function checksOf(decisions: Decision[], fates: Map<string, Fate>, pack: Pack, end: number, financials: Map<string, Financials | null>, now: number): Map<string, Checked> {
  return new Map(
    decisions.flatMap((d) => {
      const fate = fates.get(d.id)!;
      return "position" in fate ? [[d.id, checkWrong(d, fate.position, pack, end, financials.get(d.cik) ?? null, now)]] : [];
    }),
  );
}

type Given = { decisions: Decision[]; times: Time[]; /** Null when nothing trades. */ count: Together | null; pack: Pack; names: Map<string, { name: string; ticker: string }>; filings: Map<string, Filed>; financials: Map<string, Financials | null>; now: number };

/** The newest first. */
export function shownOf({ decisions, times, count, pack, names, filings, financials, now }: Given): Shown[] {
  const { days } = pack;
  const sessions = pack.sessions ?? days;
  const fates = new Map(decisions.map((d) => [d.id, fateOf(d, times, count)]));
  const end = count?.end ?? 0;
  const checks = checksOf(decisions, fates, pack, end, financials, now);
  const similar = similarTo(moves(pack, end - 1));

  const cameOf = (d: Decision, fate: Fate): Pick<Shown, "state"> & Partial<Shown> => {
    if ("back" in fate) return { state: "back" };
    if ("unpriced" in fate) return { state: "unpriced" };
    if ("refused" in fate) return { state: "refused", note: fate.refused };
    if ("waiting" in fate) return { state: "waiting", opens: firstNewDay(d.decidedAt) };
    const { position: p } = fate;
    const base = { opened: days[p.opened], day: Math.min(end - p.opened, p.box.days) };
    const { value, profit, share } = worthOf(p);
    if (p.closed === null) return { ...base, state: "open", ends: sessions[endsAt(p, end)] ?? null, value, profit, share };
    const move = p.lost ? null : similar(p);
    return { ...base, state: "closed", closed: days[p.closed], ...resultOf(p), against: move === null ? null : tenth(p.profit / p.invested - move), note: endOf(p) };
  };

  return decisions
    .map((d): Shown => {
      const { id, size, days, reason, decidedAt, notes, answer, answeredAt, takenBackAt, closedAt, cik } = d;
      const fate = fates.get(id)!;
      const { name, ticker } = names.get(cik) ?? { name: "", ticker: "" };
      const filed = d.accession === null ? undefined : filings.get(d.accession);
      const came = cameOf(d, fate);
      const back = mayTakeBack(d, now);
      return {
        ...{ id, size, days, reason, decidedAt, notes, answer, answeredAt, takenBackAt, closedAt, ticker, name: companyName(name, ticker) || `Company ${cik}`, short: d.side === "short" },
        ...{ wrong: d.wrong && wrongIn(d.wrong, d.side === "short"), proof: checks.get(id)?.proof ?? null, proofNote: checks.get(id)?.note ?? null },
        event: filed?.cik === cik ? { title: filed.title, day: filed.day, url: filed.url } : null,
        ...came,
        can: [...(back ? (["back"] as const) : []), ...(mayClose(d, now) && (came.state === "open" || came.state === "waiting") ? (["close"] as const) : []), ...(asks(d, fate, now) ? (["answer"] as const) : [])],
        ...(back && { until: lastChance(decidedAt) }),
      };
    })
    .reverse();
}
