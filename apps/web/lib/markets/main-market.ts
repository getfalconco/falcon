"use client";

/**
 * The member's main market: their own pick when they made one (kept in this
 * browser), else the market most of their portfolio is in, else the S&P 500.
 * The Markets page writes what it detected from the holdings; the page header's
 * badge reads the same store, so both always name the same market.
 */

import { useSyncExternalStore } from "react";
import { DEFAULT_MARKET, isMarketId, type MarketId } from "./exchanges";

const CHOICE_KEY = "falcon.markets.main";
const ASKED_KEY = "falcon.markets.asked";
/** The markets last found in the portfolio, so a return to the page starts on the right one. */
const DETECTED_KEY = "falcon.markets.detected";

type State = {
  /** The member's own pick, null when they have not made one. */
  choice: MarketId | null;
  /** True once they answered or dismissed "Which market do you follow?". */
  asked: boolean;
  /** Their markets from the portfolio, largest first; null until known. */
  detected: MarketId[] | null;
};

let state: State | null = null;
const listeners = new Set<() => void>();
const SERVER: State = { choice: null, asked: true, detected: null };

function read(): State {
  if (state) return state;
  let choice: MarketId | null = null;
  let asked = false;
  let detected: MarketId[] | null = null;
  try {
    const raw = localStorage.getItem(CHOICE_KEY);
    choice = isMarketId(raw) ? raw : null;
    asked = localStorage.getItem(ASKED_KEY) === "1";
    const saved = JSON.parse(localStorage.getItem(DETECTED_KEY) ?? "null") as unknown;
    if (Array.isArray(saved)) detected = saved.filter(isMarketId);
  } catch {
    // Storage off: nothing remembered.
  }
  state = { choice, asked, detected };
  return state;
}

function set(next: Partial<State>) {
  state = { ...read(), ...next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Remembers the member's pick (null forgets it and goes back to the detected market). */
export function chooseMainMarket(id: MarketId | null) {
  try {
    if (id) localStorage.setItem(CHOICE_KEY, id);
    else localStorage.removeItem(CHOICE_KEY);
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // Kept for this visit only.
  }
  set({ choice: id, asked: true });
}

/** "Not now" on the question: S&P 500 stays the default, and the question does not come back. */
export function dismissMarketQuestion() {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // Asked again next visit.
  }
  set({ asked: true });
}

/**
 * The Markets page reports the markets it found in the portfolio. Null means
 * "still loading" and changes nothing: the last known markets stay until the
 * new ones are known, so the page never falls back to the S&P 500 meanwhile.
 */
export function setDetectedMarkets(ids: MarketId[] | null) {
  if (ids === null) return;
  const cur = read().detected;
  if (cur === ids || (cur && ids && cur.join() === ids.join())) return;
  try {
    localStorage.setItem(DETECTED_KEY, JSON.stringify(ids));
  } catch {
    // Kept for this visit only.
  }
  set({ detected: ids });
}

/**
 * The main market: the member's pick, else the portfolio's largest, else the
 * S&P 500. `settled` is false while neither the pick nor the portfolio's
 * markets are known: the page waits instead of showing the default. Pure.
 */
export function resolveMain(s: Pick<State, "choice" | "detected">): { main: MarketId; source: "choice" | "portfolio" | "default"; settled: boolean } {
  if (s.choice) return { main: s.choice, source: "choice", settled: true };
  if (s.detected?.length) return { main: s.detected[0]!, source: "portfolio", settled: true };
  return { main: DEFAULT_MARKET, source: "default", settled: s.detected !== null };
}

/** For tests: forget the in-memory state. */
export function resetMainMarketForTests() {
  state = null;
}

export type MainMarket = State & { main: MarketId; source: "choice" | "portfolio" | "default"; settled: boolean };

export function useMainMarket(): MainMarket {
  const s = useSyncExternalStore(subscribe, read, () => SERVER);
  return { ...s, ...resolveMain(s) };
}

/** The store's current state (for tests and the page header). */
export function mainMarketState(): State {
  return read();
}
