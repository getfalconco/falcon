// Run: pnpm --filter web test
// Connections, loops, what is missing, and places.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mulberry32 } from "../../components/hero-story/frames";
import { EXAMPLES } from "./fixtures/examples";
import { BOX_WIDTH, add, arrange, cannotConnect, connect, disconnect, duplicate, estimatedHeight, freeSpot, giveRoom, inOrder, markOf, missing, move, namesOf, remove, rounded, route, setBody, spread } from "./flow";
import type { Body, Box, Flow } from "./model";

const EVENT: Body = { kind: "event", event: "earnings" };
const CONDITION: Body = { kind: "condition", join: "and", rules: [{ rule: "news" }] };
const BUY: Body = { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null };
const box = (id: string, body: Body): Box => ({ id, ...body });
const lines = (...pairs: string[]) => pairs.map((p) => ({ from: p[0], to: p[1] }));
const logic = (act: "wait" | "both" | "once", days = 5): Body => ({ kind: "logic", do: act, days });
const SPLIT: Body = { kind: "logic", do: "split", rule: { rule: "news" } };
const NOTE: Body = { kind: "note", text: "" };
const FLOW: Flow = { boxes: [box("e", EVENT), box("f", EVENT), box("c", CONDITION), box("d", CONDITION), box("a", BUY), box("b", BUY)], lines: [] };

test("which kinds can be connected", () => {
  const allowed = FLOW.boxes.flatMap((from) => FLOW.boxes.filter((to) => !cannotConnect(FLOW, from.id, to.id)).map((to) => from.id + to.id));
  // Events and conditions to conditions and actions, never to themselves.
  assert.deepEqual(allowed, ["ec", "ed", "ea", "eb", "fc", "fd", "fa", "fb", "cd", "ca", "cb", "dc", "da", "db"]);
  assert.match(cannotConnect(FLOW, "a", "c")!, /nothing can follow an action/);
  assert.match(cannotConnect(FLOW, "c", "e")!, /nothing can lead to an event/);
  assert.match(cannotConnect(FLOW, "e", "x")!, /does not exist/);
});

test("logic boxes come from an event, a condition or logic, and lead to a condition, logic or an action", () => {
  const flow: Flow = { boxes: [box("e", EVENT), box("c", CONDITION), box("w", logic("wait")), box("s", SPLIT), box("a", BUY), box("n", NOTE)], lines: [] };
  const allowed = flow.boxes.flatMap((from) => flow.boxes.filter((to) => !cannotConnect(flow, from.id, to.id)).map((to) => from.id + to.id));
  assert.deepEqual(allowed, ["ec", "ew", "es", "ea", "cw", "cs", "ca", "wc", "ws", "wa", "sc", "sw", "sa"]);
  assert.match(cannotConnect(flow, "n", "a")!, /note has no connections/);
});

test("both happen takes two inputs, and only a split has two ways out", () => {
  const start: Flow = { boxes: [box("e", EVENT), box("f", EVENT), box("g", EVENT), box("b", logic("both")), box("s", SPLIT), box("a", BUY), box("x", BUY)], lines: [] };
  const flow = connect(connect(start, "e", "b"), "f", "b");
  assert.match(cannotConnect(flow, "g", "b")!, /already has its two inputs/);
  assert.equal(connect(flow, "g", "b"), flow);
  assert.deepEqual(connect(start, "s", "a", "no").lines, [{ from: "s", to: "a", output: "no" }]);
  assert.deepEqual(connect(start, "s", "a").lines, [{ from: "s", to: "a", output: "yes" }]);
  assert.deepEqual(connect(start, "e", "a", "no").lines, [{ from: "e", to: "a" }]);
  // The way out is a part of what the flow does.
  assert.notEqual(markOf(connect(start, "s", "a", "no")), markOf(connect(start, "s", "a", "yes")));
  assert.deepEqual(duplicate(connect(start, "s", "a", "no"), ["a"], {}).flow.lines.at(-1), { from: "s", to: "action-8", output: "no" });
});

test("no loops of logic boxes", () => {
  const boxes = [box("w", logic("wait")), box("s", SPLIT), box("b", logic("both")), box("o", logic("once")), box("c", CONDITION)];
  const flow: Flow = { boxes, lines: [{ from: "w", to: "s" }, { from: "s", to: "b", output: "no" }, { from: "b", to: "o" }, { from: "o", to: "c" }] };
  for (const [from, to] of ["ww", "sw", "bw", "ow", "cw", "bs", "os", "cs", "ob", "cb", "co"]) assert.match(cannotConnect(flow, from, to)!, /loop/, from + to);
  for (const [from, to] of ["wb", "wo", "wc", "so", "sc", "bc"]) assert.equal(cannotConnect(flow, from, to), null, from + to);
});

test("one box can lead to several, and twice to the same one is refused", () => {
  const flow = connect(connect(connect(FLOW, "e", "c"), "e", "d"), "e", "a");
  assert.equal(flow.lines.length, 3);
  assert.equal(connect(flow, "e", "a"), flow);
  assert.match(cannotConnect(flow, "e", "a")!, /already/);
  assert.equal(disconnect(flow, "e", "d").lines.length, 2);
});

test("no loops, however long", () => {
  const boxes = [..."pqrs"].map((id) => box(id, CONDITION));
  const flow = { boxes, lines: lines("pq", "qr", "rs") };
  for (const [from, to] of ["pp", "qp", "rp", "sp", "sq"]) assert.match(cannotConnect(flow, from, to)!, /loop/, from + to);
  // Two ways to the same box are no loop.
  for (const [from, to] of ["pr", "ps", "qs"]) assert.equal(cannotConnect(flow, from, to), null, from + to);
});

test("boxes come after all that lead to them", () => {
  const order = inOrder({ boxes: FLOW.boxes.toReversed(), lines: lines("dc", "ed", "ca", "ea") }).map((b) => b.id);
  for (const [from, to] of ["dc", "ed", "ca", "ea"]) assert.ok(order.indexOf(from) < order.indexOf(to), from + to);
  assert.equal(order.length, 6);
});

test("what is missing, and at which box", () => {
  const what = (flow: Flow) => missing(flow).map((m) => `${m.box ?? m.add}: ${m.text}`);
  assert.deepEqual(what({ boxes: [], lines: [] }), ["event: Add an event to start from", "action: Add an action to end with"]);
  const flow: Flow = { boxes: [box("e", EVENT), box("c", { ...CONDITION, rules: [] } as Body), box("a", BUY), box("b", { ...BUY, size: 2 } as Body)], lines: lines("ea") };
  assert.deepEqual(what(flow), ["c: Condition needs a rule", "c: Nothing leads to Condition", "c: Condition leads nowhere", "b: Nothing leads to Buy 2", "b: Buy 2 needs the same size as the other trades"]);
  assert.deepEqual(what({ boxes: [box("e", EVENT), box("a", BUY)], lines: lines("ea") }), []);
  for (const { name, flow } of EXAMPLES) assert.deepEqual(what(flow), [], name);
  // Notes miss nothing, and "both happen" misses its second input.
  const both: Flow = { boxes: [box("e", EVENT), box("n", NOTE), box("b", logic("both")), box("a", BUY)], lines: lines("ba") };
  assert.deepEqual(what(both), ["e: Event leads nowhere", "b: Both happen needs two inputs"]);
  assert.deepEqual(what({ ...both, lines: lines("ba", "eb") }), ["b: Both happen needs a second input"]);
});

test("a new size goes to every buy and short, and to those added later", () => {
  const flow = setBody(FLOW, "a", { ...BUY, size: 2 } as Body);
  assert.deepEqual(flow.boxes.map((b) => "size" in b && b.size), [false, false, false, false, 2, 2]);
  const { flow: more, id } = add(flow, BUY, { x: 0, y: 0 });
  assert.equal((more.boxes.find((b) => b.id === id) as { size: number }).size, 2);
});

test("deleting takes the lines along, a copy gets the lines of the original", () => {
  const flow = { ...FLOW, lines: lines("ec", "ca", "ed") };
  assert.deepEqual(remove(flow, ["c"]).lines, lines("ed"));
  const copy = duplicate(flow, ["c", "a"], {});
  const [c, a] = copy.ids;
  assert.deepEqual(copy.flow.lines.slice(3), [{ from: "e", to: c }, { from: c, to: a }]);
  assert.equal(copy.flow.boxes.length, 8);
  assert.equal(namesOf(copy.flow)[c], "Condition 3");
});

test("moving a box leaves its mark, any other change makes a new one", () => {
  const flow = { ...FLOW, lines: lines("ec", "ca") };
  assert.equal(markOf(arrange(flow)), markOf(flow));
  assert.equal(markOf({ ...flow, lines: lines("ca", "ec") }), markOf(flow));
  assert.notEqual(markOf(setBody(flow, "a", { ...BUY, days: 21 } as Body)), markOf(flow));
  assert.notEqual(markOf(disconnect(flow, "e", "c")), markOf(flow));
});

const overlaps = (flow: Flow, heights: Record<string, number>) =>
  flow.boxes.flatMap((a, i) =>
    flow.boxes.slice(i + 1).filter((b) => {
      const [h, k] = [heights[a.id] ?? estimatedHeight(a), heights[b.id] ?? estimatedHeight(b)];
      return a.at!.x < b.at!.x + BOX_WIDTH && b.at!.x < a.at!.x + BOX_WIDTH && a.at!.y < b.at!.y + k && b.at!.y < a.at!.y + h;
    }),
  ).length;

test("arranging never overlaps boxes and runs from left to right: 300 random flows", () => {
  const random = mulberry32(5);
  for (let n = 0; n < 300; n++) {
    let flow: Flow = { boxes: Array.from({ length: 2 + Math.floor(random() * 18) }, (_, i) => box(`b${i}`, [EVENT, CONDITION, BUY, SPLIT, logic("both"), NOTE][Math.floor(random() * 6)])), lines: [] };
    const any = () => `b${Math.floor(random() * flow.boxes.length)}`;
    for (let i = 0; i < 25; i++) flow = connect(flow, any(), any());
    const heights = Object.fromEntries(flow.boxes.filter(() => random() < 0.8).map((b) => [b.id, 60 + random() * 400]));
    const done = arrange(flow, heights);
    assert.equal(overlaps(done, heights), 0);
    const x = Object.fromEntries(done.boxes.map((b) => [b.id, b.at!.x]));
    for (const { from, to } of done.lines) assert.ok(x[from] < x[to]);

    // Nor does a line run behind a box that it does not belong to.
    const areas = done.boxes.map((b) => ({ id: b.id, ...b.at!, width: BOX_WIDTH, height: heights[b.id] ?? estimatedHeight(b) }));
    for (const { from, to } of done.lines) {
      const [a, b] = [from, to].map((id) => areas.find((o) => o.id === id)!);
      const corners = route({ x: a.x + BOX_WIDTH, y: a.y + a.height / 2 }, { x: b.x, y: b.y + b.height / 2 }, areas);
      corners.slice(1).forEach((c, i) => {
        const [x1, x2] = [corners[i].x, c.x].sort((p, q) => p - q);
        const [y1, y2] = [corners[i].y, c.y].sort((p, q) => p - q);
        assert.ok(!areas.some((o) => x1 < o.x + o.width && x2 > o.x && y1 < o.y + o.height && y2 > o.y), `${from} to ${to} in flow ${n}`);
      });
    }
  }
});

test("a line with rounded corners", () => {
  assert.equal(rounded([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 100 }, { x: 90, y: 100 }], 10), "M0 0L40 0Q50 0 50 10L50 90Q50 100 60 100L90 100");
  assert.equal(rounded([{ x: 0, y: 5 }, { x: 50, y: 5 }, { x: 50, y: 5 }, { x: 90, y: 5 }], 10), "M0 5L40 5Q50 5 60 5L90 5");
});

test("a new box finds a free place", () => {
  const flow = move(FLOW, Object.fromEntries(FLOW.boxes.map((b, i) => [b.id, { x: 40 * i, y: 90 * i }])));
  const at = freeSpot(flow, {}, { x: 10, y: 20 }, 200);
  assert.equal(at.x, 10);
  const all = { ...flow, boxes: [...flow.boxes, { ...box("new", EVENT), at }] };
  assert.equal(overlaps(all, { new: 200 }) - overlaps(flow, {}), 0);
});

test("a box that grows moves those below it, and only those", () => {
  const box = (id: string, x: number, y: number) => ({ id, at: { x, y }, kind: "event", event: "late" }) as Flow["boxes"][number];
  const flow: Flow = { boxes: [box("a", 0, 0), box("b", 0, 136), box("c", 0, 272), box("d", 400, 136), box("e", 0, 900)], lines: [] };
  const heights = { a: 100, b: 100, c: 100, d: 100, e: 100 };
  assert.equal(giveRoom(flow, ["a"], heights), flow);
  const y = Object.fromEntries(giveRoom(flow, ["a"], { ...heights, a: 200 }).boxes.map((b) => [b.id, b.at!.y]));
  assert.deepEqual(y, { a: 0, b: 236, c: 372, d: 136, e: 900 });
});

test("boxes placed when they were less wide move apart once, and only those", () => {
  const at = (...x: number[]): Flow => ({ boxes: x.map((x, i) => ({ id: `b${i}`, at: { x, y: 0 }, kind: "event", event: "late" }) as Flow["boxes"][number]), lines: x.slice(1).map((_, i) => ({ from: `b${i}`, to: `b${i + 1}` })) });
  const wider = spread(at(0, 390, 780));
  assert.deepEqual(wider.boxes.map((b) => b.at!.x), [0, 472, 944]);
  assert.equal(spread(wider), wider);
  const own = at(0, 420, 10);
  assert.equal(spread(own), own);
});

test("boxes that all grow at once end up below each other", () => {
  const flow: Flow = { boxes: Array.from({ length: 8 }, (_, i) => ({ id: `b${i}`, at: { x: 0, y: i * 120 }, kind: "event", event: "late" }) as Flow["boxes"][number]), lines: [] };
  const heights = Object.fromEntries(flow.boxes.map((b) => [b.id, 300]));
  const y = giveRoom(flow, Object.keys(heights), heights).boxes.map((b) => b.at!.y);
  assert.deepEqual(y, [0, 336, 672, 1008, 1344, 1680, 2016, 2352]);
});
