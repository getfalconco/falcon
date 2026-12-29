import type { Overview } from "./overview";
import styles from "./overview.module.css";
import { money, ratio } from "./portfolio";

/** How much of the value is in the market. A square is one percent of it; with shorts it can be more than a hundred. */
export default function InMarket({ portfolio: { value, cash, invested } }: { portfolio: Pick<Overview, "value" | "cash" | "invested"> }) {
  const [long, short] = [invested.long, invested.short].map((n) => Math.round(100 * ratio(n, value)));
  const all = long + short;
  const some = invested.long + invested.short > 0;
  const kinds = [long > 0 && `${long}% in stocks you bought`, short > 0 && `${short}% in shorts`].filter(Boolean).join(", ");
  return (
    <section className={`${styles.panel} ${styles.market}`} aria-labelledby="market">
      <h2 id="market">{all > 0 ? `${all}% of it is in the market` : some ? "Less than 1% of it is in the market" : "None of it is in the market"}</h2>
      <p className={styles.under}>{kinds ? `${kinds}.` : some ? "The rest is cash." : "All of it is cash."}</p>
      <div className={styles.squares} role="img" aria-label={`${long} squares for stocks you bought, ${short} for shorts, ${Math.max(0, 100 - all)} not in the market`}>
        {Array.from({ length: Math.max(100, all) }, (_, i) => (
          <span key={i} data-kind={i < long ? "long" : i < all ? "short" : undefined} />
        ))}
      </div>
      <div className={styles.legend}>
        <p>
          {money(cash, { decimals: 0 })} in cash{invested.short > 0 && ", with what the shorts brought in"}
        </p>
        <ul aria-hidden>
          <li data-kind="long">Bought</li>
          <li data-kind="short">Short</li>
          <li>Not in the market</li>
        </ul>
      </div>
    </section>
  );
}
