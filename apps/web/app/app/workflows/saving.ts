/** What the browser and the server say to each other about saved workflows, and what both know of them. */
import type { Run } from "./evidence";
import { cannotConnect } from "./flow";
import { readWorkflow, type Period, type Workflow } from "./model";

/** As the account has it. `revision` grows by one with every save: a save names the one it was made from. */
export type Saved = { workflow: Workflow; revision: number };
export type Unreadable = { id: string; problem: string; newer?: boolean };
/** One of the account's rows, or why it cannot be read. */
export type SavedEntry = ({ id: string } & Saved) | Unreadable;
/** All workflows of the account `user`, as they were at the server's time `at`. */
export type Loaded = { user: string; at: number; entries: SavedEntry[] };

/** Workflows for a user. The database refuses more (supabase/migrations), and so it does with one over 200 KB. */
export const ROOM = 50;
/** Such an id is saved. One from a file written elsewhere may look different. */
export const isId = (id: string) => /^[A-Za-z0-9._-]{1,64}$/.test(id);

/** Why the server does not take one: no room left, too large, turned on too often, or not a workflow. */
export type Refusal = "many" | "long" | "often" | "wrong";

export type Request =
  | { do: "create"; workflow: Workflow }
  | { do: "save"; workflow: Workflow; base: number }
  | { do: "delete"; id: string }
  /** What the page has just shown of a time on. `asked`: the last day that had been shown before, which `then` is about. */
  | { do: "shown"; id: string; since: string; asked?: string; run: Pick<Run, "seen" | "then" | "done"> };
/** `newer`: the account has another one by now, and this one was not saved. Null: it has none. */
export type Reply = { saved: Saved } | { newer: Saved | null } | { problem: Refusal } | { ok: true };

/**
 * A workflow as text without what the account decides itself: the times it was on, and the end of earlier versions. Two
 * with the same text are the same work, and saving one over the other would change nothing.
 */
export function workText(w: Workflow): string {
  const reading = readWorkflow(JSON.stringify(w), cannotConnect);
  const { followed: _, history, ...rest } = "workflow" in reading ? reading.workflow : w;
  return JSON.stringify({ ...rest, history: history.map(({ version, flow, results }) => ({ version, flow, results })) });
}

/**
 * A workflow with the moments the account has for it, by version. Those made in the browser are only guesses and are never
 * shown: until a save has arrived, it was not turned on.
 */
export function confirmed(w: Workflow, saved: Workflow | null): Workflow {
  const times = new Map<number, Period[] | undefined>(saved ? [...saved.history, saved].map((v) => [v.version, v.followed]) : []);
  const ends = new Map(saved?.history.map((v) => [v.version, v.until]));
  const of = <T extends { version: number; followed?: Period[] }>({ followed: _, ...version }: T) => {
    const followed = times.get(version.version);
    return { ...version, ...(followed && { followed }) };
  };
  return { ...of(w), history: w.history.map((h) => ({ ...of(h), until: ends.get(h.version) ?? h.until })) } as Workflow;
}
