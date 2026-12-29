import type { ReactNode } from "react";
import Following, { Corrections } from "./Following";
import TradeLog, { passedLog } from "./TradeLog";
import Value from "./Value";
import type { Overview } from "./overview";
import styles from "./overview.module.css";

type Props = {
  portfolio: Overview;
  /** The list of followed companies. */
  following?: ReactNode;
  /** What can be done first (first/First.tsx). */
  first?: ReactNode;
  /** When the events of a workflow happened last. */
  last?: (workflow: string) => ReactNode;
};

/** The page before the first trade: how to get one, or what the workflows that are on still wait for. */
export default function EmptyPortfolio({ portfolio, following, first, last }: Props) {
  const { value, waiting, coming, corrected, passed, passedCount } = portfolio;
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
            <span>{waiting.length > 0 ? "No trade yet." : "Your line starts with the first trade."}</span> {waiting.length > 0 ? "A workflow only acts on events that come after it was turned on." : "It is virtual money, so try something."}
          </p>
        </div>
        <div className={`${styles.chart} ${styles.still}`} aria-hidden>
          <span />
        </div>
      </section>
      <Corrections texts={corrected} />
      {waiting.length + coming.signals.length > 0 && (
        <section className={`${styles.panel} ${styles.more}`} aria-label="Waiting for">
          <h2>Waiting for</h2>
          <Following portfolio={portfolio} last={last} />
        </section>
      )}
      {following}
      {first}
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
