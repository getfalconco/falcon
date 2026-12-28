"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./portfolio.module.css";
import { useEscape } from "./useEscape";

export type Option = {
  id: string;
  name: string;
  on: boolean;
  /** Shown on the right. */
  aside?: ReactNode;
  /** Why it cannot be chosen now, or shows nothing. */
  off?: string;
};

type Props = {
  name: string;
  /** Groups are divided by a line. The names of the chosen ones go on the button. */
  groups: { label: string; options: Option[] }[];
  /** An option above the others that stands for all of them. */
  all?: string;
  /** A quiet line under the options. */
  note?: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onToggle: (id: string) => void;
  onAll?: (on: boolean) => void;
  onClear: () => void;
};

const Check = ({ on }: { on: boolean | "mixed" }) => (
  <span className={styles.check} data-on={on === true || undefined} aria-hidden>
    {on === true && <HugeiconsIcon icon={Tick02Icon} size={11} strokeWidth={2.75} />}
    {on === "mixed" && <span className={styles.some} />}
  </span>
);

/** A button of the chart's toolbar with its menu of checkboxes. */
export default function ChartMenu({ name, groups, all, note, open, onOpen, onToggle, onAll, onClear }: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const options = groups.flatMap((g) => g.options);
  const chosen = options.filter((o) => o.on);

  useEscape(open, () => {
    onOpen(false);
    button.current!.focus();
  });

  // Under the button, but inside the toolbar, whichever way either of them is scrolled or resized.
  useLayoutEffect(() => {
    if (!open) return;
    const row = button.current!.parentElement!;
    const toolbar = menu.current!.offsetParent!;
    const update = () => {
      const [b, t] = [button.current!.getBoundingClientRect(), toolbar.getBoundingClientRect()];
      setPlace({ left: Math.max(0, Math.min(b.left - t.left, t.width - menu.current!.offsetWidth)), top: b.bottom - t.top + 5 });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    observer.observe(button.current!);
    observer.observe(menu.current!);
    row.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Kept here: when the page is left, the refs are empty a moment before the listener is gone.
    const [card, opener] = [menu.current!, button.current!];
    (card.querySelector<HTMLElement>("[role^=menuitem]") ?? card).focus({ preventScroll: true });
    const onPointerDown = (e: PointerEvent) => {
      if (!card.contains(e.target as Node) && !opener.contains(e.target as Node)) onOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // Once per opening; onOpen does the same in every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined || items.length === 0) return;
    e.preventDefault();
    items[(to + items.length) % items.length].focus();
  };

  const item = { type: "button", tabIndex: -1 } as const;
  const everything = chosen.length === options.length;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.filter}
        data-on={chosen.length > 0 || undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={chosen.length === 1 ? `${name}: ${chosen[0].name}` : undefined}
        onClick={() => onOpen(!open)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" || open) return;
          e.preventDefault();
          onOpen(true);
        }}
      >
        {chosen.length === 0 ? name : chosen.length === 1 ? chosen[0].name : `${name}: ${chosen.length}`}
        <HugeiconsIcon icon={ArrowDown01Icon} size={11} strokeWidth={2} />
      </button>
      {open && (
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={name}
          tabIndex={-1}
          className={styles.menu}
          // Not hidden before it has its place: its first option could not take the focus then.
          style={place ?? { opacity: 0 }}
          onKeyDown={onKeyDown}
          // Tab leaves for the next button, and the menu closes behind it.
          onBlur={(e) => e.relatedTarget && e.relatedTarget !== button.current && !e.currentTarget.contains(e.relatedTarget) && onOpen(false)}
        >
          {options.length === 0 ? (
            <p className={styles.menuNote}>Nothing to choose yet</p>
          ) : (
            <>
              {all && (
                <div className={styles.menuGroup}>
                  <button {...item} role="menuitemcheckbox" aria-checked={everything ? true : chosen.length > 0 ? "mixed" : false} onClick={() => onAll?.(!everything)}>
                    <Check on={everything ? true : chosen.length > 0 ? "mixed" : false} />
                    <span className={styles.optionName}>{all}</span>
                  </button>
                </div>
              )}
              {groups
                .filter((g) => g.options.length > 0)
                .map(({ label, options }) => (
                  <div key={label} role="group" aria-label={label} className={styles.menuGroup}>
                    {options.map((o) => (
                      <button key={o.id} {...item} role="menuitemcheckbox" aria-checked={o.on} aria-disabled={(o.off && !o.on) || undefined} onClick={() => (!o.off || o.on) && onToggle(o.id)}>
                        <Check on={o.on} />
                        <span className={styles.optionName}>
                          {o.name}
                          {o.off && <small>{o.off}</small>}
                        </span>
                        {o.aside !== undefined && <span className={styles.aside}>{o.aside}</span>}
                      </button>
                    ))}
                  </div>
                ))}
              {note && <p className={styles.menuNote}>{note}</p>}
              <div className={styles.menuGroup}>
                <button {...item} role="menuitem" aria-disabled={chosen.length === 0 || undefined} onClick={() => chosen.length > 0 && onClear()}>
                  Clear
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
