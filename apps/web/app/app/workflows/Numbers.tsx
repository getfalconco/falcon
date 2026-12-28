"use client";

import type { ReactNode } from "react";
import { direction, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import styles from "./workflows.module.css";

export { judged } from "./limits";
export * from "./words";

/** A labelled number, as in the Portfolio page's strip, or labelled words. */
export const Fact = ({ label, words, children }: { label: string; words?: boolean; children: ReactNode }) => (
  <div className={shared.metric}>
    <span className={shared.label}>{label}</span>
    <span className={words ? styles.words : shared.metricValue}>{children}</span>
  </div>
);

/** A signed percentage in its color: only for what enough trades stand behind. */
export function Tinted({ value }: { value: number | null }) {
  if (value === null) return <span className={styles.number}>n/a</span>;
  const shown = percent(value, { plus: true });
  return <span className={`${styles.number} ${shared[direction(shown)]}`}>{shown}</span>;
}

/** To the filing itself, in a tab of its own. */
export const SecLink = ({ url, name = "Filing at the SEC" }: { url: string; name?: string }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" className={styles.link}>
    {name}
  </a>
);
