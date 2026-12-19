"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useWorkspace } from "../context";

/**
 * Falcon Duo's state in this browser (GET/POST /api/today/duo), shared by
 * the Activate popup in Today's card stack (DuoCard.tsx, TodayHome.tsx) and
 * the Falcon vs Yours card (TodayPositions.tsx). One read per page load and
 * member; every choice answers with the new state. `opened` is the card's
 * Start Duo: it brings the popup back after Not now. The preview (no
 * member) keeps its state here only: `duo=off` (or `paused`) in the address
 * sets it, else Duo reads as on, as the preview's card always showed it.
 */

export type DuoStateName = "none" | "off" | "on" | "paused";
export type DuoSnapshot = { state: DuoStateName | null; prompt: boolean; built: boolean; opened: boolean; busy: boolean };
export type DuoChoice = "start" | "pause" | "resume" | "reset" | "later";

let snap: DuoSnapshot = { state: null, prompt: false, built: false, opened: false, busy: false };
let loadedFor: string | null = null;
const listeners = new Set<() => void>();
const set = (patch: Partial<DuoSnapshot>) => {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const SERVER: DuoSnapshot = { state: null, prompt: false, built: false, opened: false, busy: false };

function previewState(): DuoStateName {
  if (typeof window === "undefined") return "on";
  const v = new URLSearchParams(window.location.search).get("duo");
  return v === "off" || v === "paused" || v === "none" ? v : "on";
}

type View = { state?: DuoStateName; prompt?: boolean; built?: boolean };
const fromView = (v: View) => ({ state: v.state ?? null, prompt: v.prompt === true, built: v.built === true });

/** Falcon Duo's state, and the member's choices. */
export function useDuo(): DuoSnapshot & { choose: (c: DuoChoice) => Promise<boolean>; open: () => void } {
  const { getToken, holdings } = useWorkspace();
  const member = holdings.mode === "sizes" && !holdings.test;
  const key = member ? "member" : "preview";
  const s = useSyncExternalStore(subscribe, () => snap, () => SERVER);

  useEffect(() => {
    if (loadedFor === key) return;
    loadedFor = key;
    if (!member) {
      const state = previewState();
      set({ state, prompt: state === "off", built: state !== "off" });
      return;
    }
    void (async () => {
      const token = await getToken();
      if (!token) return;
      const res = await fetch("/api/today/duo", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      set(fromView((await res.json()) as View));
    })();
  }, [getToken, key, member]);

  const choose = useCallback(
    async (c: DuoChoice): Promise<boolean> => {
      if (c === "later") set({ prompt: false, opened: false });
      if (!member) {
        if (c === "start" || c === "resume") set({ state: "on", opened: false });
        else if (c === "pause") set({ state: "paused" });
        else if (c === "reset") set({ state: "on", built: false });
        return true;
      }
      set({ busy: true });
      try {
        const token = await getToken();
        if (!token) return false;
        const res = await fetch("/api/today/duo", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: c }) });
        if (!res.ok) return false;
        const v = (await res.json()) as View & { ok?: boolean };
        set({ ...fromView(v), opened: false });
        return v.ok !== false;
      } catch {
        return false;
      } finally {
        set({ busy: false });
      }
    },
    [getToken, member],
  );

  const open = useCallback(() => set({ opened: true }), []);
  return { ...s, choose, open };
}
