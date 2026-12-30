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
            <span>{waits ? "No trade yet." : "Your line starts with the first trade."}</span>
            {waits && (waiting ? " A workflow only acts on events that come after it was turned on." : " What you decided on opens at the next market open, if there is room.")}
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
