"use client";

import { useSyncExternalStore } from "react";

export const TOOLS = [
  { id: "a50", name: "50-day average" },
  { id: "a200", name: "200-day average" },
  { id: "volume", name: "Volume" },
  { id: "rsi", name: "RSI" },
] as const;
export type Tool = (typeof TOOLS)[number]["id"];
/** How somebody likes the chart of a company: which of the two, and which tools are switched off. Kept in the browser alone. */
export type Setting = { technical: boolean; off: Tool[] };

/** Heights of the technical chart, in pixels: the prices, and the lanes of the volume and the RSI below them with what is between. */
export const LANES = { prices: 330, first: 22, volume: 66, gap: 26, rsi: 92 };
/** How high it is with the lanes that are open. */
export function heightOf(volume: boolean, rsi: boolean) {
  const { prices, first, volume: high, gap, rsi: last } = LANES;
  return prices + (volume || rsi ? first : 0) + (volume ? high : 0) + (volume && rsi ? gap : 0) + (rsi ? last : 0);
}

const KEY = "falcon.chart";
const FIRST: Setting = { technical: false, off: [] };
let now: Setting | null = null;
const listening = new Set<() => void>();

function kept(): Setting {
  if (now) return now;
  try {
    const { technical, off } = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    now = { technical: technical === true, off: TOOLS.map((t) => t.id).filter((id) => Array.isArray(off) && off.includes(id)) };
  } catch {
    // A browser that forbids it, or something else under this name.
    now = FIRST;
  }
  return now;
}
function put(setting: Setting) {
  now = setting;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(setting));
  } catch {
    // Then it lasts as long as the page.
  }
  listening.forEach((tell) => tell());
}
const listen = (tell: () => void) => {
  listening.add(tell);
  return () => void listening.delete(tell);
};

export const useSetting = () => [useSyncExternalStore(listen, kept, () => FIRST), put] as const;
