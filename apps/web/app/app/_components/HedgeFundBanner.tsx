"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { AnimatedBanner } from "@/components/ui/animated-banner";
import { SITE_URL } from "@/lib/app-host";

/** The sign-in pages' "Silk" shader (also the hedge fund page's hero), loaded on the client only. */
const SilkBackground = dynamic(() => import("@/components/ui/silk-shader").then((m) => m.ShaderBackground), { ssr: false });

/**
 * The hedge fund page on the marketing site: getfalcon.co/hedgefund, or this
 * same dev server under `next dev` (the app host would redirect there anyway, middleware.ts).
 */
const HEDGE_FUND_URL = process.env.NODE_ENV === "development" ? "/hedgefund" : `${SITE_URL}/hedgefund`;

/** The darkest stop of the Silk palette (the sign-in panel's backdrop), so the text side blends into the shader. */
const OVERLAY = "#160b0b";

/** Set once the member closes the card; it stays closed in this browser. */
const DISMISSED_KEY = "falcon.today.hedgefund-card-dismissed.v1";

/** The card's width in px; it is 16:9. */
export const HEDGE_FUND_CARD_WIDTH = 360;
export const HEDGE_FUND_CARD_HEIGHT = (HEDGE_FUND_CARD_WIDTH * 9) / 16;

// Tailwind's lg breakpoint: the card shows from here, so no WebGL canvas is made below it.
const DESKTOP_QUERY = "(min-width: 1024px)";
function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** Whether the member closed the card; null until read on the client, so a closed card never flashes in. */
function useDismissed(): [boolean | null, () => void] {
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // private mode: closed for this visit only
    }
  };
  return [dismissed, dismiss];
}

/**
 * The Falcon Hedge Fund card on the Today page (placed by TodayHome), over
 * the Silk shader. It opens the hedge fund page in a new tab, like the app's
 * other links to another Falcon site; the X hides it for good in this
 * browser. Desktop only (lg and up). Under prefers-reduced-motion the shader
 * draws one still frame and stops; off screen or in a hidden tab it pauses on
 * its own.
 */
export default function HedgeFundBanner({ className = "relative", style }: { className?: string; style?: CSSProperties }) {
  const reducedMotion = useReducedMotion() ?? false;
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
  const [dismissed, dismiss] = useDismissed();
  if (!isDesktop || dismissed !== false) return null;
  return (
    // `className` places the card and must position it (relative or absolute): the close button sits inside it.
    <div className={className} style={{ ...style, width: HEDGE_FUND_CARD_WIDTH }}>
      <AnimatedBanner
        size="card"
        eyebrow="Experiment"
        title="Falcon Hedge Fund"
        // Non-breaking hyphens (U+2011), so a line never ends on "paper-".
        subtitle={"Twenty\u2011one AI agents run a paper\u2011money fund against the S&P 500."}
        ctaLabel="View"
        href={HEDGE_FUND_URL}
        target="_blank"
        overlayColor={OVERLAY}
        background={<SilkBackground className="absolute inset-0 h-full w-full" paused={reducedMotion} />}
        className={[
          // A hairline drawn inside, over the shader, like the app's other cards' borders.
          "after:pointer-events-none after:absolute after:inset-0 after:z-20 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-white/[0.08]",
          "shadow-[0_16px_40px_-16px_rgba(22,11,11,0.45),0_2px_6px_-2px_rgba(0,0,0,0.12)] dark:shadow-[0_16px_40px_-16px_rgba(0,0,0,0.8),0_2px_6px_-2px_rgba(0,0,0,0.4)]",
          "outline-none focus-visible:ring-2 focus-visible:ring-line/25 focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAFAF9] dark:focus-visible:ring-offset-surface-3",
        ].join(" ")}
      />
      <button
        type="button"
        onClick={dismiss}
        aria-label="Hide the Falcon Hedge Fund card"
        title="Hide"
        className="absolute right-5 top-5 z-30 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/25 text-white/75 ring-1 ring-inset ring-white/10 backdrop-blur-md transition-colors hover:bg-black/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <X width={13} height={13} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}
