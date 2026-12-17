"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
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

// Tailwind's lg breakpoint: the desktop sidebar exists from here, so no WebGL canvas is made below it.
const DESKTOP_QUERY = "(min-width: 1024px)";
function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/**
 * The Falcon Hedge Fund card at the bottom of the member app's sidebar, over
 * the Silk shader. It opens the hedge fund page in a new tab, like the app's
 * other links to another Falcon site. `animate` false (the sidebar collapsed)
 * or prefers-reduced-motion draws one still frame and stops.
 */
export default function HedgeFundBanner({ animate }: { animate: boolean }) {
  const reducedMotion = useReducedMotion() ?? false;
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
  return (
    <AnimatedBanner
      size="compact"
      title="Falcon Hedge Fund"
      subtitle="Twenty-one AI agents run a paper-money fund against the S&P 500."
      ctaLabel="View"
      href={HEDGE_FUND_URL}
      target="_blank"
      overlayColor={OVERLAY}
      background={isDesktop ? <SilkBackground className="absolute inset-0 h-full w-full" paused={reducedMotion || !animate} /> : null}
      // Drawn inside, over the shader: the sidebar clips this card, so an outer ring would be cut off.
      className="outline-none after:pointer-events-none after:absolute after:inset-0 after:z-20 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-white/70"
    />
  );
}
