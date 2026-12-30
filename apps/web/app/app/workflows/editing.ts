import { createContext, useContext } from "react";
import type { Run, Way } from "./evidence";
import type { Body, Flow } from "./model";

/** One past event on its way through the flow: the first `shown` of its boxes are lit so far. */
export type Replay = { way: Way; shown: number };

/** What every box needs from the editor around it. */
export type Editing = {
  flow: Flow;
  names: Record<string, string>;
  /** The latest run. While a newer one is on its way, `counting` is true and these are the numbers before the change. */
  run: Run | null;
  counting: boolean;
  /** Boxes nothing can be counted for, and whether that is for themselves or for a box before them. */
  without: Map<string, "here" | "before">;
  replay: Replay | null;
  /** What the lines follow: the replayed event, and without a replay the newest one, all the way. */
  trail: Replay | null;
  /** The id of the button whose menu is open. */
  openFrom: string | undefined;
  /** `field` names what is being typed in, so that undo takes a whole number back and not a digit. */
  onBody: (id: string, body: Body, field: string) => void;
};

const Context = createContext<Editing | null>(null);
export const EditingProvider = Context.Provider;
export const useEditing = () => useContext(Context)!;

/** How a box looks during a replay: its event has come here, has not come yet, or never will. */
export function lightOf(replay: Replay | null, id: string): "passed" | "stopped" | "waiting" | "missed" | undefined {
  if (!replay) return undefined;
  const { steps } = replay.way;
  const at = steps.findIndex((s) => s.box === id);
  if (at >= 0 && at < replay.shown) return steps[at].passed ? "passed" : "stopped";
  return at < 0 && replay.shown >= steps.length ? "missed" : "waiting";
}

/** `output`: of a line that leaves a split. The event went only one of its ways. */
export const lineLit = (replay: Replay | null, from: string, to: string, output?: string | null) =>
  lightOf(replay, from) === "passed" && ["passed", "stopped"].includes(lightOf(replay, to) ?? "") && (!output || replay!.way.steps.some((s) => s.box === from && s.output === output));
