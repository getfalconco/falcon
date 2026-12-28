/** What a flow may look like, and every change to one. No drawing here. A change returns a new flow. */
import { EVENTS, RANKINGS, isTrade, type Body, type Box, type EventBox, type EventType, type Flow, type Kind, type Offer, type Output, type Ranking, type Rule, type RuleType, type Spot } from "./model";

/** No box is wider than this, and only an event is less wide. The height follows from what is in it. */
export const BOX_WIDTH = 348;
export const widthOf = ({ kind }: { kind: Kind }) => (kind === "event" ? 320 : BOX_WIDTH);
/** Where a line comes to a box, and leaves one that is no split, below its top. */
export const PORT = 102.5;
/** Between columns. Behind a split there is more, for its lines have words on them. */
const ACROSS = 102;
const ACROSS_WORDS = 124;
const DOWN = 36;
/** Between boxes that are arranged below each other. */
const BELOW = 57;

const COLUMN: Record<Kind, number> = { event: 0, condition: 1, logic: 1, action: 2, note: 3 };

export const boxOf = (flow: Flow, id: string) => flow.boxes.find((b) => b.id === id);
export const leadsTo = (flow: Flow, id: string) => flow.lines.filter((l) => l.from === id).map((l) => l.to);

export const isSplit = (box: Body | undefined) => box?.kind === "logic" && box.do === "split";
const isBoth = (box: Body | undefined) => box?.kind === "logic" && box.do === "both";

/** Whether a kind may follow another one: nothing goes into an event, nothing leaves an action, and a note has no lines. */
export const fits = (from: Kind, to: Kind) => from !== "action" && from !== "note" && to !== "event" && to !== "note";
/** Whether one more line can lead to a box: "both happen" takes two. */
export const hasRoom = (flow: Flow, id: string) => !isBoth(boxOf(flow, id)) || flow.lines.filter((l) => l.to === id).length < 2;

function reaches(flow: Flow, from: string, to: string): boolean {
  const seen = new Set<string>();
  const next = [from];
  while (next.length > 0) {
    const id = next.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(...leadsTo(flow, id));
  }
  return false;
}

/** Why these two cannot be connected, or null when they can. */
export function cannotConnect(flow: Flow, from: string, to: string): string | null {
  const [a, b] = [boxOf(flow, from), boxOf(flow, to)];
  if (!a || !b) return "it leads to or from a box that does not exist";
  if (a.kind === "note" || b.kind === "note") return "a note has no connections";
  if (a.kind === "action") return "nothing can follow an action";
  if (b.kind === "event") return "nothing can lead to an event";
  if (flow.lines.some((l) => l.from === from && l.to === to)) return "these two are already connected";
  if (reaches(flow, to, from)) return "this would make a loop";
  if (!hasRoom(flow, to)) return "this box already has its two inputs";
  return null;
}

/** Every box after all that lead to it. Boxes that come together keep their order in the flow, events first and notes last. */
export function inOrder(flow: Flow): Box[] {
  const waiting = new Map(flow.boxes.map((b) => [b.id, flow.lines.filter((l) => l.to === b.id).length]));
  const left = [...flow.boxes].sort((a, b) => COLUMN[a.kind] - COLUMN[b.kind]);
  const done: Box[] = [];
  while (left.length > 0) {
    // A loop cannot be drawn or loaded; should there be one, its boxes simply come last.
    const box = left.splice(Math.max(0, left.findIndex((b) => waiting.get(b.id) === 0)), 1)[0];
    done.push(box);
    for (const to of leadsTo(flow, box.id)) waiting.set(to, waiting.get(to)! - 1);
  }
  return done;
}

const KINDS = { event: "Event", condition: "Condition", wait: "Wait", both: "Both happen", split: "Split", top: "Top signals", once: "No repeats", buy: "Buy", short: "Short", close: "Close", notify: "Notify", note: "Note" } as const;
const nameOf = (box: Body) => KINDS[box.kind === "action" || box.kind === "logic" ? box.do : box.kind];

/** "Condition", or "Condition 2" where there are several. */
export function namesOf(flow: Flow): Record<string, string> {
  const counts = new Map<string, number>();
  const all = flow.boxes.map((b) => {
    const name = nameOf(b);
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return [b.id, name, counts.get(name)!] as const;
  });
  return Object.fromEntries(all.map(([id, name, n]) => [id, counts.get(name)! > 1 ? `${name} ${n}` : name]));
}

/* What there is real data for. Without an offer nothing is known about that, and nothing is said. */

export const hasEvent = (offer: Offer | null, event: EventType) => !offer || (offer.boxes[`event:${event}`] ?? "missing") !== "missing";
export const hasRule = (offer: Offer | null, rule: RuleType) => !offer || (offer.boxes[`rule:${rule}`] ?? "missing") !== "missing";
export const hasRanking = (offer: Offer | null, by: Ranking) => !offer || (offer.boxes[`ranking:${by}`] ?? "missing") !== "missing";

function ruleWithoutData(rule: Rule, offer: Offer): string | null {
  if (!hasRule(offer, rule.rule)) return RULES_OFFERED.find((r) => r.rule === rule.rule)!.name;
  return rule.rule === "sector" && !offer.sectors.includes(rule.is) ? `the sector ${rule.is}` : null;
}
/** What in this box there is no real data for, or null. */
export function lacks(box: Body, offer: Offer | null): string | null {
  if (!offer) return null;
  const inRules = (rules: Rule[]) => rules.map((r) => ruleWithoutData(r, offer)).find((r) => r !== null) ?? null;
  if (box.kind === "condition") return inRules(box.rules);
  if (box.kind === "logic") return box.do === "split" ? inRules([box.rule]) : box.do === "top" && !hasRanking(offer, box.by) ? RANKINGS[box.by] : null;
  if (box.kind !== "event") return null;
  if (!hasEvent(offer, box.event)) return EVENTS[box.event].name;
  return !offer.details && box.who ? `${box.who} only` : null;
}

/** The boxes nothing can be counted for: those without real data ("here"), and all that lie behind one ("before"). */
export function withoutData(flow: Flow, offer: Offer | null): Map<string, "here" | "before"> {
  const found = new Map<string, "here" | "before">();
  for (const box of inOrder(flow)) {
    if (lacks(box, offer)) found.set(box.id, "here");
    else if (flow.lines.some((l) => l.to === box.id && found.has(l.from))) found.set(box.id, "before");
  }
  return found;
}

export type Missing = { text: string; /** The box to look at, or the kind of box to add. */ box?: string; add?: Kind };

/** What still has to be done before a flow can be turned on. Nothing: it is valid. */
export function missing(flow: Flow, offer: Offer | null = null): Missing[] {
  const list: Missing[] = [];
  const names = namesOf(flow);
  if (!flow.boxes.some((b) => b.kind === "event")) list.push({ text: "Add an event to start from", add: "event" });
  if (!flow.boxes.some((b) => b.kind === "action")) list.push({ text: "Add an action to end with", add: "action" });
  for (const { id, ...box } of flow.boxes) {
    if (box.kind === "note") continue;
    const name = names[id];
    const inputs = flow.lines.filter((l) => l.to === id).length;
    const without = lacks(box, offer);
    if (without) list.push({ text: `${name} has no real data yet: ${without}`, box: id });
    if (box.kind === "condition" && box.rules.length === 0) list.push({ text: `${name} needs a rule`, box: id });
    if (isBoth(box) && inputs < 2) list.push({ text: `${name} needs ${inputs === 1 ? "a second input" : "two inputs"}`, box: id });
    else if (box.kind !== "event" && inputs === 0) list.push({ text: `Nothing leads to ${name}`, box: id });
    if (box.kind !== "action" && !flow.lines.some((l) => l.from === id)) list.push({ text: `${name} leads nowhere`, box: id });
  }
  const trades = flow.boxes.filter(isTrade);
  // Changing one size in the page changes all of them, so this takes a file written elsewhere.
  const other = trades.find((b) => b.size !== trades[0].size);
  if (other) list.push({ text: `${names[other.id]} needs the same size as the other trades`, box: other.id });
  return list;
}

/** The same for two flows that do the same, wherever their boxes stand and whatever is noted beside them. */
export function markOf(flow: Flow): string {
  const text = JSON.stringify([flow.boxes.filter((b) => b.kind !== "note").map(({ at: _, ...box }) => box), flow.lines.map((l) => `${l.from} ${l.to}${l.output ? ` ${l.output}` : ""}`).sort()]);
  // FNV-1a, twice with different starts: short, and good enough to tell a few thousand versions apart.
  const hash = (start: number) => {
    let h = start;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36);
  };
  return `${hash(0x811c9dc5)}-${hash(0x01234567)}`;
}

/* Changes */

const newId = (flow: Flow, kind: Kind) => {
  let n = flow.boxes.length + 1;
  while (boxOf(flow, `${kind}-${n}`)) n++;
  return `${kind}-${n}`;
};

/** What leaves a split leaves it by "yes", unless it says otherwise. */
export const connect = (flow: Flow, from: string, to: string, output: Output = "yes"): Flow =>
  cannotConnect(flow, from, to) ? flow : { ...flow, lines: [...flow.lines, { from, to, ...(isSplit(boxOf(flow, from)) && { output }) }] };

export const disconnect = (flow: Flow, from: string, to: string): Flow => ({ ...flow, lines: flow.lines.filter((l) => l.from !== from || l.to !== to) });

export const remove = (flow: Flow, ids: string[]): Flow => ({
  boxes: flow.boxes.filter((b) => !ids.includes(b.id)),
  lines: flow.lines.filter((l) => !ids.includes(l.from) && !ids.includes(l.to)),
});

/** The engine gives every position of one run the same size, so a new size goes to every buy and short. */
export const setBody = (flow: Flow, id: string, body: Body): Flow => ({
  ...flow,
  boxes: flow.boxes.map((b) => {
    if (b.id === id) return { id, ...(b.at && { at: b.at }), ...body };
    return isTrade(b) && isTrade(body) && b.size !== body.size ? { ...b, size: body.size } : b;
  }),
});

export const move = (flow: Flow, places: Record<string, Spot>): Flow => ({ ...flow, boxes: flow.boxes.map((b) => (places[b.id] ? { ...b, at: places[b.id] } : b)) });

export function add(flow: Flow, body: Body, at: Spot): { flow: Flow; id: string } {
  const id = newId(flow, body.kind);
  const size = flow.boxes.find(isTrade)?.size;
  const box = isTrade(body) && size !== undefined ? { ...body, size } : body;
  return { flow: { ...flow, boxes: [...flow.boxes, { id, at, ...box }] }, id };
}

/** Copies with the lines between them, and those that lead to them from elsewhere. */
export function duplicate(flow: Flow, ids: string[], heights: Heights): { flow: Flow; ids: string[] } {
  const copies = new Map<string, string>();
  let next = flow;
  for (const id of ids) {
    const { id: _, at, ...body } = boxOf(flow, id)!;
    const from = at ?? { x: 0, y: 0 };
    const height = heightOf(heights, flow, id);
    const added = add(next, body as Body, freeSpot(next, heights, { x: from.x, y: from.y + height + DOWN }, height));
    copies.set(id, added.id);
    next = added.flow;
  }
  const lines = flow.lines.flatMap((l) => (copies.has(l.to) ? [{ ...l, from: copies.get(l.from) ?? l.from, to: copies.get(l.to)! }] : []));
  return { flow: { ...next, lines: [...next.lines, ...lines] }, ids: [...copies.values()] };
}

/* Places */

/** Measured heights by box. Those not measured yet are estimated, rather too tall than too short. */
export type Heights = Record<string, number>;

const LINE = 27;
/** Label, heading, what is around the sentence, and the counts under it. */
const AROUND = 34 + 44 + 29 + 45;
const PICTURE = 71;
const ruleLines = ({ rule }: Rule) => (rule === "move" || rule === "held" || rule === "volume" ? 2 : 1.5);
export function estimatedHeight(box: Body): number {
  switch (box.kind) {
    case "event":
      return AROUND + PICTURE + LINE * (box.event === "insider" ? 4 : 2) + (box.event === "buyback" || box.event === "upcoming" ? 20 : 0);
    case "condition":
      return AROUND + PICTURE + LINE * Math.max(1, Math.ceil(box.rules.reduce((sum, r) => sum + ruleLines(r), 0)));
    case "logic":
      return box.do === "split" ? 290 : AROUND + PICTURE + LINE * (box.do === "both" ? 4 : 2);
    case "action":
      return isTrade(box) ? 290 : AROUND + LINE * 2;
    case "note":
      return 150;
  }
}
const heightOf = (heights: Heights, flow: Flow, id: string) => heights[id] ?? estimatedHeight(boxOf(flow, id)!);

type Area = Spot & { height: number };
const touch = (a: Area, b: Area) => a.x < b.x + BOX_WIDTH && b.x < a.x + BOX_WIDTH && a.y < b.y + b.height && b.y < a.y + a.height;

/** The wanted place, or the nearest one below it that touches no other box. */
export function freeSpot(flow: Flow, heights: Heights, wanted: Spot, height: number): Spot {
  const taken = flow.boxes.flatMap((b) => (b.at ? [{ ...b.at, height: heightOf(heights, flow, b.id) }] : []));
  let spot = { x: Math.round(wanted.x), y: Math.round(wanted.y) };
  for (;;) {
    const hit = taken.filter((t) => touch({ ...spot, height }, t));
    if (hit.length === 0) return spot;
    spot = { x: spot.x, y: Math.max(...hit.map((t) => t.y + t.height)) + DOWN };
  }
}

/** Columns from left to right, each box behind all that lead to it and near them in height, and the notes in a row below. No two boxes touch. */
export function arrange(flow: Flow, heights: Heights = {}): Flow {
  const column = new Map<string, number>();
  const all = inOrder(flow);
  const order = all.filter((b) => b.kind !== "note");
  for (const box of order) {
    const before = flow.lines.filter((l) => l.to === box.id).map((l) => (column.get(l.from) ?? 0) + 1);
    column.set(box.id, Math.max(COLUMN[box.kind], ...before));
  }
  // Actions stand together at the right end.
  const last = Math.max(0, ...column.values());
  for (const box of order) if (box.kind === "action") column.set(box.id, last);

  const middle = new Map<string, number>();
  const places: Record<string, Spot> = {};
  let x = 0;
  for (let c = 0; c <= last; c++) {
    const boxes = order.filter((b) => column.get(b.id) === c);
    const wanted = new Map(
      boxes.map((b) => {
        const before = flow.lines.flatMap((l) => (l.to === b.id && middle.has(l.from) ? [middle.get(l.from)!] : []));
        return [b.id, before.length > 0 ? before.reduce((sum, y) => sum + y, 0) / before.length : null] as const;
      }),
    );
    boxes.sort((a, b) => (wanted.get(a.id) ?? Infinity) - (wanted.get(b.id) ?? Infinity) || 0);
    const total = boxes.reduce((sum, b) => sum + heightOf(heights, flow, b.id) + BELOW, -BELOW);
    const wants = boxes.flatMap((b) => wanted.get(b.id) ?? []);
    const center = wants.length > 0 ? wants.reduce((sum, y) => sum + y, 0) / wants.length : 0;
    // One box behind another one stands level with it, so that the line between them is straight.
    const alone = boxes.length === 1 ? flow.lines.filter((l) => l.to === boxes[0].id) : [];
    let y = alone.length === 1 && places[alone[0].from] && !isSplit(boxOf(flow, alone[0].from)) ? places[alone[0].from].y : Math.round(center - total / 2);
    for (const { id } of boxes) {
      const height = heightOf(heights, flow, id);
      places[id] = { x, y };
      middle.set(id, y + height / 2);
      y += Math.ceil(height) + BELOW;
    }
    if (boxes.length > 0) x += Math.max(...boxes.map(widthOf)) + (boxes.some(isSplit) ? ACROSS_WORDS : ACROSS);
  }
  const below = Math.max(0, ...order.map(({ id }) => places[id].y + Math.ceil(heightOf(heights, flow, id)) + BELOW));
  all.filter((b) => b.kind === "note").forEach(({ id }, i) => (places[id] = { x: i * (BOX_WIDTH + ACROSS), y: below }));
  return move(flow, places);
}

/** Moves down what is under boxes that have grown, so that they still do not touch. */
export function giveRoom(flow: Flow, grown: string[], heights: Heights): Flow {
  // From the top. Two that come to stand at the same height keep this order.
  const at = new Map(flow.boxes.flatMap((b) => (b.at ? [[b.id, b.at] as const] : [])).sort(([, a], [, b]) => a.y - b.y));
  const order = [...at.keys()];
  const queue = grown.filter((id) => at.has(id));
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const a = at.get(id)!;
    const end = a.y + heightOf(heights, flow, id);
    for (const [other, b] of at) {
      if (b.y < a.y || (b.y === a.y && order.indexOf(other) <= order.indexOf(id)) || b.y >= end + CLEAR || Math.abs(a.x - b.x) >= BOX_WIDTH) continue;
      at.set(other, { x: b.x, y: end + DOWN });
      queue.push(other);
    }
  }
  return flow.boxes.every((b) => at.get(b.id) === b.at) ? flow : { ...flow, boxes: flow.boxes.map((b) => (at.has(b.id) ? { ...b, at: at.get(b.id) } : b)) };
}

/** Where boxes stood when they were less wide: 90 apart. The lines between them now need more room, so all of them move apart. */
export function spread(flow: Flow): Flow {
  const x = (id: string) => boxOf(flow, id)?.at?.x ?? 0;
  const tight = flow.lines.some(({ from, to }) => x(to) - x(from) >= 300 && x(to) - x(from) < BOX_WIDTH + 48);
  if (!tight) return flow;
  const left = Math.min(...flow.boxes.map((b) => b.at?.x ?? 0));
  const wider = (BOX_WIDTH + ACROSS_WORDS) / 390;
  return { ...flow, boxes: flow.boxes.map((b) => (b.at ? { ...b, at: { x: Math.round(left + (b.at.x - left) * wider), y: b.at.y } } : b)) };
}

type Around = Spot & { width: number; height: number };
/** How far a line runs straight out of a box and into one, and how far it stays from others. */
const STRAIGHT = 26;
const CLEAR = DOWN / 2;

/** The corners of a line between two boxes, from the middle of one's right side to the middle of the other's left. It goes around the boxes in between. */
export function route(from: Spot, to: Spot, others: Around[]): Spot[] {
  const free = (x1: number, y1: number, x2: number, y2: number) =>
    others.every((o) => Math.max(x1, x2) <= o.x || Math.min(x1, x2) >= o.x + o.width || Math.max(y1, y2) <= o.y || Math.min(y1, y2) >= o.y + o.height);
  const middle = (from.x + to.x) / 2;
  const direct = to.x - from.x >= 2 * STRAIGHT;
  if (direct && free(from.x, from.y, middle, from.y) && free(middle, from.y, middle, to.y) && free(middle, to.y, to.x, to.y)) return [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to];
  const [start, end] = [from.x + STRAIGHT, to.x - STRAIGHT];
  const way = (y: number) => Math.abs(y - from.y) + Math.abs(y - to.y);
  const heights = [from.y, to.y, (from.y + to.y) / 2, ...others.flatMap((o) => [o.y - CLEAR, o.y + o.height + CLEAR])].sort((a, b) => way(a) - way(b));
  const y = heights.find((y) => free(start, y, end, y)) ?? (from.y + to.y) / 2;
  return [from, { x: start, y: from.y }, { x: start, y }, { x: end, y }, { x: end, y: to.y }, to];
}

/** An SVG path through these corners, each of them rounded. */
export function rounded(corners: Spot[], radius: number): string {
  const [first, ...rest] = corners.filter((c, i) => i === 0 || c.x !== corners[i - 1].x || c.y !== corners[i - 1].y);
  let path = `M${first.x} ${first.y}`;
  rest.forEach((corner, i) => {
    const [before, after] = [i === 0 ? first : rest[i - 1], rest[i + 1]];
    if (!after) return (path += `L${corner.x} ${corner.y}`);
    const toward = (other: Spot) => {
      const length = Math.hypot(other.x - corner.x, other.y - corner.y);
      const part = Math.min(radius, length / 2) / length;
      return `${corner.x + (other.x - corner.x) * part} ${corner.y + (other.y - corner.y) * part}`;
    };
    path += `L${toward(before)}Q${corner.x} ${corner.y} ${toward(after)}`;
  });
  return path;
}

/** The middle of such a line's middle part: where its words stand. */
export function middleOf(corners: Spot[]): Spot {
  const [a, b] = [corners[corners.length / 2 - 1], corners[corners.length / 2]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** A flow whose boxes all have a place, for drawing. */
export const placed = (flow: Flow): Flow => (flow.boxes.every((b) => b.at) ? flow : arrange(flow));

/* New boxes, as the "+" menu offers them */

export const newRule = (rule: RuleType): Rule =>
  ({
    size: { rule, is: "small" },
    sector: { rule, is: "Health Care" },
    move: { rule, way: "fell", percent: 10, days: 20 },
    news: { rule },
    held: { rule, is: false },
    volume: { rule, millions: 1 },
    trend: { rule, is: "above" },
    debt: { rule, is: "more", times: 1 },
  })[rule] as Rule;

export const RULES_OFFERED: { rule: RuleType; name: string }[] = [
  { rule: "size", name: "Size by dollars traded" },
  { rule: "sector", name: "Sector" },
  { rule: "move", name: "Price move before the event" },
  { rule: "news", name: "Not found in scanned news" },
  { rule: "held", name: "Already in portfolio" },
  { rule: "volume", name: "Enough trading volume" },
  { rule: "trend", name: "Market trend" },
  { rule: "debt", name: "Debt and cash" },
];

export const newEvent = (event: EventType): EventBox => ({
  kind: "event",
  event,
  ...(event === "upcoming" && { days: 5 }),
  ...(event === "jump" && { percent: 8 }),
  ...(event === "volume" && { times: 3 }),
});

/** The events to choose from. "metric" is no longer one of them: only a box that already has it keeps it. */
export const eventsOffered = (chosen?: EventType) => (Object.keys(EVENTS) as EventType[]).filter((e) => e !== "metric" || e === chosen);

export const NEW_BOXES: { kind: Kind; label: string; options: { name: string; body: Body }[] }[] = [
  { kind: "event", label: "Events", options: eventsOffered().map((event) => ({ name: EVENTS[event].name, body: newEvent(event) })) },
  { kind: "condition", label: "Conditions", options: RULES_OFFERED.map(({ rule, name }) => ({ name, body: { kind: "condition", join: "and", rules: [newRule(rule)] } })) },
  {
    kind: "logic",
    label: "Logic",
    options: [
      { name: "Wait", body: { kind: "logic", do: "wait", days: 5 } },
      { name: "Both happen", body: { kind: "logic", do: "both", days: 10 } },
      { name: "Split", body: { kind: "logic", do: "split", rule: newRule("size") } },
      { name: "Top signals", body: { kind: "logic", do: "top", keep: 3, by: "move", days: 20 } },
      { name: "No repeats", body: { kind: "logic", do: "once", days: 20 } },
    ],
  },
  {
    kind: "action",
    label: "Actions, with virtual money",
    options: [
      { name: "Buy", body: { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null } },
      { name: "Short", body: { kind: "action", do: "short", size: 5, days: 20, lossLimit: null } },
      { name: "Close", body: { kind: "action", do: "close" } },
      { name: "Only notify me", body: { kind: "action", do: "notify" } },
    ],
  },
  { kind: "note", label: "Other", options: [{ name: "Note", body: { kind: "note", text: "" } }] },
];
