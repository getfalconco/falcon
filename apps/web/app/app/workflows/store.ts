/**
 * What this browser keeps of workflows. They live in the account (saved.ts), and this is only two things: changes that are
 * not saved there yet, and workflows from before there were accounts, which are offered to be moved.
 *
 * Those older ones are one entry of localStorage for each, holding its JSON (model.ts). An entry that cannot be
 * read stays exactly as it is until the user deletes it.
 */
import { cannotConnect, markOf, missing } from "./flow";
import { readWorkflow, type Workflow } from "./model";
import { turnOff } from "./versions";

const PREFIX = "falcon.workflow.";
/** Says that the ready workflows have been taken away, which is done once. */
const STARTED = "falcon.workflows.started";
const EDITION = "3";
/** The ready workflows the page once put here, by id: their names and marks. */
export const READY: Record<string, { name: string; mark: string }> = {
  "example-metrics": { name: "Quiet metric drops", mark: "2w57ua-5bguao" },
  "example-insiders": { name: "Insider buying after a fall", mark: "8fguxq-15qqhf0" },
  "example-earnings": { name: "Hold through earnings, leave on trouble", mark: "1ig4n1c-91ld2" },
  "example-late": { name: "Short after a late filing", mark: "13odl87-7ypgdh" },
  "example-fall": { name: "Buy the largest falls", mark: "rsfiym-1albd2w" },
  "example-results": { name: "Hold after earnings, leave on trouble", mark: "lxkpmw-n5kyj2" },
};

export type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export type Entry = { key: string; workflow: Workflow } | { key: string; problem: string; newer?: boolean };

export const keyOf = (id: string) => PREFIX + id;

/** Why this browser keeps nothing: it is forbidden, or there is no room left. */
export type Trouble = "blocked" | "full";

export function put(storage: Storage | null, key: string, value: unknown): Trouble | null {
  if (!storage) return "blocked";
  try {
    storage.setItem(key, JSON.stringify(value));
    return null;
  } catch (e) {
    return e instanceof Error && /quota/i.test(e.name) ? "full" : "blocked";
  }
}

function read(key: string, raw: string): Entry {
  const reading = readWorkflow(raw, cannotConnect);
  if ("problem" in reading) return { key, ...reading };
  const { workflow } = reading;
  if (keyOf(workflow.id) !== key) return { key, problem: "Its id does not match the place it was saved in" };
  return { key, workflow: workflow.on && missing(workflow.flow).length > 0 ? turnOff(workflow, new Date().toISOString()) : workflow };
}

const load = (storage: Storage, key: string): Entry | null => {
  const raw = storage.getItem(key);
  return raw === null ? null : read(key, raw);
};

/** Whether a ready workflow is as it was put here. Only looking at it leaves no more than its own mark among the tested. */
function untouched(w: Workflow): boolean {
  const ready = READY[w.id];
  return ready !== undefined && w.name === ready.name && markOf(w.flow) === ready.mark && !w.on && !w.ran && w.version === 1 && w.history.length === 0 && w.tested.every((t) => t === ready.mark) && !w.flow.boxes.some((b) => b.kind === "note");
}

/** Everything saved here, by id, which is the order it was made in. */
export function loadAll(storage: Storage | null): { entries: Entry[]; trouble: Trouble | null } {
  if (!storage) return { entries: [], trouble: "blocked" };
  try {
    if (storage.getItem(STARTED) !== EDITION) {
      // Those that nobody has worked with go. What cannot be read could be anybody's, so it stays.
      for (const id of Object.keys(READY)) {
        const entry = load(storage, keyOf(id));
        if (entry && "workflow" in entry && untouched(entry.workflow)) storage.removeItem(keyOf(id));
      }
      try {
        storage.setItem(STARTED, EDITION);
      } catch {
        // No room even for that: it is looked at again next time.
      }
    }
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)!).filter((key) => key.startsWith(PREFIX));
    return { entries: keys.sort((a, b) => a.localeCompare(b, "en")).map((key) => load(storage, key)!), trouble: null };
  } catch {
    return { entries: [], trouble: "blocked" };
  }
}

/* Changes that are not in the account yet, by user: another one on this browser neither sees nor saves them. */

const DRAFT = "falcon.unsaved.";
const draftKey = (user: string, id: string) => `${DRAFT}${user}.${id}`;
/** `base`: the revision it was made from (saving.ts), 0 for one the account never had. */
export type Draft = { workflow: Workflow; base: number };

export const keepDraft = (storage: Storage | null, user: string, draft: Draft) => put(storage, draftKey(user, draft.workflow.id), draft);

export function dropDraft(storage: Storage | null, user: string, id: string) {
  try {
    storage?.removeItem(draftKey(user, id));
  } catch {
    // Then it is still there next time, and is found to be saved.
  }
}

/** One that cannot be read is left where it is. */
export function draftsOf(storage: Storage | null, user: string): Draft[] {
  try {
    const keys = Array.from({ length: storage?.length ?? 0 }, (_, i) => storage!.key(i)!).filter((key) => key.startsWith(draftKey(user, "")));
    return keys.sort().flatMap((key) => {
      const { base, workflow } = parsed(storage!.getItem(key));
      const reading = readWorkflow(JSON.stringify(workflow) ?? "", cannotConnect);
      return "workflow" in reading && Number.isSafeInteger(base) && draftKey(user, reading.workflow.id) === key ? [{ workflow: reading.workflow, base: base as number }] : [];
    });
  } catch {
    return [];
  }
}

function parsed(raw: string | null): Record<string, unknown> {
  try {
    return (JSON.parse(raw ?? "") as Record<string, unknown> | null) ?? {};
  } catch {
    return {};
  }
}

/* Moving the older ones. Nothing about them is changed or deleted here: that they were moved is noted beside them. */

/** Under `ids` those the account has, and `asked` once somebody has answered the question. */
const MOVED = "falcon.workflows.moved";
type Moved = { ids: string[]; asked?: true };
function moved(storage: Storage | null): Moved {
  try {
    const { ids, asked } = parsed(storage?.getItem(MOVED) ?? null);
    return { ids: Array.isArray(ids) ? ids.map(String) : [], ...(asked === true && { asked }) };
  } catch {
    return { ids: [] };
  }
}
/** That the account has this one now: it is not offered again. */
export const noteMoved = (storage: Storage | null, id: string) => put(storage, MOVED, { ...moved(storage), ids: [...new Set([...moved(storage).ids, id])] });
export const noteAsked = (storage: Storage | null) => put(storage, MOVED, { ...moved(storage), asked: true });

/** The older ones that are still only in this browser, and whether the question was answered before. */
export function leftHere(storage: Storage | null): { entries: Entry[]; asked: boolean } {
  const { ids, asked = false } = moved(storage);
  return { entries: loadAll(storage).entries.filter((e) => !ids.includes(e.key.slice(PREFIX.length))), asked };
}

/** Null when the browser forbids it: some then throw at the very mention of localStorage. */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
