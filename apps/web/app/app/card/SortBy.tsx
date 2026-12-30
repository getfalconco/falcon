"use client";

import ArrowUpDownIcon from "@hugeicons/core-free-icons/ArrowUpDownIcon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useEscape } from "../useEscape";
import css from "./card.module.css";

/** A button with a small menu of the ways to sort a list. */
export default function SortBy<T extends string>({ all, value, onChange }: { all: Record<T, string>; value: T; onChange: (value: T) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    button.current!.focus({ preventScroll: true });
  };
  useEscape(open, close);
  useEffect(() => {
    if (!open) return;
    box.current!.querySelector<HTMLElement>("[aria-checked=true]")!.focus({ preventScroll: true });
    const onPointerDown = (e: PointerEvent) => !box.current!.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") return setOpen(false);
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const now = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: now + 1, ArrowUp: now - 1 + items.length, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    items[to % items.length].focus();
  };
  return (
    <div className={css.sort} ref={box}>
      <button ref={button} type="button" className={css.sortBy} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <HugeiconsIcon icon={ArrowUpDownIcon} size={14} strokeWidth={1.75} aria-hidden />
        Sort by
      </button>
      {open && (
        <div role="menu" aria-label="Sort by" className={css.menu} onKeyDown={onKeyDown}>
          {(Object.keys(all) as T[]).map((key) => (
            <button
              key={key}
              type="button"
              role="menuitemradio"
              aria-checked={key === value}
              tabIndex={-1}
              onClick={() => {
                close();
                onChange(key);
              }}
            >
              {all[key]}
              {key === value && <HugeiconsIcon icon={Tick02Icon} size={16} strokeWidth={2} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
