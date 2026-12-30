import Value from "./Value";
import Card from "./card/Card";
import type { Overview } from "./overview";
import styles from "./overview.module.css";

/** The page before the first trade. */
export default function EmptyPortfolio({ portfolio }: { portfolio: Overview }) {
  const { value, waiting, coming } = portfolio;
  const waits = waiting || coming.signals.length > 0;
  return (
    <div className={styles.page}>
      <section className={`${styles.panel} ${styles.main}`} aria-label="Value">
        <div className={styles.top}>
          <div>
            <h1>Portfolio</h1>
            <Value dollars={value} />
          </div>
          <p className={styles.said}>
            <span>No trade yet</span>
            {waits && (waiting ? ", waiting for a new event" : ", opens at the next market open if there is room")}
          </p>
        </div>
        <div className={`${styles.chart} ${styles.still}`} aria-hidden>
          <span />
        </div>
      </section>
      <Card portfolio={portfolio} />
    </div>
  );
}
