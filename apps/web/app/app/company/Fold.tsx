"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import styles from "./company.module.css";

/** Parts behind it that a link can lead to: "/company/AAPL#figures". */
export const PARTS = ["events", "results", "figures", "buybacks", "debt", "yours"] as const;
/** So long a part is followed, in ms: what stands above it can still be counted, and moves it when it comes. */
const FOLLOWED = 6_000;
const BY_HAND = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
const partIn = (hash: string) => PARTS.find((p) => `#${p}` === hash);

/** "All events and figures": closed until somebody opens it or follows a link into it. Nothing of it is on the page before. */
export default function Fold({ title, open: first, children }: { title: string; open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(first);
  /** A new object for each click, also for the same part. */
  const [to, setTo] = useState<{ part: string } | null>(null);
  const inside = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const go = (part: string | undefined) => {
      if (!part) return false;
      setOpen(true);
      setTo({ part });
      return true;
    };
    go(partIn(window.location.hash));
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]');
      if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && go(partIn(link.hash))) e.preventDefault();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  useEffect(() => {
    if (!to) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    let isFocused = false;
    const follow = new ResizeObserver(() => {
      const part = document.getElementById(to.part);
      part?.scrollIntoView({ behavior });
      if (!isFocused) part?.focus({ preventScroll: true });
      isFocused ||= !!part;
    });
    // It also tells the size there is now.
    follow.observe(inside.current!);
    // Whoever moves on by hand is not brought back.
    const stop = () => setTo(null);
    const timer = setTimeout(stop, FOLLOWED);
    for (const what of BY_HAND) window.addEventListener(what, stop, { passive: true });
    return () => {
      follow.disconnect();
      clearTimeout(timer);
      for (const what of BY_HAND) window.removeEventListener(what, stop);
    };
  }, [to]);
  return (
    <section className={styles.fold} aria-label={title}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          {title}
          <HugeiconsIcon icon={ArrowDown01Icon} size={20} strokeWidth={1.6} aria-hidden />
        </button>
      </h2>
      {open && <div id={id} ref={inside}>{children}</div>}
    </section>
  );
}
