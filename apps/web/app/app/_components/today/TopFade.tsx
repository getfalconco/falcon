"use client";

import { useEffect, useRef, type RefObject } from "react";

/** How far the page scrolls before the fade is fully in (its own height). */
const FADE = 32;

/**
 * A soft fade at the top edge of the Today page's scroll area, the mirror of
 * the fade over the composer: cards fade out as they scroll under the top edge
 * instead of being cut off by a straight line. Held at the scroll area's top
 * (sticky, no height of its own), 8px wider than the column on each side like
 * the composer's backdrop, and faded in over the first 32px of scroll so it
 * never covers the first card at rest.
 */
export function TopFade({ scrollRef }: { scrollRef: RefObject<HTMLElement> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = scrollRef.current;
    const fade = ref.current;
    if (!page || !fade) return;
    const update = () => {
      // Sticky holds this at the page's padding edge, so the fade is lifted by the page's top padding to start at the
      // scroll area's very top.
      fade.style.top = `-${getComputedStyle(page).paddingTop}`;
      fade.style.opacity = String(Math.min(page.scrollTop / FADE, 1));
    };
    update();
    page.addEventListener("scroll", update, { passive: true });
    return () => page.removeEventListener("scroll", update);
  }, [scrollRef]);
  return (
    <div aria-hidden className="pointer-events-none sticky top-0 z-20 h-0 shrink-0">
      <div
        ref={ref}
        className="absolute -inset-x-2 h-8 bg-gradient-to-b from-[#FAFAF9] to-transparent opacity-0 dark:from-surface-3"
      />
    </div>
  );
}
