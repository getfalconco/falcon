import ArrowRight02Icon from "@hugeicons/core-free-icons/ArrowRight02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import Following, { Corrections } from "./Following";
import TradeLog, { logOf } from "./TradeLog";
import Value from "./Value";
import type { Overview } from "./overview";
import styles from "./overview.module.css";

const WAYS = [
  { name: "Turn on a workflow", text: "Say what Falcon should watch for. Its trades appear here, with virtual money." },
  { name: "Start from an example", text: "Three simple workflows you can open, change and turn on." },
];

/** The page before the first trade: how to get one, or what the workflows that are on still wait for. */
export default function EmptyPortfolio({ portfolio }: { portfolio: Overview }) {
  const { value, waiting, corrected, passed, passedCount } = portfolio;
  return (
    <div className={styles.page}>
      <h1>Portfolio</h1>
      <Value dollars={value} />
      <p className={styles.summary}>All of it is cash, and virtual money.</p>
      <div className={`${styles.chart} ${styles.still}`} aria-hidden>
        <span />
      </div>
      <Corrections texts={corrected} />
      <h2 className={styles.first}>{waiting.length > 0 ? "No trade yet. A workflow only acts on events that come after it was turned on." : "Your line starts with the first trade. It is virtual money, so try something."}</h2>
      <Following portfolio={portfolio} />
      {waiting.length === 0 && (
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
      )}
      {passedCount > 0 && (
        <section aria-label="Signals without a trade">
          <div className={styles.title}>
            <h2>
              Signals without a trade <span>{passedCount.toLocaleString("en-US")}</span>
            </h2>
          </div>
          <TradeLog log={logOf({ positions: [], closed: [], passed })} />
        </section>
      )}
    </div>
  );
}
