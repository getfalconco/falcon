import styles from "./numbers.module.css";
import type { Reading } from "./types";

const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
/** Only a difference that is clear has a color. */
const inkOf = ({ words }: NonNullable<Reading["later"]>) => (words.startsWith("ahead") ? styles.ahead : words.startsWith("behind") ? styles.behind : undefined);

function Row({ name, now, among, later, cases }: Reading) {
  return (
    <tr role="row">
      <th role="rowheader" scope="row">
        {name}
      </th>
      <td role="cell" className={styles.now}>
        {now ?? <span className={styles.quiet}>not known</span>}
      </td>
      <td role="cell" className={styles.among}>
        {among && (
          <span className={styles.place}>
            <span className={styles.track} aria-hidden="true">
              {/* The square is 12 wide and stays on the track. */}
              <span style={{ left: `calc(${among.at.toFixed(3)} * (100% - 12px))` }} />
            </span>
            <span className={styles.quiet}>{among.words}</span>
          </span>
        )}
      </td>
      <td role="cell" className={styles.later}>
        {now !== null && (
          <>
            <span className={styles.label}>20 days later, against similar</span>
            {later ? (
              <span>
                <b className={inkOf(later)}>{signed(later.percent)}</b> <span className={styles.quiet}>{later.words}</span>
              </span>
            ) : (
              <span className={styles.quiet}>too few cases</span>
            )}
          </>
        )}
      </td>
      <td role="cell" className={styles.cases}>
        {now !== null && (
          <>
            <span className={styles.label}>Cases</span>
            {cases.toLocaleString("en-US")}
          </>
        )}
      </td>
    </tr>
  );
}

/** Only where `maySeePrices` lets somebody in: all of it is worked out from prices. The roles are for phones, where the rows are no table to a browser. */
export function Numbers({ readings }: { readings: Reading[] }) {
  return (
    <section className={styles.numbers} aria-labelledby="the-numbers">
      <h2 id="the-numbers">The numbers</h2>
      <table role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Reading</th>
            <th role="columnheader" scope="col">Now</th>
            <th role="columnheader" scope="col">Among all stocks</th>
            <th role="columnheader" scope="col">20 days later, against similar</th>
            <th role="columnheader" scope="col">Cases</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {readings.map((r) => (
            <Row key={r.name} {...r} />
          ))}
        </tbody>
      </table>
    </section>
  );
}
