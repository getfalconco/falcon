/** Why a trade by hand is refused at the click, in one or two sentences, or null. At the open the same rules decide once more (workflows/account.ts), for until then another trade may come first. */
import { cannotTrade } from "../workflows/account";
import { hasLeft, type Pack } from "../workflows/pack";
import type { Time } from "../workflows/saved";
import type { Together } from "../workflows/together";

export const NO_PRICES = "Falcon has no prices of this company, so a trade in it cannot be counted.";

export function refusalNow(pack: Pack, company: number, times: Time[], count: Together | null): string | null {
  if (company < 0) return NO_PRICES;
  if (hasLeft(pack, company, pack.days.length)) return "Its shares no longer trade.";
  const never = cannotTrade(pack, company, pack.days.length - 1);
  if (never) return `Falcon does not trade this stock now. The reason on the last day with prices: ${never.note.charAt(0).toLowerCase()}${never.note.slice(1)}.`;
  const held = count?.placed.find((p) => p.position.closed === null && p.position.company === company);
  if (held) {
    const { hand, name } = times[held.time];
    return `${hand ? "Your own trade" : name} already holds this stock, and there can be one view on a stock at a time. You can decide on it again when that trade has ended.`;
  }
  const isDone = (time: number) => count!.placed.some((p) => p.time === time) || count!.refused.some((s) => s.time === time);
  if (times.some((t, time) => t.hand?.company === company && !isDone(time))) return "You have already decided on this stock. That trade waits for its open.";
  return null;
}
