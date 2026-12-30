import styles from "./overview.module.css";
import { money } from "./portfolio";

/** The big number, its cents in grey. */
export default function Value({ dollars }: { dollars: number }) {
  const [whole, cents] = money(dollars).split(".");
  return (
    <p className={styles.value}>
      {whole}
      <span>.{cents}</span>
    </p>
  );
}
