"use client";

import MinusSignIcon from "@hugeicons/core-free-icons/MinusSignIcon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";
import { tradeKey } from "./TradeLog";
import { bringsMoney } from "./choices";
import { fullDate, money, type Trade } from "./portfolio";
import styles from "./portfolio.module.css";

/** Trades at about the same place on the line, under the key of the first. */
export type Mark = { key: string; x: number; y: number; trades: Trade[] };

const what = (t: Trade) => `${t.action} ${t.signal.ticker} at ${money(t.price!)} on ${fullDate(t.date)}`;

/** Money in: a filled circle with a plus. Money out: an open one with a minus. Several trades: their number. */
export function MoneySign({ way }: { way: "in" | "out" }) {
  return (
    <span className={styles.sign} data-money={way} role="img" aria-label={`Money ${way}`} title={`Money ${way}`}>
      <HugeiconsIcon icon={way === "in" ? PlusSignIcon : MinusSignIcon} size={10} strokeWidth={3} />
    </span>
  );
}

/** Most trades a card shows before the group is opened. */
const SHOWN = 4;
const CARD_WIDTH = 248;

type Props = {
  marks: Mark[];
  /** The one under the pointer or the keyboard, and the group whose trades can be picked from. */
  near: string | null;
  opened: string | null;
  width: number;
  onNear: (key: string | null) => void;
  onActivate: (mark: Mark) => void;
  onClose: () => void;
  onOpenTrade: (key: string) => void;
};

/** The circles on the line. The pointer goes through them to the chart, which knows where they are, so a drag can start on one. */
export default function TradeMarkers({ marks, near, opened, width, onNear, onActivate, onClose, onOpenTrade }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const card = marks.find((m) => m.key === (opened ?? near));

  useEffect(() => {
    if (!opened) return;
    list.current?.querySelector("button")?.focus({ preventScroll: true });
    // A press anywhere else closes the group, but not one in the detail opened from it.
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!list.current?.contains(target) && !target.closest("dialog")) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // Once per opening; onClose does the same in every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  return (
    <>
      {marks.map((mark) => {
        const { key, x, y, trades } = mark;
        const ways = new Set(trades.map((t) => (bringsMoney(t) ? "in" : "out")));
        const way = ways.size > 1 ? "both" : [...ways][0];
        return (
          <button
            key={key}
            type="button"
            data-mark={key}
            data-money={way}
            className={`${styles.sign} ${styles.mark}`}
            style={{ left: x, top: y }}
            aria-haspopup="dialog"
            aria-label={trades.length === 1 ? `${what(trades[0])}, details` : `${trades.length} trades: ${trades.map(what).join("; ")}`}
            onFocus={() => onNear(key)}
            onBlur={() => onNear(null)}
            onClick={() => onActivate(mark)}
          >
            {trades.length > 1 ? trades.length : <HugeiconsIcon icon={way === "in" ? PlusSignIcon : MinusSignIcon} size={10} strokeWidth={3} />}
          </button>
        );
      })}
      {card && (
        <div
          ref={list}
          className={styles.markCard}
          data-opened={opened !== null || undefined}
          role={opened ? "group" : undefined}
          aria-label={opened ? "Trades" : undefined}
          aria-hidden={opened ? undefined : true}
          style={{
            left: Math.max(0, Math.min(width - CARD_WIDTH, card.x - CARD_WIDTH / 2)),
            width: CARD_WIDTH,
            // Over the marker, or under it near the top.
            ...(card.y > 28 + 22 * Math.min(card.trades.length, SHOWN + 1) ? { top: card.y - 14, transform: "translateY(-100%)" } : { top: card.y + 14 }),
          }}
        >
          {(opened ? card.trades : card.trades.slice(0, card.trades.length > SHOWN + 1 ? SHOWN : SHOWN + 1)).map((t) => {
            const content = (
              <>
                <MoneySign way={bringsMoney(t) ? "in" : "out"} />
                <b>{t.signal.ticker}</b> {t.action} {money(t.price!)}
                <span>{fullDate(t.date)}</span>
              </>
            );
            return opened ? (
              <button key={tradeKey(t)} type="button" aria-haspopup="dialog" aria-label={`${what(t)}, details`} onClick={() => onOpenTrade(tradeKey(t))}>
                {content}
              </button>
            ) : (
              <div key={tradeKey(t)}>{content}</div>
            );
          })}
          {!opened && card.trades.length > SHOWN + 1 && <div>and {card.trades.length - SHOWN} more</div>}
        </div>
      )}
    </>
  );
}
