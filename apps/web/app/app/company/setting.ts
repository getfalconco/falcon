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
