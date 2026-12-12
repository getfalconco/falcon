"use client";

import { ConstructionIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ListChecks } from "lucide-react";

/**
 * What the app's top banner says. Static for now; the setup part is where a
 * real setup flow plugs in (step, total, label), and `setup: null` hides it.
 */
export const APP_BANNER: {
  notice: string;
  setup: { step: number; total: number; label: string } | null;
} = {
  notice: "Falcon is still in development",
  setup: { step: 1, total: 3, label: "Importing portfolio" },
};

/** Dark in both themes; a step lighter in dark so the app frame's rounded top still shows against it. */
export const BANNER_BG = "bg-[#1f1f21] dark:bg-[#2b2b2e]";

/**
 * The app frame's hairline: a 1px outline just outside its edge, so it lies on
 * the banner, follows the rounded top corners and takes no layout space (the
 * sides and bottom fall outside the window). A light edge reads on the dark
 * banner in both themes, a touch brighter in dark.
 */
export const FRAME_EDGE = "outline outline-1 outline-offset-0 outline-white/[0.1] dark:outline-white/[0.14]";

/**
 * The dark strip (40px) across the top of the desktop app: the notice on the
 * left, the setup step with a small progress bar on the right. The app frame
 * below it has rounded top corners with this color behind them.
 */
export function AppBanner() {
  const { notice, setup } = APP_BANNER;
  const share = setup ? Math.min(1, Math.max(0, setup.step / setup.total)) : 0;
  return (
    <div role="status" className="flex h-10 shrink-0 items-center justify-between gap-4 px-4 text-fs-13 leading-fs-18 text-white/90">
      <div className="flex min-w-0 items-center gap-2">
        {/* Hugeicons' Construction (free stroke-rounded set), drawn at size 32 and fitted to 16px, like the sidebar's Dashboard icon. */}
        <HugeiconsIcon
          icon={ConstructionIcon}
          size={32}
          strokeWidth={2}
          color="currentColor"
          className="shrink-0 text-white/75"
          style={{ width: 16, height: 16 }}
          aria-hidden
        />
        <span className="truncate">{notice}</span>
      </div>
      {setup ? (
        <div className="flex shrink-0 items-center gap-2">
          <ListChecks width={16} height={16} strokeWidth={2} className="text-white/50" aria-hidden />
          <span className="text-white/55">Setup:</span>
          <span className="font-medium text-white">
            Step {setup.step} of {setup.total}
          </span>
          <span className="h-3 w-px bg-white/20" aria-hidden />
          <span className="text-white/80">{setup.label}</span>
          <span
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={setup.total}
            aria-valuenow={setup.step}
            className="ml-1 h-1 w-14 overflow-hidden rounded-full bg-white/20"
          >
            <span className="block h-full rounded-full" style={{ width: `${share * 100}%`, background: "rgb(var(--f-iris))" }} />
          </span>
        </div>
      ) : null}
    </div>
  );
}
