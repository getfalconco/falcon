"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import styles from "./portfolio.module.css";
import { companyPath } from "./events/types";
import type { direction } from "./portfolio";
import { useEscape } from "./useEscape";
import type { Reason } from "./workflows/reasons";

export type Detail = {
  ticker: string;
  company: string;
  reason: Reason;
  /** What happened and when, like "Sell on Nov 17, 2026". */
  heading: string;
  /** Anything to say besides the reason for the trade. */
  note?: { title: string; text: string };
  facts: { name: string; value: string; tone?: ReturnType<typeof direction> }[];
};

/** For a table row that opens a detail or selects itself: a click anywhere on it counts, and the button inside serves the keyboard. */
export const opens = (show: () => void) => ({
  className: styles.opens,
  onClick: (e: React.MouseEvent<HTMLTableRowElement>) => {
    // The browser gives the focus back to this button when the detail closes.
    e.currentTarget.querySelector("button")!.focus({ preventScroll: true });
    show();
  },
});

/** What is known about a trade. Escape, the button and a click beside the panel close it. */
export default function SignalDetail({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Text selected with the mouse may end outside the panel; only a press that also began there closes it. */
  const pressedOutside = useRef(false);
  const { ticker, company, reason, heading, note, facts } = detail;

  // The dialog closes by itself; nothing behind it may.
  useEscape(true, () => {});
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.detail}
      aria-labelledby="signal-detail"
      onClose={onClose}
      onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
      onClick={(e) => pressedOutside.current && e.target === e.currentTarget && dialog.current!.close()}
    >
      <div className={styles.detailPanel}>
        <div className={styles.detailHead}>
          <div>
            <h3 id="signal-detail">
              {company} <span>{ticker}</span>
            </h3>
            <p>{heading}</p>
          </div>
          <button type="button" className={styles.square} aria-label="Close" onClick={() => dialog.current!.close()}>
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} />
          </button>
        </div>
        {note && (
          <div className={styles.detailText}>
            <h4>{note.title}</h4>
            <p>{note.text}</p>
          </div>
        )}
        <div className={styles.detailText}>
          <h4>Reason</h4>
          {/* What somebody wrote may end with a dot of its own. */}
          <p>{/[.!?]$/.test(reason.text) ? reason.text : `${reason.text}.`}</p>
        </div>
        <dl className={styles.detailFacts}>
          {facts.map(({ name, value, tone }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd className={tone && styles[tone]}>{value}</dd>
            </div>
          ))}
          {reason.url && (
            <div>
              <dt>Source</dt>
              <dd>
                <a href={reason.url} target="_blank" rel="noopener noreferrer">
                  Filing at the SEC
                  <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.75} aria-hidden />
                </a>
              </dd>
            </div>
          )}
          <div>
            <dt>Company</dt>
            <dd>
              <Link href={companyPath(ticker)} prefetch={false}>
                All its events
              </Link>
            </dd>
          </div>
        </dl>
      </div>
    </dialog>
  );
}
