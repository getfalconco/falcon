"use client";

import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import shared from "../portfolio.module.css";
import { useEscape } from "../useEscape";
import styles from "./workflows.module.css";

export type MenuItem = { name: string; /** A quiet line under the name. */ more?: string; /** Shows a tick box. */ on?: boolean; /** Shown, but it does nothing. */ off?: boolean; act: () => void };
export type MenuGroup = { label: string; items: MenuItem[]; /** Shown instead of no items, or under them. */ note?: string };
/** `at` is a point of the window; the menu opens to the right of it and below. `from` is the id of the button it belongs to. */
export type MenuState = { label: string; at: { x: number; y: number }; from?: string; groups: MenuGroup[]; /** Starts with a field to search the items by name. */ search?: boolean };

/** The menu of a button opens just below it. */
export const below = (button: Element) => {
  const { left, bottom } = button.getBoundingClientRect();
  return { at: { x: left, y: bottom + 5 }, from: button.id };
};

/** What tells a button's readers, and its styles, that it has a menu and whether that is open. */
export const opens = (id: string, openFrom: string | undefined) => ({ id, "aria-haspopup": "menu", "aria-expanded": openFrom === id }) as const;

const EDGE = 12;

/** One menu for the whole page, always inside the window and never cut off by the canvas. */
export default function Menu({ menu: { label, at, groups, search }, onClose }: { menu: MenuState; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [sought, setSought] = useState("");
  const words = sought.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length === 0 ? groups : groups.map((g) => ({ ...g, items: g.items.filter(({ name }) => words.every((w) => `${name} ${g.label}`.toLowerCase().includes(w))) })).filter((g) => g.items.length > 0);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = () => {
    onClose();
    opener?.focus({ preventScroll: true });
  };
  useEscape(true, close);

  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = box.current!;
    setPlace({ left: Math.max(EDGE, Math.min(at.x, window.innerWidth - offsetWidth - EDGE)), top: Math.max(EDGE, Math.min(at.y, window.innerHeight - offsetHeight - EDGE)) });
  }, [at.x, at.y]);

  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    (box.current!.querySelector<HTMLElement>("input") ?? box.current!.querySelector<HTMLElement>("[role^=menuitem]") ?? box.current!).focus({ preventScroll: true });
    const onPointerDown = (e: PointerEvent) => {
      // The button that opened it closes it by itself.
      const onOpener = opener !== document.body && opener?.contains(e.target as Node);
      if (!onOpener && !box.current!.contains(e.target as Node)) latest.current();
    };
    // Before the canvas, which keeps some of these to itself.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [opener]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") return close();
    const items = [...box.current!.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    const now = items.indexOf(document.activeElement as HTMLElement);
    if (now < 0 && search) {
      // In the field Home and End are for the text, and Enter takes the first one found.
      if (e.key === "Home" || e.key === "End") return;
      if (e.key === "Enter" && words.length > 0) {
        e.preventDefault();
        return items.find((i) => i.ariaDisabled !== "true")?.click();
      }
    }
    // Upwards from the first one is the field again.
    if (now === 0 && e.key === "ArrowUp" && search) {
      e.preventDefault();
      return box.current!.querySelector("input")!.focus();
    }
    const to = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined || items.length === 0) return;
    e.preventDefault();
    items[(to + items.length) % items.length].focus();
  };

  const list = found.map(({ label, items, note }) => (
    <div key={label} role="group" aria-label={label} className={shared.menuGroup}>
      <p className={styles.menuLabel} aria-hidden>
        {label}
      </p>
      {items.map(({ name, more, on, off, act }) => (
        <button
          key={name}
          type="button"
          tabIndex={-1}
          role={on === undefined ? "menuitem" : "menuitemcheckbox"}
          aria-checked={on}
          aria-disabled={off || undefined}
          onClick={() => {
            if (off) return;
            close();
            act();
          }}
        >
          {on !== undefined && (
            <span className={shared.check} data-on={on || undefined} aria-hidden>
              {on && <HugeiconsIcon icon={Tick02Icon} size={11} strokeWidth={2.75} />}
            </span>
          )}
          <span className={shared.optionName}>
            {name}
            {more && <small>{more}</small>}
          </span>
        </button>
      ))}
      {note && <p className={styles.menuNote}>{note}</p>}
    </div>
  ));
  const frame = { ref: box, "aria-label": label, tabIndex: -1, className: `${shared.menu} ${styles.menu}`, style: { position: "fixed", ...(place ?? { left: 0, top: 0, opacity: 0 }) }, onKeyDown } as const;
  if (!search) {
    return (
      <div {...frame} role="menu">
        {list}
      </div>
    );
  }
  return (
    <div {...frame} role="dialog">
      <label className={styles.search}>
        <HugeiconsIcon icon={Search01Icon} size={13} strokeWidth={1.75} aria-hidden />
        <input type="text" aria-label="Search boxes" placeholder="Search" autoComplete="off" spellCheck={false} value={sought} onChange={(e) => setSought(e.target.value)} />
      </label>
      <div role="menu" aria-label={label}>
        {list}
      </div>
      <p role="status" className={found.length > 0 ? styles.unseen : styles.menuNote}>
        {found.length > 0 ? (words.length > 0 ? `${found.reduce((sum, g) => sum + g.items.length, 0)} found` : "") : "Nothing found"}
      </p>
    </div>
  );
}
