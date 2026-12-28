"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";
import { fullTime, webAddress, type Signal } from "./portfolio";
import styles from "./portfolio.module.css";
import { useEscape } from "./useEscape";

export type Detail = {
  signal: Signal;
  /** What happened and when, like "Sell on Nov 17, 2026". */
  heading: string;
  /** Anything to say besides the reason for the trade. */
  note?: { title: string; text: string };
  facts: { name: string; value: string; tone?: string }[];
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

/** The signal behind a trade or a position. Escape, the button and a click beside the panel close it. */
export default function SignalDetail({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Text selected with the mouse may end outside the panel; only a press that also began there closes it. */
  const pressedOutside = useRef(false);
  const { signal, heading, note, facts } = detail;
  const { sourceUrl } = signal;
  const source = sourceUrl ? webAddress(sourceUrl) : null;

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
              <span className={`${styles.ticker} ${styles.flat}`}>{signal.ticker}</span>
              {signal.company}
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
          <p>{signal.reason}</p>
        </div>
        <dl className={styles.detailFacts}>
          {[
            { name: "Direction", value: signal.direction === "long" ? "Long" : "Short" },
            { name: "Horizon", value: `${signal.horizonDays} trading days` },
            { name: "Decided", value: `${fullTime(signal.lockedAt)} New York` },
            ...facts,
          ].map(({ name, value, tone }: Detail["facts"][number]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd className={tone}>{value}</dd>
            </div>
          ))}
          {sourceUrl && (
            <div>
              <dt>Source</dt>
              <dd>
                {source ? (
                  <a href={source.href} target="_blank" rel="noopener noreferrer">
                    {source.host + source.pathname}
                    <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.75} aria-hidden />
                  </a>
                ) : (
                  sourceUrl
                )}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </dialog>
  );
}
