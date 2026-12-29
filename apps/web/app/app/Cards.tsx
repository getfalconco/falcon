import { LINE_BOX } from "./chart-line";
import { ASK_ANALYST } from "./ask-analyst";
import type { Held, Overview } from "./overview";
import styles from "./overview.module.css";
import { direction, money } from "./portfolio";

/** The small line of a stock over the width of its card, with the area below it. The same drawing as in the table. */
function Area({ line }: { line: string }) {
  const { width, height } = LINE_BOX;
  const bottom = height + 3.5;
  return (
    <svg className={styles.area} viewBox={`1 -1.3 ${width - 2} ${bottom + 1.3}`} preserveAspectRatio="none" aria-hidden>
      <path d={`${line}L${width - 1} ${bottom}L1 ${bottom}Z`} />
      <path d={line} />
    </svg>
  );
}

type Props = { portfolio: Pick<Overview, "cards" | "positions">; analyst: boolean; onOpen: (position: Held) => void };

/** At most three positions with a reason to look at them (telling.ts). Without one there is nothing here. */
export default function Cards({ portfolio: { cards, positions }, analyst, onOpen }: Props) {
  if (cards.length === 0) return null;
  return (
    <section className={styles.first} aria-labelledby="look-first">
      <h2 id="look-first">Look at these first</h2>
      <div>
        {cards.map(({ id, title, text, url }) => {
          const p = positions.find((held) => held.id === id)!;
          const profit = money(p.profit, { plus: true, decimals: 0 });
          return (
            <article key={id} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.ticker}>{p.ticker}</span>
                <span className={styles.name}>{p.name}</span>
                <span className={styles[direction(profit)]}>{profit}</span>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
              <div className={styles.cardLinks}>
                {analyst ? (
                  <button type="button" onClick={() => window.dispatchEvent(new Event(ASK_ANALYST))}>
                    Ask Analyst
                  </button>
                ) : (
                  <button type="button" aria-haspopup="dialog" aria-label={`Show the trade in ${p.name}`} onClick={() => onOpen(p)}>
                    Show the trade
                  </button>
                )}
                {url && (
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    Filing at the SEC
                  </a>
                )}
              </div>
              {p.line && (
                <div className={styles[direction(profit)]}>
                  <Area line={p.line} />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
