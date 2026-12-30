/** What the reader's own workflows have to do with one company: the positions they hold in it, and which of them its events would reach. */
import { isTrade, type Box, type EventType, type Flow, type Rule } from "../workflows/model";
import type { Pack } from "../workflows/pack";
import type { Time } from "../workflows/saved";
import type { Placed, Together } from "../workflows/together";

/** `worth` and `profit` in dollars, only for those who may see prices. */
export type Mine = { /** A trade by hand, no workflow. */ hand?: true; workflow: string; name: string; side: "bought" | "shorted"; opened: string; worth?: number; profit?: number };
/** `events`: what it waits for, of the things that can happen to this company. `asks`: what it looks at then, before it does something. */
export type Reacts = { workflow: string; name: string; events: EventType[]; asks: Rule["rule"][] };
export type Yours = { positions: Mine[]; reacts: Reacts[]; /** How many workflows are on. */ on: number };

export function positionsIn(times: Time[], pack: Pick<Pack, "days">, { placed }: Pick<Together, "placed">, company: number, prices: boolean): Mine[] {
  return placed
    .filter((p: Placed) => p.position.closed === null && p.position.company === company)
    .map(({ time, position: { side, opened, shares, last, profit } }) => ({
      ...{ workflow: times[time].workflow, name: times[time].name, side: side === -1 ? ("shorted" as const) : ("bought" as const), opened: pack.days[opened] },
      ...(times[time].hand && { hand: true as const }),
      ...(prices && { worth: Math.round(shares * last), profit: Math.round(profit) }),
    }));
}

/** Whether a rule can still hold for this company. Only what stays the same is asked: its sector. Everything else depends on the moment. */
const possible = (rule: Rule, sector: string) => rule.rule !== "sector" || rule.is === sector;
/** Whether an event at this company can go on from a box, and by which way out of a split. */
function goesOn(box: Box, sector: string, output?: "yes" | "no") {
  if (box.kind === "condition") return box.rules.length === 0 || (box.join === "or" ? box.rules.some((r) => possible(r, sector)) : box.rules.every((r) => possible(r, sector)));
  if (box.kind === "logic" && box.do === "split" && box.rule.rule === "sector") return (box.rule.is === sector) === (output === "yes");
  return true;
}
const asked = (box: Box): Rule["rule"][] => (box.kind === "condition" ? box.rules : box.kind === "logic" && box.do === "split" ? [box.rule] : []).map((r) => r.rule).filter((r) => r !== "sector");

/** The events of a flow that can lead to a trade or a note at a company of this sector, and what the boxes on the way ask. */
export function reactsOf({ boxes, lines }: Flow, sector: string): { events: EventType[]; asks: Rule["rule"][] } {
  const asks = new Set<Rule["rule"]>();
  const box = new Map(boxes.map((b) => [b.id, b]));
  /** Whether some way from here ends in an action. What is asked on ways that do is kept. */
  const leads = (id: string, before: Rule["rule"][], seen: string[]): boolean => {
    const here = box.get(id);
    if (!here || seen.includes(id)) return false;
    if (here.kind === "action") {
      if (!isTrade(here) && here.do !== "notify") return false;
      before.forEach((r) => asks.add(r));
      return true;
    }
    const now = [...before, ...asked(here)];
    return lines.filter((l) => l.from === id && goesOn(here, sector, l.output)).map((l) => leads(l.to, now, [...seen, id])).some(Boolean);
  };
  const events = boxes.flatMap((b) => (b.kind === "event" && leads(b.id, [], []) ? [b.event] : []));
  return { events: [...new Set(events)], asks: [...asks] };
}

export function yoursOf(times: Time[], pack: Pick<Pack, "days" | "sectors">, count: Pick<Together, "placed">, company: number, prices: boolean): Yours {
  const on = times.filter((t) => t.until === undefined && !t.hand);
  return {
    positions: positionsIn(times, pack, count, company, prices),
    reacts: on.flatMap((t) => {
      const { events, asks } = reactsOf(t.flow, pack.sectors[company]);
      return events.length > 0 ? [{ workflow: t.workflow, name: t.name, events, asks }] : [];
    }),
    on: on.length,
  };
}

/** The days on which the reader's workflows or the reader traded this company, for its chart: a day by itself, no number. */
export function tradesIn(times: Time[], pack: Pick<Pack, "days">, { placed }: Pick<Together, "placed">, company: number): { day: string; text: string; href: string }[] {
  return placed
    .filter((p) => p.position.company === company)
    .flatMap(({ time, position: { side, opened, closed } }) => {
      const { hand, name, workflow } = times[time];
      const who = hand ? "You" : name;
      const href = hand ? "/decisions" : `/workflows?id=${encodeURIComponent(workflow)}`;
      const [first, then] = side === -1 ? ["shorted", "bought back"] : ["bought", "sold"];
      return [{ day: pack.days[opened], text: `${who} ${first}`, href }, ...(closed === null ? [] : [{ day: pack.days[closed], text: `${who} ${then}`, href }])];
    });
}
