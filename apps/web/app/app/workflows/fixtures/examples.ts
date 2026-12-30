/**
 * ONLY FOR TESTS AND COMPARISONS. The three ready workflows the page once came with, for whoever counts them again.
 * Nothing the page loads may import this. They were written before they were first run on real prices, and not changed
 * after.
 */
import { newWorkflow, type Workflow } from "../model";

export const EXAMPLES: Workflow[] = [
  newWorkflow("example-late", "Short after a late filing", {
    boxes: [
      { id: "event-1", kind: "event", event: "late" },
      { id: "condition-1", kind: "condition", join: "and", rules: [{ rule: "volume", millions: 5 }, { rule: "held", is: false }] },
      { id: "action-1", kind: "action", do: "short", size: 5, days: 20, lossLimit: 10 },
    ],
    lines: [
      { from: "event-1", to: "condition-1" },
      { from: "condition-1", to: "action-1" },
    ],
  }),
  newWorkflow("example-fall", "Buy the largest falls", {
    boxes: [
      { id: "event-1", kind: "event", event: "jump", percent: 10, way: "fell" },
      { id: "condition-1", kind: "condition", join: "and", rules: [{ rule: "volume", millions: 5 }, { rule: "trend", is: "above" }] },
      { id: "logic-1", kind: "logic", do: "top", keep: 2, by: "fell", days: 1 },
      { id: "action-1", kind: "action", do: "buy", size: 5, days: 10, lossLimit: null },
    ],
    lines: [
      { from: "event-1", to: "condition-1" },
      { from: "condition-1", to: "logic-1" },
      { from: "logic-1", to: "action-1" },
    ],
  }),
  newWorkflow("example-results", "Hold after earnings, leave on trouble", {
    boxes: [
      { id: "event-1", kind: "event", event: "earnings" },
      { id: "event-2", kind: "event", event: "late" },
      { id: "event-3", kind: "event", event: "restate" },
      { id: "event-4", kind: "event", event: "impairment" },
      { id: "condition-1", kind: "condition", join: "and", rules: [{ rule: "size", is: "mid" }, { rule: "held", is: false }] },
      { id: "logic-1", kind: "logic", do: "top", keep: 2, by: "rose", days: 5 },
      { id: "action-1", kind: "action", do: "buy", size: 4, days: 30, lossLimit: 15 },
      { id: "action-2", kind: "action", do: "close" },
      { id: "action-3", kind: "action", do: "notify" },
    ],
    lines: [
      { from: "event-1", to: "condition-1" },
      { from: "condition-1", to: "logic-1" },
      { from: "logic-1", to: "action-1" },
      { from: "event-2", to: "action-2" },
      { from: "event-3", to: "action-2" },
      { from: "event-4", to: "action-2" },
      { from: "event-3", to: "action-3" },
    ],
  }),
];
