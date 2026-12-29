import ArrowRight02Icon from "@hugeicons/core-free-icons/ArrowRight02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import type { ReactNode } from "react";
import Following, { Corrections } from "./Following";
import TradeLog, { passedLog } from "./TradeLog";
import Value from "./Value";
import type { Overview } from "./overview";
import styles from "./overview.module.css";

const WAYS = [
  { name: "Turn on a workflow", text: "Say what Falcon should watch for. Its trades appear here, with virtual money." },
  { name: "Start from an example", text: "Three simple workflows you can open, change and turn on." },
];

/** The page before the first trade: how to get one, or what the workflows that are on still wait for. */
export default function EmptyPortfolio({ portfolio, following }: { portfolio: Overview; /** The list of followed companies. */ following?: ReactNode }) {
  const { value, waiting, coming, corrected, passed, passedCount } = portfolio;
  const waits = waiting.length + coming.signals.length > 0;
  return (
    <div className={styles.page}>
      <section className={`${styles.panel} ${styles.main}`} aria-label="Value">
        <div className={styles.top}>
          <div>
            <h1>Portfolio</h1>
            <Value dollars={value} />
            <p className={styles.summary}>All of it is cash, and virtual money.</p>
          </div>
          <p className={styles.said}>
            <span>{waits ? "No trade yet." : "Your line starts with the first trade."}</span>{" "}
            {waiting.length > 0 ? "A workflow only acts on events that come after it was turned on." : waits ? "What you decided on opens at the next market open, if there is room." : "It is virtual money, so try something."}
          </p>
        </div>
        <div className={`${styles.chart} ${styles.still}`} aria-hidden>
          <span />
        </div>
      </section>
      <Corrections texts={corrected} />
      {waits && (
        <section className={`${styles.panel} ${styles.more}`} aria-label="Waiting for">
          <h2>Waiting for</h2>
          <Following portfolio={portfolio} />
        </section>
      )}
      {following}
      {!waits && (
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
        <section className={`${styles.panel} ${styles.more}`} aria-label="Signals without a trade">
          <h2>
            Signals without a trade <span>{passedCount.toLocaleString("en-US")}</span>
          </h2>
          <TradeLog log={passedLog(passed)} />
          {passed.length < passedCount && <p className={styles.none}>The newest {passed.length} are listed.</p>}
        </section>
      )}
    </div>
  );
}
