"use client";

import { useEffect, useRef } from "react";
import { clearHoldings, deletePaperAccount } from "@/lib/portfolio-client";
import { requireSupabase } from "@/lib/supabase";
import { saveServerFocus, writeLocalFocus } from "@/lib/workspace/focus";
import { clearHoldingsAdded, writeDemoTickers } from "@/lib/workspace/own-card";
import { useWorkspace } from "../context";

/**
 * Developer mode only (the Early Access period): Shift+R resets the member's
 * portfolio and setup, to run the funnel again from the start. It clears the
 * ticker list, the stored accounts and positions (the Robinhood [TEST] import
 * too), the paper account, and the setup kept in user_metadata: the analyst
 * setup (analyst_setup_v1), the office run summary (analyst_office_v1), the
 * first look and the theses it wrote (analyst_first_look_v1,
 * analyst_theses_v1), Meet Falcon's post (analyst_meet_v1) and the Daily summary's cached wording
 * (today_summary_v1). A signed-in member then goes to the account setup
 * (/sign-up?onboarding=restart: the welcome and the location step, then
 * /app, where Today starts at the connect card); the preview just reloads.
 * Ignored while typing. Turn it off here.
 *
 * It calls preventDefault, so Workspace's own Shift+R (useRestartOnboardingKey,
 * which skips a handled key) does not run while this is on; that is why this
 * one goes to the account setup itself.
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
        let restart = false;
        try {
          writeLocalFocus(userId, []);
          writeDemoTickers(userId, null);
          clearHoldingsAdded(userId);
          const token = userId === "preview" ? null : await getToken();
          if (token) {
            restart = true;
            const headers = { Authorization: `Bearer ${token}` };
            await Promise.all([
              saveServerFocus(token, []),
              clearHoldings(headers).catch(() => undefined),
              deletePaperAccount(headers).catch(() => undefined),
              requireSupabase()
                .auth.updateUser({
                  data: {
                    analyst_setup_v1: null,
                    analyst_office_v1: null,
                    analyst_first_look_v1: null,
                    analyst_theses_v1: null,
                    analyst_meet_v1: null,
                    today_summary_v1: null,
                  },
                })
                .catch(() => undefined),
            ]);
          }
        } finally {
          if (restart) window.location.assign("/sign-up?onboarding=restart");
          else window.location.reload();
        }
      })();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [getToken, userId]);

  return null;
}
