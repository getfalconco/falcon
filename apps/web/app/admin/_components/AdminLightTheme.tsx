"use client";

import { useLayoutEffect } from "react";
import { applyTheme, clearAppearance } from "@/lib/workspace/appearance";

/**
 * The admin is always light (LIGHT_ONLY_SCRIPT did the same before paint):
 * the Workspace's theme setting, the system's dark mode and a `.dark` left by
 * a visit to /app in this tab never reach it. Anything that reads html.dark
 * (the Vessels maps' OpenFreeMap style, Attention's chart colours, Table20)
 * draws light. On the way out the attributes come off as /app's do.
 */
export function AdminLightTheme() {
  useLayoutEffect(() => {
    applyTheme("light");
    return clearAppearance;
  }, []);
  return null;
}
