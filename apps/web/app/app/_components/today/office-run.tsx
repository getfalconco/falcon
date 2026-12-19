"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { authHeaders } from "@/lib/workspace/api-auth";
import { requireSupabase } from "@/lib/supabase";
import type { Broker } from "@/lib/integrations";
import { MAX_THESIS_CHARS, chatPrompt, recordOf, type FirstLook, type Thesis } from "@/lib/first-look/shared";
import { SHOW_AGENT_THINKING, type PriorWork, type SetupBrief, type StartAnswer, type WireEvent } from "@/lib/office-setup/shared";
import type { Fact } from "../../../../../../packages/engine/src/fund/types.ts";
import type { AnalystSetupV1 } from "./AnalystSetup";
import { askFalconAI } from "../lab/app-bridge";

/**
 * The member's office setup run in the background (lib/office-setup/shared.ts).
 * Start Falcon (AnalystSetup.tsx) hands the run here and the member is back
 * on Today at once; Today's card stack shows "Your portfolio is being
 * processed" while it runs (TodayHome.tsx). The provider sits at the
 * Workspace's level (Workspace.tsx), so the run carries on while the member
 * leaves Today or switches views. It lives in this page's memory: closing or
 * reloading the tab ends it (the agents that finished are not kept).
 *
 * It drives the run as before: one request to /api/office/setup/start, then
 * one per agent to /api/office/setup/step, each streaming that agent's
 * thinking and answer; the route enforces the $1 cap. When the run ends a
 * short summary is saved as user_metadata.analyst_office_v1 (signed in, real
 * run only). With SHOW_AGENT_THINKING on (developer mode) each agent's
 * thinking and answer are written to the browser console.
 *
 * The preview (no account) runs the free sample (canned answers, no model)
 * unless the page's address has officeRun=real, which starts a real run.
 *
 * When the agents are done, Falcon's first look is asked for
 * (POST /api/office/first-look, lib/first-look/shared.ts) and the run counts
 * as done once it is in: Today's card expands into "Here's what I found".
 * Signed in, a small record (finding kinds, titles, tickers, cost) is saved
 * as user_metadata.analyst_first_look_v1 once it arrives (the route then
 * refuses a second look: one model call per member) and the answer to its question
 * as user_metadata.analyst_theses_v1[ticker]; the answer also opens Falcon AI
 * with the conversation. The preview's first look is code's wording (no
 * model) unless the address has officeRun=real or firstLook=real. If no
 * Today card is on screen (another view, or the tab is hidden) when it is
 * ready, a browser notification says so, only where notifications are
 * already allowed (nothing asks for permission here).
 */

export type OfficeRunStatus = "idle" | "running" | "done";

export type OfficeRun = {
  status: OfficeRunStatus;
  /** Changes with every run, so Today can tell one run's card from the next. */
  runId: number;
  /** The broker of the member's first included account, for the card; null when there is none. */
  broker: Broker | null;
  start: (x: { setup: AnalystSetupV1; brief: SetupBrief; signedIn: boolean; broker: Broker | null }) => void;
  /** Falcon's first look once the run is done; null before, when it could not be written, or after the member closed it. */
  look: FirstLook | null;
  /** The member answered the look's question (the card is down to one line). */
  answered: boolean;
  /** Sends the answer: opens Falcon AI with the conversation and saves it as the member's thesis for the largest holding. */
  answer: (text: string) => void;
  /** Closes the look's card. */
  closeLook: () => void;
  /** Today's card is on screen while the returned cleanup has not run (for the notification). */
  present: () => () => void;
};

const OfficeRunContext = createContext<OfficeRun>({ status: "idle", runId: 0, broker: null, start: () => undefined, look: null, answered: false, answer: () => undefined, closeLook: () => undefined, present: () => () => undefined });

export function useOfficeRun(): OfficeRun {
  return useContext(OfficeRunContext);
}

/** The sample run waits this long between agents (in the browser; the route never waits), so the card can be seen. */
const SAMPLE_PAUSE_MS = 1500;

async function* events(res: Response): AsyncGenerator<WireEvent> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as WireEvent;
      nl = buf.indexOf("\n");
    }
    if (done) break;
  }
  if (buf.trim()) yield JSON.parse(buf) as WireEvent;
}

async function errorOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `HTTP ${res.status}`;
}

/** Developer mode: an agent's thinking and answer in the console. */
function logStep(key: string, thinking: string, e: WireEvent) {
  if (!SHOW_AGENT_THINKING) return;
  console.groupCollapsed(`[office setup] ${key}: ${e.t}`);
  if (thinking) console.info("thinking:", thinking);
  if (e.t === "done") console.info("answer:", e.result.sections, "reasoning:", e.result.reasoning, "compliance:", e.result.compliance, `cost $${e.result.costUsd.toFixed(4)}`);
  else if (e.t === "failed" || e.t === "stopped") console.info(e.note);
  console.groupEnd();
}

/** Runs every agent of one setup run in turn; resolves when it ends (or throws). */
async function drive({ setup, brief, mock, signal }: { setup: AnalystSetupV1; brief: SetupBrief; mock: boolean; signal: AbortSignal }) {
  const post = async (path: string, body: unknown) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body), signal });
  const res = await post("/api/office/setup/start", { brief, setup, mock });
  if (!res.ok) throw new Error(await errorOf(res));
  const start = (await res.json()) as StartAnswer;
  let token = start.token;
  const prior: PriorWork[] = [];
  let marketFacts: Fact[] = [];
  let total = 0;
  let welcome = "";
  let stopped = false;
  for (const item of start.plan) {
    const step = await post("/api/office/setup/step", { token, brief, setup, prior, marketFacts });
    if (!step.ok) throw new Error(await errorOf(step));
    let finished = false;
    let thinking = "";
    for await (const e of events(step)) {
      if (e.t === "thinking") {
        thinking += e.d;
        continue;
      }
      if (e.t === "start") continue;
      finished = true;
      logStep(item.key, thinking, e);
      total = e.spentUsd;
      if (e.t === "done") {
        token = e.token;
        prior.push({ key: e.result.key, raw: e.result.raw });
        if (e.result.facts?.length) marketFacts = e.result.facts;
        if (item.department === "ir") welcome = e.result.sections.map((x) => x.text ?? "").join("\n").trim();
      } else if (e.t === "failed") token = e.token;
      else stopped = true;
    }
    if (!finished) throw new Error("the connection dropped during a step");
    if (stopped) break;
    if (mock) await new Promise((r) => setTimeout(r, SAMPLE_PAUSE_MS));
  }
  return { total, welcome, stopped };
}

export const FIRST_LOOK_NOTICE = "Falcon finished looking at your portfolio.";

/** Falcon's first look for this run; null when the route declines (already written, not configured) or fails. */
async function fetchFirstLook({ setup, brief, mock, signal }: { setup: AnalystSetupV1; brief: SetupBrief; mock: boolean; signal: AbortSignal }): Promise<FirstLook | null> {
  const res = await fetch("/api/office/first-look", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ brief, setup, mock }), signal });
  if (!res.ok) {
    console.warn("[first look] not written:", await errorOf(res));
    return null;
  }
  const body = (await res.json()) as { look?: FirstLook };
  return body.look ?? null;
}

/** The browser's own notification, only where the member already allowed notifications for the site. */
function notifyReady() {
  if (typeof window === "undefined" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const n = new Notification(FIRST_LOOK_NOTICE, { tag: "falcon-first-look", icon: "/brand/falcon-icon-on-light.png" });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some browsers only notify from a service worker; nothing more to do then.
  }
}

/** Saves the member's thesis for `ticker` and marks the first look answered (merged into user_metadata). */
async function saveThesis(ticker: string, text: string, look: FirstLook) {
  const client = requireSupabase();
  const { data } = await client.auth.getUser();
  const prior = (data.user?.user_metadata?.analyst_theses_v1 ?? {}) as Record<string, Thesis>;
  const thesis: Thesis = { text: text.trim().slice(0, MAX_THESIS_CHARS), at: new Date().toISOString(), from: "first_look" };
  const { error } = await client.auth.updateUser({ data: { analyst_theses_v1: { ...prior, [ticker]: thesis }, analyst_first_look_v1: recordOf(look, true) } });
  if (error) throw error;
}

export function OfficeRunProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<OfficeRunStatus>("idle");
  const [runId, setRunId] = useState(0);
  const [broker, setBroker] = useState<Broker | null>(null);
  const [look, setLook] = useState<FirstLook | null>(null);
  const [answered, setAnswered] = useState(false);
  const signedInRef = useRef(false);
  const shown = useRef(0);
  const ctrlRef = useRef<AbortController | null>(null);
  useEffect(() => () => ctrlRef.current?.abort(), []);

  const start = useCallback<OfficeRun["start"]>(({ setup, brief, signedIn, broker: b }) => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const real = signedIn || params?.get("officeRun") === "real";
    const realLook = real || params?.get("firstLook") === "real";
    signedInRef.current = signedIn;
    setBroker(b);
    setLook(null);
    setAnswered(false);
    setRunId((n) => n + 1);
    setStatus("running");
    void (async () => {
      try {
        const r = await drive({ setup, brief, mock: !real, signal: ctrl.signal });
        if (signedIn && real) {
          const summary = { version: 1, finishedAt: new Date().toISOString(), costUsd: Math.round(r.total * 10_000) / 10_000, stopped: r.stopped, welcome: r.welcome.slice(0, 2000) };
          await requireSupabase()
            .auth.updateUser({ data: { analyst_office_v1: summary } })
            .catch(() => undefined);
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        console.warn("[office setup] the run ended early:", e instanceof Error ? e.message : e);
      }
      // Falcon's first look, whatever became of the agents: it reads the holdings and Falcon's data, not their answers.
      let first: FirstLook | null = null;
      try {
        first = await fetchFirstLook({ setup, brief, mock: !realLook, signal: ctrl.signal });
        if (first && signedIn) {
          await requireSupabase()
            .auth.updateUser({ data: { analyst_first_look_v1: recordOf(first, false) } })
            .catch(() => undefined);
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        console.warn("[first look] failed:", e instanceof Error ? e.message : e);
      }
      if (ctrl.signal.aborted) return;
      setLook(first);
      setStatus("done");
      if (first && (shown.current === 0 || document.visibilityState === "hidden")) notifyReady();
    })();
  }, []);

  const answer = useCallback<OfficeRun["answer"]>(
    (text) => {
      const t = text.trim();
      if (!t || !look) return;
      askFalconAI(chatPrompt(look, t), { send: true });
      setAnswered(true);
      if (!look.question) return;
      if (signedInRef.current) {
        saveThesis(look.question.ticker, t, look).catch((e) => console.warn("[first look] thesis not saved:", e instanceof Error ? e.message : e));
      } else console.log("[preview] would save user_metadata.analyst_theses_v1", { [look.question.ticker]: { text: t.slice(0, MAX_THESIS_CHARS), from: "first_look" } });
    },
    [look],
  );
  const closeLook = useCallback(() => setLook(null), []);
  const present = useCallback(() => {
    shown.current += 1;
    return () => {
      shown.current -= 1;
    };
  }, []);

  const value = useMemo(() => ({ status, runId, broker, start, look, answered, answer, closeLook, present }), [status, runId, broker, start, look, answered, answer, closeLook, present]);
  return <OfficeRunContext.Provider value={value}>{children}</OfficeRunContext.Provider>;
}
