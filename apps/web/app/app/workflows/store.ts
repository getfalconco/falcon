/**
 * Workflows in this browser: one entry of localStorage for each, holding its JSON (model.ts). An entry that cannot be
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

/** Why nothing is saved: the browser forbids it, or has no room left. */
export type Trouble = "blocked" | "full";
export const TROUBLES: Record<Trouble, string> = {
  blocked: "This browser does not allow saving. Changes are lost when you leave this page.",
  full: "This browser has no room left. The last changes are not saved and are lost when you leave this page.",
};

export function save(storage: Storage | null, w: Workflow): Trouble | null {
  if (!storage) return "blocked";
  try {
    storage.setItem(keyOf(w.id), JSON.stringify(w));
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

export const load = (storage: Storage, key: string): Entry | null => {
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

/** Null when the browser forbids it: some then throw at the very mention of localStorage. */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
