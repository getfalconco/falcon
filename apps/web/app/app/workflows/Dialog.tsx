"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, type ReactNode } from "react";
import shared from "../portfolio.module.css";
import { useEscape } from "../useEscape";

/** A panel over the page, like the Portfolio page's signal details. Escape, the button and a click beside it close it. */
export default function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  // The dialog closes by itself; nothing behind it may.
  useEscape(true, () => {});
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={shared.detail}
      aria-label={title}
      onClose={onClose}
      onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
      onClick={(e) => pressedOutside.current && e.target === e.currentTarget && dialog.current!.close()}
    >
      <div className={shared.detailPanel}>
        <div className={shared.detailHead}>
          <h3>{title}</h3>
          <button type="button" className={shared.square} aria-label="Close" onClick={() => dialog.current!.close()}>
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
