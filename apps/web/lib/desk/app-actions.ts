/**
 * Falcon AI operating the app: the actions it may take (read-only navigation,
 * never deletes or trades), checked the same way on the server (the tool's
 * input) and on the client (the stream's `action`, and again from storage),
 * and the snapshot of what the member is looking at that rides with each Desk
 * request. Pure: no server or browser imports, so both sides and the tests use it.
 *
 * Flow: the model calls an action tool (lib/desk/tools/falcon.ts) -> the route
 * sends the tool's done line with `action` -> the client (lab/sessions.ts run)
 * executes each new action once through the workspace (lab/app-bridge.ts) and
 * the reply shows it as a chip (lab/AppActionChip.tsx); after a reload the chip
 * is drawn again but nothing re-runs.
 */

export type AppAction =
  | { type: "open_ticker"; ticker: string }
  | { type: "open_dashboard" }
  | { type: "open_sightings" }
  | { type: "open_sighting"; cardId: string; title?: string };

export const APP_ACTION_TOOLS = ["open_ticker", "open_dashboard", "open_sighting"] as const;
export type AppActionTool = (typeof APP_ACTION_TOOLS)[number];
export const isAppActionTool = (name: string): name is AppActionTool => (APP_ACTION_TOOLS as readonly string[]).includes(name);

const TICKER = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;
const CARD_ID = /^[A-Za-z0-9:_.-]{1,160}$/;

type Input = Record<string, unknown>;
const obj = (v: unknown): Input => (v && typeof v === "object" && !Array.isArray(v) ? (v as Input) : {});

export class ActionInputError extends Error {}

/** "nvda" / "$NVDA" / "brk.b" -> "NVDA" / "BRK-B" (the graph's form); throws ActionInputError otherwise. */
export function actionTicker(v: unknown): string {
  if (typeof v !== "string") throw new ActionInputError("ticker is required (a US stock symbol such as NVDA).");
  const t = v.trim().toUpperCase().replace(/^\$/, "").replace(/[./]/g, "-");
  if (!TICKER.test(t)) throw new ActionInputError(`"${String(v).slice(0, 20)}" is not a ticker. Use the symbol, e.g. NVDA.`);
  return t;
}

/** The action an action tool's input asks for. Throws ActionInputError for a bad input. */
export function actionFromTool(name: string, input: unknown): AppAction {
  const i = obj(input);
  switch (name) {
    case "open_ticker":
      return { type: "open_ticker", ticker: actionTicker(i.ticker) };
    case "open_dashboard":
      return i.view === "sightings" ? { type: "open_sightings" } : { type: "open_dashboard" };
    case "open_sighting": {
      const id = typeof i.card_id === "string" ? i.card_id.trim() : "";
      if (!CARD_ID.test(id)) throw new ActionInputError("card_id is required: a card id from falcon_sightings.");
      const title = typeof i.title === "string" ? i.title.trim().slice(0, 60) : "";
      return { type: "open_sighting", cardId: id, ...(title ? { title } : {}) };
    }
    default:
      throw new ActionInputError(`Unknown app action "${name}".`);
  }
}

/** An action from the stream or storage, re-checked; null when it is not one this client runs. */
export function parseAppAction(v: unknown): AppAction | null {
  const a = obj(v);
  try {
    switch (a.type) {
      case "open_ticker":
        return { type: "open_ticker", ticker: actionTicker(a.ticker) };
      case "open_dashboard":
      case "open_sightings":
        return { type: a.type };
      case "open_sighting":
        return typeof a.cardId === "string" && CARD_ID.test(a.cardId)
          ? { type: "open_sighting", cardId: a.cardId, ...(typeof a.title === "string" && a.title ? { title: a.title.slice(0, 60) } : {}) }
          : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/** The chip's words: "Opened NVDA", "Opened the Dashboard". */
export function actionLabel(a: AppAction): string {
  switch (a.type) {
    case "open_ticker":
      return `Opened ${a.ticker}`;
    case "open_dashboard":
      return "Opened the Dashboard";
    case "open_sightings":
      return "Opened Sightings";
    case "open_sighting":
      return `Opened ${a.title ? `sighting: ${a.title}` : "a sighting"}`;
  }
}

/* ------------------------------------------------------------------ app context */

/** What the member is looking at when they send a Desk message (Workspace builds it; the route reads it). */
export type AppContext = {
  /** The view in focus, e.g. "Dashboard (Today)", "Ticker page for NVDA", "Falcon AI (research chat)". */
  view?: string;
  /** The other pane in split view. */
  beside?: string;
  /** Open tabs, short titles. */
  tabs?: string[];
  /** The ticker of the page in view or beside Falcon AI (ticker tab, sighting's company). */
  ticker?: string;
  /** A Sightings card open in a tab: id, title and company. */
  sighting?: { id: string; title: string; ticker?: string };
  /** The member's portfolio (tickers from imports, or the old tickers-only paper portfolio); the field keeps its old focus-list name. */
  focus?: string[];
};

const text = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n) : "");
const texts = (v: unknown, each: number, max: number) => (Array.isArray(v) ? v.map((x) => text(x, each)).filter(Boolean).slice(0, max) : []);
const tick = (v: unknown) => {
  try {
    return actionTicker(v);
  } catch {
    return "";
  }
};

/** The request's `app` field, trimmed to known keys and short strings; null when empty or not an object. */
export function cleanAppContext(v: unknown): AppContext | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const a = v as Input;
  const out: AppContext = {};
  const view = text(a.view, 80);
  if (view) out.view = view;
  const beside = text(a.beside, 80);
  if (beside) out.beside = beside;
  const tabs = texts(a.tabs, 40, 12);
  if (tabs.length) out.tabs = tabs;
  const ticker = tick(a.ticker);
  if (ticker) out.ticker = ticker;
  const s = obj(a.sighting);
  const sid = text(s.id, 160);
  if (sid && CARD_ID.test(sid)) out.sighting = { id: sid, title: text(s.title, 120), ...(tick(s.ticker) ? { ticker: tick(s.ticker) } : {}) };
  const focus = (Array.isArray(a.focus) ? a.focus : []).map(tick).filter(Boolean).slice(0, 200);
  if (focus.length) out.focus = focus;
  return Object.keys(out).length ? out : null;
}

/** The short block the model reads (after the system prompt): what is on the member's screen right now. */
export function appContextText(c: AppContext | null): string {
  if (!c) return "";
  const lines = ["What the member has open in Falcon right now (from the app; \"this stock\" or \"what I'm looking at\" means this):"];
  if (c.view) lines.push(`- In view: ${c.view}${c.beside ? ` (beside it: ${c.beside})` : ""}`);
  if (c.ticker) lines.push(`- Company on screen: ${c.ticker}`);
  if (c.sighting) lines.push(`- Sighting card open: "${c.sighting.title}"${c.sighting.ticker ? ` at ${c.sighting.ticker}` : ""} (card_id ${c.sighting.id})`);
  if (c.tabs?.length) lines.push(`- Open tabs: ${c.tabs.join(", ")}`);
  if (c.focus?.length) lines.push(`- Portfolio (tickers the member imported, or their paper portfolio's): ${c.focus.join(", ")}`);
  return lines.join("\n");
}

/** One ticker's size for Falcon AI (lib/portfolio-holdings.ts aiWeights): whole percents only, never amounts. */
export type PortfolioWeight = { ticker: string; kind: "equity" | "crypto"; weightPct: number | null; unrealisedPct: number | null };

/**
 * The block on the member's sizes, read on the server by user id (lib/portfolio-store.ts
 * portfolioForAi), never from the request: whole-percent weight and gain per ticker,
 * from live values, combined across accounts. No dollar amounts, share counts or cash.
 */
export function portfolioWeightsText(weights: readonly PortfolioWeight[], paper: boolean): string {
  const lines: string[] = [];
  if (weights.length) {
    const fmt = (w: PortfolioWeight) => {
      const name = w.kind === "crypto" ? `${w.ticker} (crypto)` : w.ticker;
      const weight = w.weightPct === null ? "no weight (other currency)" : `${w.weightPct}%`;
      const gain = w.unrealisedPct === null ? "" : `, ${w.unrealisedPct >= 0 ? "+" : ""}${w.unrealisedPct}% vs cost`;
      return `${name} ${weight}${gain}`;
    };
    lines.push(
      "The member's position sizes (from their saved holdings, read by Falcon with live prices; whole percents of the portfolio, a negative weight is a short; no amounts are given and none may be stated or guessed):",
      `- ${weights.slice(0, 200).map(fmt).join("; ")}`,
    );
  }
  if (paper) lines.push("The member has a paper portfolio: a paper account they created with a cash balance and no positions yet. It is not real money; call it their paper portfolio.");
  return lines.join("\n");
}

/** Meet Falcon's question on the Today page, still unanswered (lib/office/member.ts openMeetQuestion). */
export type MeetQuestionContext = { ticker: string; text: string };

/**
 * The block on Meet Falcon's open question, read on the server by user id: the
 * member answers it in Today's composer, which opens this chat, so their
 * message may be that answer. Empty when there is none.
 */
export function meetQuestionText(q: MeetQuestionContext | null): string {
  const ticker = q ? tick(q.ticker) : "";
  const asked = q ? text(q.text, 400).replace(/"/g, "'") : "";
  if (!ticker || !asked) return "";
  return [
    `Falcon's open question to the member on their Today page (the Meet Falcon post), not answered yet: "${asked}" (about ${ticker}).`,
    `If the member's message answers it (why they bought or hold ${ticker}), treat it as their answer: take their reason as the thesis, say one plain rule back in one sentence and ask if it is right, then call thesis_save with source "meet" once they agree (a thesis without a rule can be saved right away). Saving it shows the answer under the question on Today. Otherwise do not bring the question up.`,
  ].join("\n");
}
