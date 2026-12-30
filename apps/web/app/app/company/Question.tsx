"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState, type ReactNode } from "react";
import styles from "./company.module.css";

/** One row: a question, its answer in a line and as a small picture, and more of it after a click. Several can be open. */
export default function Question({ title, answer, picture, open: first = false, children }: { title: string; answer: string; picture?: ReactNode; open?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  const row = (
    <>
      <span>{title}</span>
      <span>{answer}</span>
      <span className={styles.picture} aria-hidden>
        {picture}
      </span>
    </>
  );
  // What nothing more is known of has nothing to open.
  if (!children)
    return (
      <div className={styles.question}>
        <h2>{row}</h2>
      </div>
    );
  return (
    <div className={styles.question}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          {row}
          <HugeiconsIcon icon={ArrowDown01Icon} size={20} strokeWidth={1.6} aria-hidden />
        </button>
      </h2>
      {open && <div id={id}>{children}</div>}
    </div>
  );
}
