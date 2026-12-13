"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";

const ShaderBackground = dynamic(
  () => import("@/components/ui/silk-shader").then((m) => m.ShaderBackground),
  { ssr: false },
);

type Props = {
  children: React.ReactNode;
};

// Tailwind's lg breakpoint: the split layout and its glass start here.
const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/**
 * Full-viewport auth layout: the form on the left, the "Silk" shader on the
 * right as an inset, rounded slab. Below lg there is no glass at all:
 * the form fills the screen and the WebGL canvas is never mounted.
 */
export default function AuthSplitShell({ children }: Props) {
  const reducedMotion = useReducedMotion() ?? false;
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );

  return (
    <div className="absolute inset-0 overflow-hidden bg-background font-sans">
      <div className="flex h-full w-full flex-col lg:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background lg:order-1">
          {children}
        </div>
        <div className="hidden shrink-0 lg:order-2 lg:block lg:h-full lg:min-h-0 lg:w-1/2 lg:p-4 lg:pl-0">
          <div className="relative h-full w-full overflow-hidden rounded-xl bg-[#160b0b]">
            {isDesktop ? (
              <div className="absolute inset-0">
                <ShaderBackground
                  className="absolute inset-0 h-full w-full"
                  paused={reducedMotion}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
