"use client";

import { useEffect, useRef } from "react";
import { clearHoldings, deletePaperAccount } from "@/lib/portfolio-client";
import { requireSupabase } from "@/lib/supabase";
import { saveServerFocus, writeLocalFocus } from "@/lib/workspace/focus";
import { clearHoldingsAdded, writeDemoTickers } from "@/lib/workspace/own-card";
import { useWorkspace } from "../context";

/**
 * Developer mode only (the Early Access period): Shift+R resets the member's
 * portfolio and reloads the page, to run the funnel again from the start.
 * It clears the ticker list, the stored accounts and positions, the paper
 * account, the analyst setup (user_metadata.analyst_setup_v1) and the office
 * run summary (analyst_office_v1). Ignored while typing. Turn it off here.
 */
export const DEV_RESET_HOTKEY = true;

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest("[role=combobox],[role=textbox]") !== null;
}

export function DevResetHotkey() {
  const { userId, getToken } = useWorkspace();
  const busy = useRef(false);

  useEffect(() => {
    if (!DEV_RESET_HOTKEY) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyR" || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat || typing(e.target)) return;
      if (busy.current) return;
      busy.current = true;
      e.preventDefault();
      void (async () => {
        try {
          writeLocalFocus(userId, []);
          writeDemoTickers(userId, null);
          clearHoldingsAdded(userId);
          const token = userId === "preview" ? null : await getToken();
          if (token) {
            const headers = { Authorization: `Bearer ${token}` };
            await Promise.all([
              saveServerFocus(token, []),
              clearHoldings(headers).catch(() => undefined),
              deletePaperAccount(headers).catch(() => undefined),
              requireSupabase()
                .auth.updateUser({ data: { analyst_setup_v1: null, analyst_office_v1: null } })
                .catch(() => undefined),
            ]);
          }
        } finally {
          window.location.reload();
        }
      })();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [getToken, userId]);

  return null;
}
