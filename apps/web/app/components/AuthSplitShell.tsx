"use client";

import { useEffect, useState } from "react";

type Props = {
  children: React.ReactNode;
  /**
   * The welcome funnel: the form side takes about two thirds and the panel
   * stays as a strip. It opens at the login's 50/50 split and widens from
   * there, so login into the funnel reads as one move (desktop only).
   */
  wide?: boolean;
};

/**
 * Full-viewport auth layout: a solid panel in the primary button's color on
 * the left, full height and edge to edge, the form on the right. Below lg the
 * panel is hidden and the form fills the screen.
 */
export default function AuthSplitShell({ children, wide = false }: Props) {
  const [narrowed, setNarrowed] = useState(false);

  useEffect(() => {
    if (!wide) return;
    // Wait two frames so the half split has painted: the narrowing then plays
    // in full even when the mount itself kept the main thread busy. The timer
    // covers pages that get no frames (a hidden preview).
    const narrow = () => setNarrowed(true);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(narrow);
    });
    const timer = window.setTimeout(narrow, 400);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [wide]);

  return (
    <div className="absolute inset-0 overflow-hidden bg-background font-sans">
      <div className="flex h-full w-full flex-col lg:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background lg:order-2">
          {children}
        </div>
        <div
          className={`hidden shrink-0 lg:order-1 lg:block lg:h-full lg:min-h-0 lg:bg-[#1c1917] lg:motion-safe:[transition:width_750ms_cubic-bezier(0.33,1,0.68,1)] ${
            wide && narrowed ? "lg:w-[32%]" : "lg:w-1/2"
          }`}
          aria-hidden
        />
      </div>
    </div>
  );
}
