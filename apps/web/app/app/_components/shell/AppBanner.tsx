"use client";

import { TestTube01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ListChecks, Menu } from "lucide-react";
import { useAuthUser } from "@/lib/account/profile-client";
import { useOfficeRun } from "../today/office-run";
import { useWorkspace } from "../context";

/** The notice on the banner's left. */
export const APP_BANNER_NOTICE = "Early Access Mode";

type SetupStep = { step: number; total: number; label: string | null };

const SETUP_TOTAL = 3;

/**
 * Where the member is in setup, for the banner's right side; null while that
 * is not known yet (nothing shows rather than a step that then jumps).
 * 1. Importing portfolio: no portfolio yet, the same test that shows Today's
 *    "Connect your brokerage" card (TodayHome.tsx, useConnectCard), so the two
 *    always agree.
 * 2. Processing portfolio: a portfolio, and the office run (today/office-run.tsx)
 *    has not finished, or has not been started (Make Falcon yours not done).
 * 3. No label for now: the run finished on this page, or, signed in, its
 *    summary (user_metadata.analyst_office_v1) was saved by an earlier run.
 * The run itself lives in this page's memory, so after a reload step 3 holds
 * only for a signed-in member whose summary was saved; the preview's sample
 * run saves nothing, so a reload there goes back to step 2 (or 1, as the
 * preview's portfolio is in memory too).
 */
function useSetupStep(signedIn: boolean): SetupStep | null {
  const { portfolio, portfolioLoaded } = useWorkspace();
  const office = useOfficeRun();
  const user = useAuthUser(signedIn);
  if (!portfolioLoaded) return null;
  if (portfolio.length === 0) return { step: 1, total: SETUP_TOTAL, label: "Importing portfolio" };
  if (office.status === "running") return { step: 2, total: SETUP_TOTAL, label: "Processing portfolio" };
  if (office.status === "done") return { step: 3, total: SETUP_TOTAL, label: null };
  if (user === undefined) return null;
  if (user?.user_metadata?.analyst_office_v1) return { step: 3, total: SETUP_TOTAL, label: null };
  return { step: 2, total: SETUP_TOTAL, label: "Processing portfolio" };
}

/** Dark in both themes; a step lighter in dark so the app frame's rounded top still shows against it. */
export const BANNER_BG = "bg-[#1f1f21] dark:bg-[#2b2b2e]";

/**
 * The app frame: a card on the banner's dark backdrop, 8px in from the
 * window's sides and down to its bottom edge (no dark strip under it), 12px
 * top corners, with a 1px outline just outside its edge (on the backdrop, so
 * it takes no layout space and never meets the main panel's own border):
 * white at 22%, 16% in dark.
 */
export const APP_FRAME = "mx-2 rounded-t-xl outline outline-1 outline-offset-0 outline-white/[0.22] dark:outline-white/[0.16]";

/**
 * The dark strip (40px) across the top of the desktop app: the notice on the
 * left, the setup step (useSetupStep) with a small progress bar on the right.
 * Its color is also the backdrop the app frame (APP_FRAME) sits on.
 */
export function AppBanner({ signedIn, onMenu }: { signedIn: boolean; onMenu?: () => void }) {
  const notice = APP_BANNER_NOTICE;
  const setup = useSetupStep(signedIn);
  const share = setup ? Math.min(1, Math.max(0, setup.step / setup.total)) : 0;
  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-4 px-4 text-fs-13 leading-fs-18 text-white/90 max-lg:gap-3 max-lg:pl-1 max-lg:pr-3">
      <div className="flex min-w-0 items-center gap-2">
        {/* Phone only (Workspace passes it below lg): opens the sidebar as a slide-over menu. */}
        {onMenu ? (
          <button
            type="button"
            onClick={onMenu}
            aria-label="Open menu"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/85 outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <Menu width={20} height={20} strokeWidth={2} aria-hidden />
          </button>
        ) : null}
        {/* Hugeicons' TestTube01 (free stroke-rounded set), drawn at size 32 and fitted to 16px, like the sidebar's Dashboard icon. */}
        <HugeiconsIcon
          icon={TestTube01Icon}
          size={32}
          strokeWidth={2}
          color="currentColor"
          className={`shrink-0 text-white/75 ${onMenu ? "max-sm:hidden" : ""}`}
          style={{ width: 16, height: 16 }}
          aria-hidden
        />
        <span className="truncate">{notice}</span>
      </div>
      {setup ? (
        <div role="status" className="flex shrink-0 items-center gap-2">
          <ListChecks width={16} height={16} strokeWidth={2} className="text-white/50" aria-hidden />
          <span className="text-white/55 max-sm:hidden">Setup:</span>
          <span className="font-medium text-white">
            Step {setup.step} of {setup.total}
          </span>
          {setup.label ? (
            <>
              <span className="h-3 w-px bg-white/20 max-sm:hidden" aria-hidden />
              <span className="text-white/80 max-sm:hidden">{setup.label}</span>
            </>
          ) : null}
          <span
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={setup.total}
            aria-valuenow={setup.step}
            className="ml-1 h-1 w-14 overflow-hidden rounded-full bg-white/20"
          >
            <span className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${share * 100}%`, background: "rgb(var(--f-iris))" }} />
          </span>
        </div>
      ) : null}
    </div>
  );
}
