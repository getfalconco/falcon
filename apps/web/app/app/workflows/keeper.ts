/**
 * Keeps the workflows of the page and the account the same. Every change goes into this browser's storage first and then
 * to the server, so it is not lost when there is no internet or the page is left. A change is one step for each workflow
 * at a time and in order, and names the revision it was made from: the server refuses it when there is a newer one.
 *
 * Nothing here says when a workflow was turned on. That comes back with the answer to a save.
 */
import { savedNow } from "../saved-now";
import type { Run } from "./evidence";
import { withShown } from "./follow";
import { NAME_LENGTH, newWorkflow, type Workflow } from "./model";
import { timeNow } from "./runs";
import { confirmed, workText, type Loaded, type Refusal, type Reply, type Request, type Saved, type Unreadable } from "./saving";
import { draftsOf, dropDraft, keepDraft, type Storage, type Trouble } from "./store";

/** Why a change is not in the account. `newer`: another place saved a later one. `gone`: it was deleted there. */
export type Unsaved = "offline" | "signed-out" | "newer" | "gone" | Refusal;

/** Thrown by `ask` when there is no answer. */
export class NotSaved extends Error {
  constructor(readonly why: "offline" | "signed-out") {
    super(why);
  }
}

export type Ask = (request: Request, user: string) => Promise<Reply & { at: number }>;

/** A request that may outlive its page can be this long. */
const OUTLIVES = 60_000;
const WAIT = 20_000;

/** Asks the server. Whatever is no answer of the route counts as no connection, and is tried again. The other pages show what the workflows did: they hear of it. */
export const askServer: Ask = (request, user) => (request.do === "shown" ? send(request, user) : savedNow(() => send(request, user)));

const send: Ask = async (request, user) => {
  const body = JSON.stringify({ ...request, user });
  const post = (keepalive: boolean) => fetch("/workflows/save", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive, signal: AbortSignal.timeout(WAIT) });
  // The browser refuses the first way when several of them are long together.
  const response = await (new Blob([body]).size < OUTLIVES ? post(true).catch(() => post(false)) : post(false)).catch(() => null);
  if (response?.status === 401) throw new NotSaved("signed-out");
  const reply = response?.ok ? await response.json().catch(() => null) : null;
  if (!reply) throw new NotSaved("offline");
  return reply;
};

/** All of them anew, or null when there is no answer. */
export async function loadAgain(): Promise<Loaded | null> {
  const response = await fetch("/workflows/save", { signal: AbortSignal.timeout(WAIT) }).catch(() => null);
  return response?.ok && !response.redirected ? response.json().catch(() => null) : null;
}

type Item = {
  /** The latest that is known of the account's. Null: it has none yet. */
  saved: Saved | null;
  /** What the page has and the account does not. */
  draft: Workflow | null;
  /** The revision that the page's one was made from, 0 for a new one, and what it was, where that is known. */
  base: number;
  from: Workflow | null;
  why: Unsaved | null;
  newer: Saved | null;
  sending: boolean;
  timer?: ReturnType<typeof setTimeout>;
  tries: number;
  /** Something is being changed that is no draft yet. */
  busy: boolean;
  /** Texts of drafts that were on their way: found in the account they are no change by somebody else. */
  ours: string[];
  /** Counts the changes that came from elsewhere, for the editor to take over. */
  outside: number;
  lost: Trouble | null;
};

export type View = { id: string; workflow: Workflow; saved: Workflow | null; why: Unsaved | null; /** This browser cannot even keep the change. */ lost: Trouble | null; outside: number };
export type Shown = View | Unreadable;

/** Nothing typed for so long: it is saved. */
const SOON = 500;
const AGAIN = [3_000, 10_000, 30_000, 60_000];
const KEPT = 20;

export class Keeper {
  private readonly items = new Map<string, Item>();
  private unreadable: Unreadable[] = [];
  private readonly heard = new Set<() => void>();
  private storage: Storage | null = null;
  private channel: BroadcastChannel | null = null;
  /** The server's time of the latest answer. An older one says nothing new. */
  private at = 0;
  private views: Shown[] | null = null;
  private turn = 0;
  /** What this browser had kept has been looked at. */
  started = false;
  /** The account could not be read. */
  failed = false;

  constructor(
    readonly user: string,
    private readonly ask: Ask = askServer,
  ) {}

  /* For React */

  readonly subscribe = (listener: () => void) => {
    this.heard.add(listener);
    return () => void this.heard.delete(listener);
  };
  readonly now = () => this.turn;
  private tell() {
    this.turn++;
    this.views = null;
    for (const listener of this.heard) listener();
  }

  /** Every workflow by id, which is the order they were made in. */
  all(): Shown[] {
    return (this.views ??= [
      ...[...this.items].map(([id, { draft, saved, why, lost, outside }]): View => ({ id, workflow: confirmed((draft ?? saved?.workflow)!, saved?.workflow ?? null), saved: saved?.workflow ?? null, why: draft ? why : null, lost, outside })),
      ...this.unreadable,
    ].sort((a, b) => a.id.localeCompare(b.id, "en")));
  }
  of(id: string): Shown | undefined {
    return this.all().find((v) => v.id === id);
  }
  /** Sorts after every one made before. */
  newId(): string {
    let at = Date.now();
    while (this.items.has(`w-${at.toString(36)}`)) at++;
    return `w-${at.toString(36)}`;
  }

  /* From the account */

  /** All of the account's, or null when it could not be read. Unsaved changes stay, on the revision they were made from. */
  take(loaded: Loaded | null) {
    if (!loaded) {
      this.failed = this.at === 0;
      return this.tell();
    }
    if (loaded.at < this.at || loaded.user !== this.user) return;
    this.at = loaded.at;
    this.failed = false;
    this.unreadable = loaded.entries.filter((e): e is Unreadable => "problem" in e);
    const there = new Set(loaded.entries.map((e) => e.id));
    for (const [id, item] of this.items) if (!there.has(id) && !item.draft && !item.busy) this.items.delete(id);
    for (const entry of loaded.entries) if ("workflow" in entry) this.know(entry.id, { workflow: entry.workflow, revision: entry.revision });
    this.tell();
  }

  private know(id: string, saved: Saved) {
    const item = this.items.get(id);
    if (!item) return void this.items.set(id, { saved, draft: null, base: saved.revision, from: saved.workflow, why: null, newer: null, sending: false, tries: 0, busy: false, ours: [], outside: 0, lost: null });
    if (item.saved && saved.revision < item.saved.revision) return;
    item.saved = saved;
    if (item.draft || item.busy || item.base === saved.revision) return;
    Object.assign(item, { base: saved.revision, from: saved.workflow, outside: item.outside + 1 });
  }

  /** Looks at what this browser had kept, and from now on tells other tabs of the same browser and hears from them. */
  start(storage: Storage | null, channel: BroadcastChannel | null = null) {
    if (this.started) return;
    this.started = true;
    this.storage = storage;
    for (const { workflow, base } of draftsOf(storage, this.user)) this.hear(workflow, base);
    this.channel = channel;
    if (channel) {
      channel.onmessage = ({ data }: MessageEvent<Told>) => {
        if (data.user !== this.user) return;
        if ("gone" in data) this.items.delete(data.gone);
        else {
          if (data.saved) {
            const item = this.items.get(data.id);
            // The other tab saved the very draft it had told about.
            if (item?.draft && !item.sending && workText(item.draft) === workText(data.saved.workflow)) item.draft = null;
            this.know(data.id, data.saved);
          }
          if (data.draft) this.hear(data.draft, data.base);
        }
        this.tell();
      };
    }
    this.tell();
    this.retry();
  }

  /** A change made elsewhere in this browser: in another tab, or before the page was left. */
  private hear(workflow: Workflow, base: number) {
    const item = this.items.get(workflow.id) ?? this.empty(workflow.id);
    if (item.saved?.revision === base) item.from = item.saved.workflow;
    else if (item.base !== base) item.from = null;
    Object.assign(item, { draft: workflow, base, why: null, outside: item.outside + 1 });
    this.remember(item, workflow);
  }

  private empty(id: string): Item {
    const item: Item = { saved: null, draft: null, base: 0, from: null, why: null, newer: null, sending: false, tries: 0, busy: false, ours: [], outside: 0, lost: null };
    this.items.set(id, item);
    return item;
  }
  private remember(item: Item, w: Workflow) {
    const text = workText(w);
    if (!item.ours.includes(text)) item.ours = [...item.ours, text].slice(-KEPT);
  }
  private post(told: Untold) {
    this.channel?.postMessage({ user: this.user, ...told } satisfies Told);
  }

  /* From the page */

  /** Something about it is being changed that `change` has not been told yet. */
  hold(id: string, busy: boolean) {
    const item = this.items.get(id);
    if (!item) return;
    item.busy = busy;
    if (!busy && item.saved && !item.draft && item.base !== item.saved.revision) {
      this.know(id, item.saved);
      this.tell();
    }
  }

  /** The page's workflow is this one now. The same work as before is no change. */
  change(w: Workflow) {
    const item = this.items.get(w.id) ?? this.empty(w.id);
    const last = item.draft ?? item.saved?.workflow;
    if (last && workText(last) === workText(w)) return;
    item.draft = w;
    item.busy = false;
    item.lost = keepDraft(this.storage, this.user, { workflow: w, base: item.base });
    // Another place has a newer one: nothing is sent until somebody has chosen.
    if (item.why !== "newer" && item.why !== "gone") {
      item.why = item.why === "offline" || item.why === "signed-out" ? item.why : null;
      this.later(w.id, item, !last || last.on !== w.on ? 0 : SOON);
    }
    this.post({ id: w.id, saved: null, draft: w, base: item.base });
    this.tell();
  }

  private later(id: string, item: Item, ms: number) {
    clearTimeout(item.timer);
    item.timer = setTimeout(() => void this.send(id), ms);
  }

  private async send(id: string): Promise<void> {
    const item = this.items.get(id);
    if (!item?.draft || item.sending || item.why === "newer" || item.why === "gone") return;
    clearTimeout(item.timer);
    const workflow = item.draft;
    this.remember(item, workflow);
    item.sending = true;
    let reply: Reply & { at: number };
    try {
      reply = await this.ask(item.base === 0 ? { do: "create", workflow } : { do: "save", workflow, base: item.base }, this.user);
    } catch (e) {
      item.sending = false;
      item.why = e instanceof NotSaved ? e.why : "offline";
      if (item.why === "offline") this.later(id, item, AGAIN[Math.min(item.tries++, AGAIN.length - 1)]);
      return this.tell();
    }
    item.sending = false;
    item.tries = 0;
    // Deleted here meanwhile.
    if (this.items.get(id) !== item) return;
    if ("saved" in reply) this.settle(id, item, reply.saved, reply.at, workText(workflow));
    else if ("newer" in reply) this.differ(id, item, reply.newer);
    else if ("problem" in reply) item.why = reply.problem;
    this.tell();
  }

  private settle(id: string, item: Item, saved: Saved, at: number, sent: string) {
    this.at = Math.max(this.at, at);
    Object.assign(item, { saved, base: saved.revision, from: saved.workflow, why: null });
    // Changed again since it was sent: that is the next one, made from this one.
    if (item.draft && workText(item.draft) !== sent) {
      item.lost = keepDraft(this.storage, this.user, { workflow: item.draft, base: item.base });
      this.later(id, item, 0);
    } else {
      item.draft = null;
      item.lost = null;
      dropDraft(this.storage, this.user, id);
    }
    this.post({ id, saved, draft: item.draft, base: item.base });
  }

  private differ(id: string, item: Item, newer: Saved | null) {
    const { from } = item;
    // An earlier save of this page whose answer never came, or one that only noted which flows were seen.
    const own = newer && item.ours.includes(workText(newer.workflow));
    if (newer && item.draft && (own || (from && workText({ ...newer.workflow, tested: [] }) === workText({ ...from, tested: [] })))) {
      const draft = own ? item.draft : { ...item.draft, tested: [...new Set([...newer.workflow.tested, ...item.draft.tested])] };
      Object.assign(item, { saved: newer, base: newer.revision, from: newer.workflow, draft });
      return this.later(id, item, 0);
    }
    item.newer = newer;
    item.why = newer ? "newer" : "gone";
  }

  /** Whatever is not saved is tried again: the connection is back, or somebody came back to the page. */
  retry() {
    for (const [id, item] of this.items) {
      if (!item.draft || item.why === "newer" || item.why === "gone") continue;
      item.tries = 0;
      void this.send(id);
    }
  }

  /* Another place has a newer one */

  /** The change made here is given up for what the account has. */
  openNewer(id: string) {
    const item = this.items.get(id);
    if (!item) return;
    dropDraft(this.storage, this.user, id);
    if (item.newer) Object.assign(item, { saved: item.newer, base: item.newer.revision, from: item.newer.workflow, draft: null, newer: null, why: null, lost: null, outside: item.outside + 1 });
    else this.items.delete(id);
    this.tell();
  }
  /** The change made here becomes a workflow of its own, which is off. Its id. */
  keepCopy(id: string): string {
    const { draft } = this.items.get(id)!;
    const copy = newWorkflow(this.newId(), `Copy of ${draft!.name}`.slice(0, NAME_LENGTH), draft!.flow);
    this.change(copy);
    // Kept in this browser or in the account by now. Only then the change may go.
    if (!this.items.get(copy.id)!.lost) this.openNewer(id);
    return copy.id;
  }

  /* The rest */

  /** Throws NotSaved when the server did not answer, and then nothing is deleted. */
  async remove(id: string) {
    const item = this.items.get(id);
    if (!item || item.base > 0 || item.ours.length > 0) this.at = Math.max(this.at, (await this.ask({ do: "delete", id }, this.user)).at);
    clearTimeout(item?.timer);
    this.items.delete(id);
    this.unreadable = this.unreadable.filter((e) => e.id !== id);
    dropDraft(this.storage, this.user, id);
    this.post({ gone: id });
    this.tell();
    // There is room for one that found none.
    this.retry();
  }

  /** What the page has just shown of a time on. No change to the workflow: nothing waits for it, and it is counted anew next time. */
  showed(id: string, since: string, run: Pick<Run, "seen" | "then" | "done">) {
    const item = this.items.get(id);
    if (!item?.saved) return;
    const { workflow } = item.saved;
    const next = withShown(workflow, since, run, timeNow());
    if (next === workflow) return;
    const asked = [...workflow.history, workflow].flatMap((v) => v.followed ?? []).find((p) => p.since === since)?.seen?.through;
    item.saved = { ...item.saved, workflow: next };
    this.tell();
    const { seen, then, done } = run;
    void this.ask({ do: "shown", id, since, asked, run: { seen, then, done } }, this.user).catch(() => {});
  }

  /**
   * Takes a workflow from before there were accounts into this one. What the account has now, or why it does not take it.
   * Throws NotSaved without an answer.
   */
  async move(workflow: Workflow): Promise<Saved | Refusal> {
    let next = workflow;
    for (;;) {
      const reply = await this.ask({ do: "create", workflow: next }, this.user);
      if ("problem" in reply) return reply.problem;
      if ("saved" in reply) {
        this.know(next.id, reply.saved);
        this.at = Math.max(this.at, reply.at);
        this.post({ id: next.id, saved: reply.saved, draft: null, base: reply.saved.revision });
        this.tell();
        return reply.saved;
      }
      // Another one has this id.
      next = { ...workflow, id: this.newId() };
    }
  }

  /** The page is being left: what waits is sent now. */
  leave() {
    for (const [id, item] of this.items) if (item.draft && !item.why) void this.send(id);
  }
}

type Untold = { id: string; saved: Saved | null; draft: Workflow | null; base: number } | { gone: string };
type Told = { user: string } & Untold;

let kept: Keeper | null = null;
/** One for the whole visit in a browser, also when the page is left and opened again. On the server one for each request. */
export function keeperFor(user: string, loaded: Loaded | null): Keeper {
  const keeper = kept?.user === user ? kept : new Keeper(user);
  if (typeof window !== "undefined") kept = keeper;
  keeper.take(loaded);
  return keeper;
}
