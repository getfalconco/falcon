// Run: pnpm --filter web test
// Saved files: what is read back, what is refused, and that nothing is lost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXAMPLES } from "./fixtures/examples";
import { NEW_BOXES, RULES_OFFERED, arrange, cannotConnect, eventsOffered, lacks, markOf, missing, newRule } from "./flow";
import { EVENTS, SCHEMA, newWorkflow, readWorkflow, type Flow, type Workflow } from "./model";
import { READY, keyOf, loadAll, put, type Storage } from "./store";
import { ALL_AT_ONCE, AT_ONCE, MOST_BYTES, fromApp, inLine, readBody, readQuestion } from "./run/answer";
import { turnOn, withFlow } from "./versions";

const RESULTS = { trades: 40, result: -0.01, against: null };
const [START] = EXAMPLES;

function memory(items: Record<string, string> = {}): Storage & { items: Map<string, string> } {
  const map = new Map(Object.entries(items));
  return { items: map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k), key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
}
/** As the page saved them before there were accounts. */
const save = (storage: Storage | null, w: Workflow) => put(storage, keyOf(w.id), w);
const read = (value: unknown) => readWorkflow(typeof value === "string" ? value : JSON.stringify(value), cannotConnect);
const problem = (value: unknown) => {
  const reading = read(value);
  return "problem" in reading ? reading.problem : null;
};

test("what is saved is read back the same", () => {
  const full = withFlow({ ...turnOn(START, RESULTS, "2026-12-26T12:00:00.000Z"), tested: ["a", "b"] }, arrange({ ...START.flow, lines: START.flow.lines.slice(1) }), "2026-12-26T12:00:00.000Z");
  for (const w of [...EXAMPLES, full, newWorkflow("x")]) assert.deepEqual(read(w), { workflow: w }, w.name);
});

test("every box of the menu and every rule is saved and read back the same", () => {
  const boxes = [...NEW_BOXES.flatMap((g) => g.options.map((o) => o.body)), { kind: "condition" as const, join: "or" as const, rules: RULES_OFFERED.map((r) => newRule(r.rule)) }].map((body, i) => ({ id: `b${i}`, ...body }));
  const [split, buy] = [boxes.find((b) => b.kind === "logic" && b.do === "split")!, boxes.find((b) => b.kind === "action")!];
  const flow: Flow = { boxes: boxes.map((b) => (b === buy ? { ...b, profitTarget: 12.5 } : b)) as Flow["boxes"], lines: [{ from: split.id, to: buy.id, output: "no" }] };
  const w = newWorkflow("x", "All", flow);
  assert.deepEqual(read(w), { workflow: w });
  assert.deepEqual(Object.keys((read(w) as { workflow: Workflow }).workflow.flow.boxes.find((b) => b.id === buy.id)!), Object.keys(flow.boxes.find((b) => b.id === buy.id)!));
});

/** As the first version of the page saved it, down to the character. */
const OLD =
  '{"schema":1,"id":"w-old","name":"Old one","on":true,"version":2,"ran":{"trades":86,"result":0.0145,"against":-0.0113},"flow":{"boxes":[{"id":"event-1","at":{"x":0,"y":10},"kind":"event","event":"metric"},{"id":"condition-1","kind":"condition","join":"and","rules":[{"rule":"news"},{"rule":"held","is":false}]},{"id":"action-1","kind":"action","do":"short","size":5,"days":20,"lossLimit":10}],"lines":[{"from":"event-1","to":"condition-1"},{"from":"condition-1","to":"action-1"}]},"history":[{"version":1,"flow":{"boxes":[{"id":"event-1","kind":"event","event":"late"},{"id":"action-1","kind":"action","do":"buy","size":5,"days":3,"lossLimit":null}],"lines":[{"from":"event-1","to":"action-1"}]},"results":{"trades":35,"result":0.01,"against":null},"until":"2026-12-26T12:00:00.000Z"}],"tested":["2w57ua-5bguao"]}';

test("a workflow of the first format opens as it was", () => {
  const { workflow } = read(OLD) as { workflow: Workflow };
  assert.deepEqual({ ...workflow, schema: 1 }, JSON.parse(OLD));
  // The same flow has the same mark as before, so what was tested is not counted again.
  assert.equal(markOf(workflow.flow), workflow.tested[0]);
  assert.equal(workflow.schema, SCHEMA);
  // Loaded, saved and loaded again it is still on, with its old results.
  const storage = memory({ "falcon.workflows.started": "2", [keyOf("w-old")]: OLD });
  const [entry] = loadAll(storage).entries;
  assert.ok("workflow" in entry && entry.workflow.on);
  save(storage, entry.workflow);
  assert.deepEqual(loadAll(storage).entries, [entry]);
});

/** As the page saves them on 28 December 2026, format 5, down to the character: one with every field there is, one that is new, one that is followed. */
const TODAY = [
  '{"schema":5,"id":"w-mjo3k2a1","name":"Everything","on":true,"version":2,"ran":{"trades":86,"result":0.0145,"against":-0.0113,"through":"2026-12-23"},"flow":{"boxes":[{"id":"event-1","at":{"x":0,"y":-120},"kind":"event","event":"insider","side":"bought","least":100.5,"role":"officer","planned":false},{"id":"event-2","at":{"x":0,"y":206},"kind":"event","event":"upcoming","days":5},{"id":"event-3","kind":"event","event":"jump","percent":8,"way":"fell"},{"id":"event-4","kind":"event","event":"volume","times":3},{"id":"event-5","kind":"event","event":"officer","who":"CEO"},{"id":"condition-6","at":{"x":390,"y":12.5},"kind":"condition","join":"or","rules":[{"rule":"size","is":"small"},{"rule":"sector","is":"Health Care"},{"rule":"sector","is":"Biotechnology"},{"rule":"move","way":"rose","percent":10,"days":20},{"rule":"news"},{"rule":"held","is":false},{"rule":"held","is":true,"of":"shorted"},{"rule":"volume","millions":1.5},{"rule":"trend","is":"above"},{"rule":"debt","is":"more","times":1}]},{"id":"logic-7","kind":"logic","do":"wait","days":5},{"id":"logic-8","kind":"logic","do":"both","days":10},{"id":"logic-9","kind":"logic","do":"split","rule":{"rule":"size","is":"mid"}},{"id":"logic-10","kind":"logic","do":"top","keep":3,"by":"move","days":20},{"id":"logic-11","kind":"logic","do":"once","days":20},{"id":"action-12","kind":"action","do":"buy","size":2.5,"days":20,"lossLimit":null,"profitTarget":12.5},{"id":"action-13","kind":"action","do":"short","size":2.5,"days":20,"lossLimit":10},{"id":"action-14","kind":"action","do":"close","of":"bought"},{"id":"action-15","kind":"action","do":"notify"},{"id":"note-16","kind":"note","text":"Watch \\"this\\"\\nü"}],"lines":[{"from":"event-1","to":"condition-6"},{"from":"event-2","to":"logic-7"},{"from":"event-3","to":"logic-8"},{"from":"event-4","to":"logic-8"},{"from":"event-5","to":"logic-9"},{"from":"condition-6","to":"logic-10"},{"from":"logic-7","to":"logic-11"},{"from":"logic-8","to":"action-15"},{"from":"logic-9","to":"action-12","output":"yes"},{"from":"logic-9","to":"action-13","output":"no"},{"from":"logic-10","to":"action-12"},{"from":"logic-11","to":"action-14"}]},"followed":[{"since":"2026-12-18T15:00:00.000Z","until":"2026-12-21T15:00:00.000Z","done":true,"seen":{"through":"2026-12-23","signals":4,"closed":1,"open":2,"result":0.012,"against":null,"coming":1,"trades":[["AAA","2026-12-21","2026-12-22",0.012],["BBB","2026-12-22",null,null]]},"corrected":[{"at":"2026-12-22T12:00:00.000Z","through":"2026-12-21","was":{"signals":4,"closed":1,"open":2,"result":0.012,"against":null},"is":{"signals":4,"closed":1,"open":1,"result":0.012,"against":null},"trades":[[["AAA","2026-12-21",null,0.01],["AAA","2026-12-21","2026-12-22",0.012]],[null,["CCC","2026-12-21",null,null]]],"older":true}]},{"since":"2026-12-22T15:00:00.000Z"}],"history":[{"version":1,"flow":{"boxes":[{"id":"event-1","kind":"event","event":"late"},{"id":"action-1","kind":"action","do":"buy","size":5,"days":3,"lossLimit":null}],"lines":[{"from":"event-1","to":"action-1"}]},"results":{"trades":35,"result":0.01,"against":null},"until":"2026-12-18T15:00:00.000Z","followed":[{"since":"2026-12-10T15:00:00.000Z","until":"2026-12-18T15:00:00.000Z"}]}],"tested":["1l65nkn-1xccctl","10hyyly-t7w2wg"]}',
  '{"schema":5,"id":"w-mjo3k2a2","name":"New workflow","on":false,"version":1,"ran":null,"flow":{"boxes":[],"lines":[]},"history":[],"tested":[]}',
  '{"schema":5,"id":"w-mjo3k2a3","name":"Copy of Late filings","on":true,"version":1,"ran":{"trades":0,"result":null,"against":null,"through":"2026-12-24"},"flow":{"boxes":[{"id":"event-1","at":{"x":0,"y":103},"kind":"event","event":"late"},{"id":"action-2","at":{"x":390,"y":0},"kind":"action","do":"short","size":5,"days":20,"lossLimit":null}],"lines":[{"from":"event-1","to":"action-2"}]},"followed":[{"since":"2026-12-26T12:00:00.000Z"}],"history":[],"tested":[]}',
];

test("workflows saved today are read back exactly the same, and reading changes nothing", () => {
  const saved = Object.fromEntries(TODAY.map((text) => [keyOf(JSON.parse(text).id), text]));
  const storage = memory({ "falcon.workflows.started": "3", ...saved });
  const { entries } = loadAll(storage);
  assert.deepEqual(entries.map((e) => ("workflow" in e ? JSON.stringify(e.workflow) : e.problem)), TODAY);
  assert.deepEqual(Object.fromEntries(storage.items), { "falcon.workflows.started": "3", ...saved });
  // Its boxes still have the mark they were tested under.
  assert.ok("workflow" in entries[0] && entries[0].workflow.tested.at(-1) === markOf(entries[0].workflow.flow));
});

test("the example in the description of the format is a valid file", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(new URL("./model.ts", import.meta.url), "utf8");
  const lines = text.slice(0, text.indexOf("*/")).split("\n").map((l) => l.replace(/^ \* ?/, ""));
  assert.equal(problem(lines.slice(lines.indexOf("  {"), lines.lastIndexOf("  }") + 1).join("\n")), null);
});

test("damaged files are refused with a reason", () => {
  const change = (edit: (w: any) => void) => {
    const w = structuredClone(START);
    edit(w);
    return problem(w);
  };
  assert.match(problem('{"schema":1,"id":"a')!, /not complete JSON/);
  assert.match(problem("[]")!, /not an object/);
  assert.match(problem("null")!, /not an object/);
  assert.match(change((w) => delete w.name)!, /name is missing/);
  assert.match(change((w) => (w.schema = 0))!, /format number/);
  assert.match(change((w) => (w.on = "yes"))!, /switch/);
  assert.match(change((w) => (w.flow.boxes[0].event = "merger"))!, /Box 1: the event is not one of/);
  assert.match(change((w) => (w.flow.boxes[0].event = "toString"))!, /Box 1/);
  assert.match(change((w) => (w.flow.boxes[1].rules[0].rule = "moon"))!, /Box 2, rule 1 is of an unknown type/);
  assert.match(change((w) => (w.flow.boxes[1].join = "xor"))!, /join/);
  assert.match(change((w) => (w.flow.boxes[2].size = 6))!, /size is not between 0.5 and 5/);
  assert.match(change((w) => (w.flow.boxes[2].days = 2.5))!, /horizon is not a whole number/);
  assert.match(change((w) => (w.flow.boxes[2].days = null))!, /horizon is not a number/);
  assert.match(change((w) => (w.flow.boxes[2].lossLimit = 0))!, /loss limit/);
  assert.match(change((w) => (w.flow.boxes[2].profitTarget = 500))!, /profit target is not between 1 and 200/);
  assert.match(change((w) => (w.flow.boxes[0].event = "upcoming"))!, /number of days is not a number/);
  assert.match(change((w) => (w.flow.boxes[1] = { id: "condition-1", kind: "logic", do: "dance" }))!, /Box 2: the logic is not one of wait, both/);
  assert.match(change((w) => (w.flow.boxes[1] = { id: "condition-1", kind: "logic", do: "wait", days: 0 }))!, /not between 1 and 120/);
  assert.match(change((w) => (w.flow.boxes[1] = { id: "condition-1", kind: "logic", do: "split", rule: { rule: "news" } }))!, /Line 2: the output is not one of yes, no/);
  assert.match(change((w) => w.flow.boxes.push({ id: "n", kind: "note" }))!, /Box 4: the text is missing/);
  assert.match(change((w) => (w.flow.boxes[0].at = { x: 1 }))!, /place of box 1/);
  assert.match(change((w) => (w.flow.boxes[1].id = "event-1"))!, /same id/);
  assert.match(change((w) => (w.history = [{}]))!, /Entry 1 of the history/);
  assert.match(change((w) => (w.tested = [3]))!, /tested/);
});

test("lines that a person could not draw are refused", () => {
  const lines = (...pairs: string[][]) => {
    const w = structuredClone(START);
    w.flow.lines = pairs.map(([from, to]) => ({ from, to }));
    return problem(w);
  };
  assert.match(lines(["action-1", "condition-1"])!, /Line 1: nothing can follow an action/);
  assert.match(lines(["condition-1", "event-1"])!, /nothing can lead to an event/);
  assert.match(lines(["condition-1", "condition-1"])!, /loop/);
  assert.match(lines(["event-1", "nowhere"])!, /does not exist/);
  assert.match(lines(["event-1", "action-1"], ["event-1", "action-1"])!, /Line 2: these two are already connected/);
});

test("the dropped metric event cannot be chosen any more, and a workflow that has it still opens", () => {
  const all = Object.keys(EVENTS);
  assert.deepEqual(NEW_BOXES[0].options.map((o) => o.body.kind === "event" && o.body.event), all.filter((e) => e !== "metric"));
  assert.ok(!NEW_BOXES.some((g) => g.options.some((o) => o.name === EVENTS.metric.name)));
  assert.deepEqual(eventsOffered("late"), all.filter((e) => e !== "metric"));
  // Its own box still names it.
  assert.deepEqual(eventsOffered("metric"), all);

  const { workflow } = read(OLD) as { workflow: Workflow };
  const [box] = workflow.flow.boxes;
  assert.deepEqual(box, JSON.parse(OLD).flow.boxes[0]);
  const offer = { boxes: { "event:metric": "missing" as const }, sectors: [], details: false };
  assert.equal(lacks(box, offer), "Metric stopped being reported");
  assert.match(missing(workflow.flow, offer)[0].text, /has no real data yet: Metric stopped being reported/);
});

test("what an insider box asks for is saved, and left out when it asks for nothing", () => {
  const saved = (more: object) => {
    const w = structuredClone(START) as any;
    w.flow.boxes[0] = { id: "event-1", kind: "event", event: "insider", ...more };
    const found = read(w);
    return "problem" in found ? found.problem : found.workflow.flow.boxes[0];
  };
  const all = { side: "bought", least: 100.5, role: "officer", planned: false };
  assert.deepEqual(saved(all), { id: "event-1", kind: "event", event: "insider", ...all });
  // One from before these existed is the same box, with the same mark.
  assert.equal(JSON.stringify(saved({ side: "bought" })), '{"id":"event-1","kind":"event","event":"insider","side":"bought"}');
  assert.match(saved({ least: 0 }) as string, /amount is not between 1 and 1000000/);
  assert.match(saved({ role: "janitor" }) as string, /insider is not one of/);
  assert.match(saved({ planned: true }) as string, /planned trades can only be left out/);
});

test("a file of every earlier format opens, with the same flow and marks", () => {
  for (let schema = 1; schema <= SCHEMA; schema++) {
    const reading = read({ ...START, schema, tested: ["a"] });
    assert.deepEqual("workflow" in reading && reading.workflow, { ...START, tested: ["a"] }, `format ${schema}`);
  }
  for (const schema of [0, 1.5, "3", null]) assert.match(problem({ ...START, schema })!, /format number/);
});

test("a file of a newer version is told apart", () => {
  assert.deepEqual(read({ schema: SCHEMA + 1, anything: true }), { problem: "It was saved by a newer version of Falcon", newer: true });
});

const STARTED = "falcon.workflows.started";
const keysOf = (storage: Storage | null) => loadAll(storage).entries.map((e) => e.key);
/** What the page once put into a new browser, with everything in `more` changed. */
const ready = (more: Record<string, object> = {}) => Object.fromEntries(EXAMPLES.map((w) => [keyOf(w.id), JSON.stringify({ ...w, ...more[w.id] })]));

test("a new visitor finds nothing, today and after everything is deleted", () => {
  const storage = memory();
  assert.deepEqual(loadAll(storage), { entries: [], trouble: null });
  save(storage, { ...START, id: "w-1" });
  assert.deepEqual(keysOf(storage), [keyOf("w-1")]);
  storage.removeItem(keyOf("w-1"));
  assert.deepEqual(keysOf(storage), []);
  // As after clearing the browser's data.
  storage.items.clear();
  assert.deepEqual(keysOf(storage), []);
});

test("ready workflows that nobody has touched go, also those that were only opened", () => {
  assert.deepEqual(EXAMPLES.map((w) => [w.name, markOf(w.flow)]), EXAMPLES.map((w) => [READY[w.id].name, READY[w.id].mark]));
  assert.deepEqual(keysOf(memory({ [STARTED]: "2", ...ready() })), []);
  // Opening one gives its boxes a place and counts it as tested.
  const opened = Object.fromEntries(EXAMPLES.map((w) => [w.id, { flow: arrange(w.flow), tested: [markOf(w.flow)] }]));
  const storage = memory({ [STARTED]: "2", ...ready(opened) });
  assert.deepEqual(keysOf(storage), []);
  assert.deepEqual([...storage.items.keys()], [STARTED]);
  // As every earlier format saved them.
  for (let schema = 2; schema <= SCHEMA; schema++) assert.deepEqual(keysOf(memory({ [STARTED]: "2", ...ready(Object.fromEntries(EXAMPLES.map((w) => [w.id, { schema }]))) })), []);
});

test("a ready workflow that somebody has worked with stays, down to the character", () => {
  const { id, flow } = START;
  const mark = markOf(flow);
  const changes: Record<string, object> = {
    renamed: { name: "Mine" },
    "turned on": { on: true, ran: RESULTS, tested: [mark] },
    "turned on once": { ran: RESULTS, tested: [mark] },
    "a version more": { version: 2, history: [{ version: 1, flow, results: RESULTS, until: "2026-12-26T12:00:00.000Z" }] },
    "a value changed": { flow: { ...flow, boxes: flow.boxes.map((b) => (b.id === "action-1" ? { ...b, days: 21 } : b)) } },
    "changed and changed back": { tested: [mark, "another"] },
    "a note added": { flow: { ...flow, boxes: [...flow.boxes, { id: "note-1", kind: "note", text: "" }] } },
    "cannot be read": { flow: null },
    "from a newer version": { schema: SCHEMA + 1 },
  };
  for (const [what, change] of Object.entries(changes)) {
    const items: Record<string, string> = { [STARTED]: "2", ...ready({ [id]: change }) };
    const storage = memory(items);
    assert.deepEqual(keysOf(storage), [keyOf(id)], what);
    assert.equal(storage.items.get(keyOf(id)), items[keyOf(id)], what);
  }
});

test("own workflows stay, also copies of ready ones, and it is looked at only once", () => {
  const own = { ...START, id: "w-1", name: START.name };
  const storage = memory({ [STARTED]: "2", ...ready(), [keyOf("w-1")]: JSON.stringify(own), [keyOf("w-old")]: OLD });
  assert.deepEqual(keysOf(storage), [keyOf("w-1"), keyOf("w-old")]);
  // One that was kept and is later made equal to the ready one again is no longer the page's.
  save(storage, START);
  assert.deepEqual(keysOf(storage), [keyOf(START.id), keyOf("w-1"), keyOf("w-old")]);
});

test("the very first ready workflows go in the same way", () => {
  const at = (id: string, more: object = {}) => {
    const flows: Record<string, Flow> = {
      "example-insiders": { boxes: [{ id: "event-1", kind: "event", event: "insider", side: "bought" }, { id: "condition-1", kind: "condition", join: "and", rules: [{ rule: "move", way: "fell", percent: 10, days: 20 }] }, { id: "action-1", kind: "action", do: "buy", size: 5, days: 40, lossLimit: null }, { id: "action-2", kind: "action", do: "notify" }], lines: [{ from: "event-1", to: "condition-1" }, { from: "condition-1", to: "action-1" }, { from: "event-1", to: "action-2" }] },
      "example-metrics": (JSON.parse(OLD) as Workflow).flow,
    };
    return JSON.stringify({ ...newWorkflow(id, READY[id].name, flows[id]), schema: 1, ...more });
  };
  const [metrics, insiders] = [keyOf("example-metrics"), keyOf("example-insiders")];
  const keys = (items: Record<string, string>) => keysOf(memory({ [STARTED]: "1", ...items }));
  assert.deepEqual(keys({ [metrics]: at("example-metrics"), [insiders]: at("example-insiders") }), []);
  assert.deepEqual(keys({ [metrics]: at("example-metrics", { name: "Mine" }), [insiders]: at("example-insiders") }), [metrics]);
  assert.deepEqual(keys({ [metrics]: at("example-metrics", { on: true, ran: RESULTS }) }), [metrics]);
});

test("an unreadable file is reported and kept as it is", () => {
  const storage = memory({ [keyOf("broken")]: "{oops", [keyOf("new")]: '{"schema":9}', [keyOf("moved")]: JSON.stringify(START), other: "not ours" });
  const { entries } = loadAll(storage);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.flatMap((e) => ("problem" in e ? [[e.key, !!e.newer]] : [])), [[keyOf("broken"), false], [keyOf("moved"), false], [keyOf("new"), true]]);
  assert.equal(storage.items.get(keyOf("broken")), "{oops");
  assert.equal(storage.items.get(keyOf("new")), '{"schema":9}');
});

test("one that is on without being valid is read as off", () => {
  const w: Workflow = { ...START, id: "x", on: true, flow: { boxes: [], lines: [] } };
  const [entry] = loadAll(memory({ "falcon.workflows.started": "2", [keyOf("x")]: JSON.stringify(w) })).entries;
  assert.equal("workflow" in entry && entry.workflow.on, false);
});

test("a full or forbidden storage is reported, and what is saved is still shown", () => {
  const failing = (name: string) => ({ ...memory(), setItem: () => { throw Object.assign(new Error(), { name }); } });
  assert.equal(save(failing("QuotaExceededError"), START), "full");
  assert.equal(save(failing("SecurityError"), START), "blocked");
  assert.equal(save(null, START), "blocked");
  assert.equal(save(memory(), START), null);
  assert.deepEqual(loadAll(null), { entries: [], trouble: "blocked" });
  const forbidden = { ...memory(), getItem: () => { throw new Error(); } };
  assert.deepEqual(loadAll(forbidden), { entries: [], trouble: "blocked" });
  const own = { ...START, id: "w-1" };
  const full = { ...memory({ [keyOf("w-1")]: JSON.stringify(own) }), length: 1, setItem: failing("QuotaExceededError").setItem };
  assert.deepEqual(loadAll(full), { entries: [{ key: keyOf("w-1"), workflow: own }], trouble: null });
});

/** As the second format saved it: a close and "already in portfolio" that name no kind of position. */
const SECOND =
  '{"schema":2,"id":"w-second","name":"Second","on":false,"version":1,"ran":null,"flow":{"boxes":[{"id":"e","kind":"event","event":"jump","percent":10,"way":"fell"},{"id":"c","kind":"condition","join":"and","rules":[{"rule":"held","is":true}]},{"id":"x","kind":"action","do":"close"}],"lines":[{"from":"e","to":"c"},{"from":"c","to":"x"}]},"history":[],"tested":["9riqye-u2tos4"]}';

test("without a choice of positions a saved box means any, and nothing about it changes", () => {
  const { workflow } = read(SECOND) as { workflow: Workflow };
  assert.deepEqual({ ...workflow, schema: 2 }, JSON.parse(SECOND));
  // The mark is the one the version that wrote it made.
  assert.equal(markOf(workflow.flow), workflow.tested[0]);
  const { flow } = workflow;
  const [e, c, x] = flow.boxes;
  for (const of of ["bought", "shorted"] as const) {
    const chosen: Workflow = { ...workflow, flow: { ...flow, boxes: [e, { ...c, rules: [{ rule: "held", is: true, of }] } as typeof c, { ...x, of } as typeof x] } };
    assert.deepEqual(read(chosen), { workflow: chosen });
    assert.notEqual(markOf(chosen.flow), markOf(flow));
  }
  for (const of of ["any", "long", null, 1]) {
    assert.match(problem({ ...workflow, flow: { ...flow, boxes: [e, c, { ...x, of }] } })!, /kind of position/);
    assert.match(problem({ ...workflow, flow: { ...flow, boxes: [e, { ...c, rules: [{ rule: "held", is: true, of }] }, x] } })!, /kind of position/);
  }
});

test("the server reads only a flow, as strictly as a saved file, and of a sensible size", () => {
  const ask = (flow: unknown) => readQuestion(JSON.stringify({ flow }));
  const { flow } = START;
  assert.deepEqual(ask(flow), { flow });
  const refused = (value: ReturnType<typeof readQuestion>, why: RegExp) => assert.match("problem" in value ? value.problem : "accepted", why);
  refused(readQuestion("{"), /JSON/);
  for (const text of ["null", "1", "[]", "{}", '{"flow":null}', '{"flow":{"boxes":{},"lines":[]}}']) assert.ok("problem" in readQuestion(text), text);
  const notify = (i: number) => ({ id: `n${i}`, kind: "action", do: "notify" });
  refused(ask({ boxes: Array.from({ length: 61 }, (_, i) => notify(i)), lines: [] }), /more than 60 boxes/);
  refused(ask({ boxes: [], lines: Array.from({ length: 201 }, () => ({ from: "a", to: "b" })) }), /200 lines/);
  refused(ask({ boxes: [{ id: "c", kind: "condition", join: "or", rules: Array.from({ length: 21 }, () => ({ rule: "held", is: true })) }], lines: [] }), /20 rules/);
  refused(ask({ boxes: [{ id: "a", kind: "action", do: "buy", size: 6, days: 20, lossLimit: null }], lines: [] }), /size/);
  refused(ask({ boxes: [{ id: "a", kind: "action", do: "close", of: "all" }], lines: [] }), /kind of position/);
  refused(ask({ boxes: [{ id: "e", kind: "event", event: "__proto__" }], lines: [] }), /event/);
});

test("the server takes a request only from the app's own pages, and not a long one", async () => {
  const from = (origin: string | null, host: string | null) => fromApp(new Headers(origin === null ? {} : { origin }), host);
  assert.ok(from("https://app.getfalcon.co", "app.getfalcon.co"));
  assert.ok(from("http://app.localhost:3000", "app.localhost:3000"));
  for (const [origin, host] of [[null, "app.getfalcon.co"], ["null", "app.getfalcon.co"], ["https://getfalcon.co", "app.getfalcon.co"], ["http://app.getfalcon.co", "app.getfalcon.co"], ["https://app.getfalcon.co.evil.example", "app.getfalcon.co"], ["https://evil.example", "evil.example"], ["http://app.localhost:3001", "app.localhost:3000"], ["https://app.getfalcon.co", null]]) assert.equal(from(origin, host), false, `${origin} ${host}`);
  const body = (text: string) => readBody(new Request("http://x", { method: "POST", body: text }));
  assert.equal(await body("x".repeat(MOST_BYTES)), "x".repeat(MOST_BYTES));
  assert.equal(await body("x".repeat(MOST_BYTES + 1)), null);
});

test("one person has only so many counts at once, and others are not held up", async () => {
  const ends: (() => void)[] = [];
  const work = () => new Promise<string>((resolve) => ends.push(() => resolve("done")));
  const busy = Array.from({ length: AT_ONCE }, () => inLine("a", work));
  assert.equal(await inLine("a", work), null);
  const other = inLine("b", work);
  assert.equal(ends.length, AT_ONCE + 1);
  ends.forEach((end) => end());
  assert.deepEqual(await Promise.all([...busy, other]), Array(AT_ONCE + 1).fill("done"));
  // Everybody together has a limit too.
  const many = Array.from({ length: ALL_AT_ONCE }, (_, i) => inLine(`p${i}`, work));
  assert.equal(await inLine("one more", work), null);
  ends.forEach((end) => end());
  assert.deepEqual(await Promise.all(many), Array(ALL_AT_ONCE).fill("done"));
  // One that fails makes room as well.
  for (let i = 0; i <= AT_ONCE; i++) await assert.rejects(inLine("a", () => Promise.reject(new Error("no"))));
});
