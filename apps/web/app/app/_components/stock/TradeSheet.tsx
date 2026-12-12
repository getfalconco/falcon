"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { OrderPanel } from "./OrderPanel";

/**
 * The Stock Order ticket (OrderPanel.tsx) as a side sheet: it slides in from
 * the right over the page with a dim backdrop. Escape, the backdrop or the
 * panel's close button close it; Tab stays inside while it is open, and focus
 * goes back to `returnFocus` after it slides out.
 */

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
/** The slide's duration plus a frame. */
const EXIT_MS = 260;

export function TradeSheet({ ticker, open, onClose, returnFocus }: { ticker: string; open: boolean; onClose: () => void; returnFocus?: RefObject<HTMLElement> }) {
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const wasOpen = useRef(false);

  // Mounted from opening until the slide out ends; `shown` drives the transition.
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setMounted(true);
      return;
    }
    setShown(false);
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const t = setTimeout(() => {
      setMounted(false);
      returnFocus?.current?.focus({ preventScroll: true });
    }, EXIT_MS);
    return () => clearTimeout(t);
  }, [open, returnFocus]);

  useEffect(() => {
    if (!open || !mounted) return;
    void panelRef.current?.offsetHeight;
    setShown(true);
    const first = panelRef.current?.querySelector<HTMLElement>("input") ?? panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });
  }, [open, mounted]);

  // Escape closes; Tab cycles inside the sheet.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = panel.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!mounted || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80]">
      <div aria-hidden onClick={onClose} className={`absolute inset-0 bg-black/30 transition-opacity duration-[240ms] dark:bg-black/50 ${shown ? "opacity-100" : "opacity-0"}`} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`absolute inset-y-2 right-2 flex w-[372px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line/[0.08] bg-surface shadow-[0_16px_48px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.06)] transition-transform duration-[240ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none dark:shadow-[0_16px_48px_rgba(0,0,0,0.6)] ${
          shown ? "translate-x-0" : "translate-x-[calc(100%+16px)]"
        }`}
      >
        <OrderPanel ticker={ticker} onClose={onClose} titleId={titleId} />
      </div>
    </div>,
    document.body,
  );
}
