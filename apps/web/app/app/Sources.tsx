import type { CSSProperties } from "react";
import type { Overview } from "./overview";
import styles from "./overview.module.css";
import { direction, money } from "./portfolio";
import { stepsOf } from "./steps";

/** "+$960", and "+$12.3k" where the bars leave no room for more. */
const signed = (n: number, plus = true) => (Math.abs(n) < 10_000 ? money(n, { plus, decimals: 0 }) : `${money(n / 1000, { plus, decimals: 1 })}k`);

/** What each position brought, one bar after the other up to the result. */
export default function Sources({ sources: { total, parts, without } }: { sources: Overview["sources"] }) {
  const { steps, zero } = stepsOf(
    parts.map((p) => p.amount),
    total,
  );
  const bars = [...parts, { id: "total", label: "Total", name: "Total", amount: total }];
  const dollars = money(Math.abs(total), { decimals: 0 });
  return (
    <section className={`${styles.panel} ${styles.sources}`} aria-labelledby="sources">
      <h2 id="sources">{total === 0 ? "What each position brought" : total > 0 ? `Where the ${dollars} came from` : `Where the loss of ${dollars} came from`}</h2>
      {without && <p className={styles.under}>{without}</p>}
      <ul className={styles.steps} style={{ "--count": bars.length, "--zero": zero } as CSSProperties} data-below={zero < 0.999 || undefined}>
        {bars.map(({ id, label, name, amount }, i) => (
          <li key={id} style={{ "--top": steps[i].top, "--size": steps[i].size } as CSSProperties} data-tone={id === "total" ? "total" : direction(signed(amount))}>
            <span className={styles.stepName} title={name}>
              {label}
            </span>
            <span className={styles.stepBar} aria-hidden />
            <span className={styles.stepAmount}>{signed(amount, id !== "total")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
