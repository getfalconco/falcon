/**
 * What the empty list offers to begin with. Nothing of it is saved until somebody opens one, and then as a new workflow
 * of their own (List.tsx). They were written before they were first counted and are not changed because of what comes
 * out: they show how boxes work together, not what to trade.
 */
import type { Flow } from "./model";

export type Example = { name: string; /** What it does, never how it did. */ about: string; flow: Flow };

export const EXAMPLES: Example[] = [
  {
    name: "Buyback, more cash than debt",
    about: "One event and one condition. When a company announces a buyback and its last report had less debt than cash, it buys the stock and holds it for 20 trading days.",
    flow: {
      boxes: [
        { id: "event-1", kind: "event", event: "buyback" },
        { id: "condition-1", kind: "condition", join: "and", rules: [{ rule: "debt", is: "less", times: 1 }] },
        { id: "action-1", kind: "action", do: "buy", size: 5, days: 20, lossLimit: null },
      ],
      lines: [
        { from: "event-1", to: "condition-1" },
        { from: "condition-1", to: "action-1" },
      ],
    },
  },
  {
    name: "Impairment, two ways",
    about: "A split. When a company files an impairment, it looks at the 20 trading days before. If the price fell at least 10%, it buys the stock. If not, it shorts it. Both for up to 20 trading days.",
    flow: {
      boxes: [
        { id: "event-1", kind: "event", event: "impairment" },
        { id: "logic-1", kind: "logic", do: "split", rule: { rule: "move", way: "fell", percent: 10, days: 20 } },
        { id: "action-1", kind: "action", do: "buy", size: 5, days: 20, lossLimit: null },
        { id: "action-2", kind: "action", do: "short", size: 5, days: 20, lossLimit: 10 },
      ],
      lines: [
        { from: "event-1", to: "logic-1" },
        { from: "logic-1", to: "action-1", output: "yes" },
        { from: "logic-1", to: "action-2", output: "no" },
      ],
    },
  },
  {
    name: "Insider buying, then a wait",
    about: "Insider buying and a wait. When an officer reports buying shares for at least $100,000, it waits 5 trading days, then buys the stock and holds it for up to 40. Trades planned long before do not count.",
    flow: {
      boxes: [
        { id: "event-1", kind: "event", event: "insider", side: "bought", least: 100, role: "officer", planned: false },
        { id: "logic-1", kind: "logic", do: "wait", days: 5 },
        { id: "action-1", kind: "action", do: "buy", size: 5, days: 40, lossLimit: 15 },
      ],
      lines: [
        { from: "event-1", to: "logic-1" },
        { from: "logic-1", to: "action-1" },
      ],
    },
  },
];
