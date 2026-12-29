import Link from "next/link";
import type { Overview } from "./overview";
import styles from "./overview.module.css";
import { shortDate } from "./portfolio";
import { plural } from "./workflows/words";

/** What was shown before and is different now, for a trade may not change without a word. */
export function Corrections({ texts: [newest, ...older] }: { texts: string[] }) {
  if (!newest) return null;
  return (
    <div className={styles.corrections} role="note">
      <p>{newest}</p>
      {older.length > 0 && (
        <details>
          <summary>{plural(older.length, "earlier correction")}</summary>
          {older.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </details>
      )}
    </div>
  );
}

/** What the workflows wait for, and what already waits for the next open. It explains days without trades. */
export default function Following({ portfolio: { waiting, coming, next, days } }: { portfolio: Overview }) {
  if (waiting.length === 0 && coming.signals.length === 0) return null;
  const last = days.at(-1);
  return (
    <section aria-label="Waiting">
      <div className={styles.title}>
        <h2>Waiting for</h2>
        <span>
          {last && `Counted to the close on ${shortDate(last.date)}. `}
          {next && `Next open on ${shortDate(next)}.`}
        </span>
      </div>
      <ul className={styles.waiting}>
        {coming.signals.map((s) => (
          <li key={s.id}>
            <b>
              {s.ticker} {coming.day ? `at the open on ${shortDate(coming.day)}` : "at the next open"}
            </b>
            <p>
              {s.reason.text}. {s.by.name} wants to {s.short ? "short" : "buy"} it, if there is room.
            </p>
          </li>
        ))}
        {waiting.map((w) => (
          <li key={w.id}>
            <b>
              <Link href="/workflows">{w.name}</Link>
            </b>
            {w.waits.map((text, i) => (
              <p key={i}>{text}.</p>
            ))}
            {w.rate && <p>{w.rate}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
