"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useState, type ReactNode } from "react";
import styles from "./company.module.css";

/** Parts behind it that a link can lead to: "/company/AAPL#figures". */
export const PARTS = ["events", "results", "figures", "buybacks", "debt", "yours"] as const;
const partIn = (hash: string) => PARTS.find((p) => `#${p}` === hash);

/** "All events and figures": closed until somebody opens it or follows a link into it. Nothing of it is on the page before. */
export default function Fold({ title, open: first, children }: { title: string; open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(first);
  const [to, setTo] = useState<string | null>(null);
  const id = useId();
  useEffect(() => {
    const go = (part: string | undefined) => {
      if (!part) return false;
      setOpen(true);
      setTo(part);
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
    const part = document.getElementById(to);
    part?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    part?.focus({ preventScroll: true });
    setTo(null);
  }, [to]);
  return (
    <section className={styles.fold} aria-label={title}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          {title}
          <HugeiconsIcon icon={ArrowDown01Icon} size={20} strokeWidth={1.6} aria-hidden />
        </button>
      </h2>
      {open && <div id={id}>{children}</div>}
    </section>
  );
}
