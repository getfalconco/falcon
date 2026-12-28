import ArrowRight02Icon from "@hugeicons/core-free-icons/ArrowRight02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import Value from "./Value";
import styles from "./overview.module.css";

/** Workflows do not trade into the portfolio yet, so nothing here may say that they do. */
const WAYS = [
  { name: "Turn on a workflow", text: "Say what Falcon should watch for and what to do." },
  { name: "Start from an example", text: "Three simple workflows you can open, change and turn on." },
];

/** The page before the first trade. */
export default function EmptyPortfolio({ value }: { value: number }) {
  return (
    <div className={styles.page}>
      <h1>Portfolio</h1>
      <Value dollars={value} />
      <p className={styles.summary}>{value > 0 ? "All of it is cash." : "Nothing in it yet."}</p>
      <div className={`${styles.chart} ${styles.still}`} aria-hidden>
        <span />
      </div>
      <h2 className={styles.first}>Your line starts with the first trade. It is virtual money, so try something.</h2>
      <div className={styles.ways}>
        {WAYS.map(({ name, text }) => (
          <Link key={name} href="/workflows">
            <span>
              <b>{name}</b>
              {text}
            </span>
            <HugeiconsIcon icon={ArrowRight02Icon} size={20} strokeWidth={1.75} aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
