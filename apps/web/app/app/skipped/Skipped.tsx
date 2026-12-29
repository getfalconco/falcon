"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { shortDate } from "../portfolio";
import styles from "./skipped.module.css";
import { HOW, HOW_COMPARED, MORE, comparedOf, saidOf, sumOf, type Comparison, type Row, type Skips } from "./words";

export type Asked = { reason?: string; skip?: number; compare?: true };
/** Asks the server for a page of the list, or for the comparison. It has to stay the same as long as the question does. */
export type Ask = (asked: Asked, signal: AbortSignal) => Promise<Response>;

const PROBLEMS: Record<number, string> = { 401: "You are signed out. Reload the page to sign in again.", 503: "The market data is not there right now, so nothing can be counted.", 504: "This takes too long to count." };
type Loaded<T> = { data: T } | { problem: string };

const load = <T,>(ask: Ask, asked: Asked, signal: AbortSignal): Promise<Loaded<T>> =>
  ask(asked, signal)
    .then(async (r): Promise<Loaded<T>> => (r.ok ? { data: (await r.json()) as T } : { problem: PROBLEMS[r.status] ?? "This could not be counted right now." }))
    .catch(() => ({ problem: "The server could not be reached. Open it again to try once more." }));

/** Why signals led to no trade: the sum, each reason, and the signals themselves. Nothing of it is asked for before it is shown. */
export default function Skipped({ ask }: { ask: Ask }) {
  /** Everything here is of one question, and the list of one reason. */
  const [found, setFound] = useState<{ ask: Ask; first: Loaded<Skips>; reason?: string; total: number; rows: Row[] }>();
  const [compared, setCompared] = useState<{ ask: Ask; answer: Loaded<Comparison> }>();
  const [waits, setWaits] = useState(false);
  const running = useRef<AbortController>();
  const begin = useCallback(() => {
    running.current?.abort();
    return (running.current = new AbortController()).signal;
  }, []);

  useEffect(() => {
    const signal = begin();
    setWaits(false);
    void load<Skips>(ask, {}, signal).then((first) => !signal.aborted && setFound({ ask, first, ...("data" in first ? { total: first.data.total, rows: first.data.rows } : { total: 0, rows: [] }) }));
    return () => running.current?.abort();
  }, [ask, begin]);

  const now = found?.ask === ask ? found : undefined;
  const skips = now && "data" in now.first ? now.first.data : undefined;
  const mayCompare = skips?.compare === true;
  useEffect(() => {
    if (!mayCompare) return;
    const stop = new AbortController();
    void load<Comparison>(ask, { compare: true }, stop.signal).then((answer) => !stop.signal.aborted && setCompared({ ask, answer }));
    return () => stop.abort();
  }, [ask, mayCompare]);

  if (!now || !skips) {
    return (
      <p role="status" className={styles.wait}>
        {now && "problem" in now.first ? now.first.problem : "Counting what became of every signal..."}
      </p>
    );
  }

  const { reason, rows, total } = now;
  /** Another reason, or more of the same. */
  const list = async (reason: string | undefined, skip: number) => {
    const signal = begin();
    setWaits(true);
    const page = await load<Skips>(ask, { reason, skip }, signal);
    if (signal.aborted) return;
    setWaits(false);
    if ("data" in page) setFound({ ...now, reason, total: page.data.total, rows: skip === 0 ? page.data.rows : [...rows, ...page.data.rows] });
  };
  const answer = compared?.ask === ask ? compared.answer : undefined;
  const count = reason === undefined ? skips.signals - skips.trades : skips.reasons.find((r) => r.key === reason)!.count;
  return (
    <div className={styles.skipped}>
      <p className={styles.sum}>
        <b>{sumOf(skips)}</b> {saidOf(skips)}
      </p>
      {skips.reasons.length > 0 && (
        <table className={styles.reasons} aria-label="What stopped them">
          <thead>
            <tr>
              <th scope="col">What stopped them</th>
              <th scope="col">Signals</th>
              {mayCompare && <th scope="col">Against the trades</th>}
            </tr>
          </thead>
          <tbody>
            {skips.reasons.map((r) => (
              <tr key={r.key} data-on={reason === r.key || undefined}>
                <th scope="row">
                  <button type="button" aria-pressed={reason === r.key} onClick={() => list(reason === r.key ? undefined : r.key, 0)}>
                    {r.name}
                  </button>
                  {r.by && <span>{r.by}</span>}
                </th>
                <td>{r.count.toLocaleString("en-US")}</td>
                {mayCompare && <td>{!answer ? "Counting" : "problem" in answer ? "Not counted" : comparedOf(answer.data[r.key])}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {count > 0 && (
        <>
          <ul className={styles.list} aria-label="Skipped signals" aria-busy={waits}>
            {rows.map((r) => (
              <li key={r.id}>
                <span className={styles.stock}>
                  <b>{r.ticker}</b>
                  <span>{r.company}</span>
                </span>
                <span className={styles.what}>
                  <b>{r.text}</b>
                  <span>
                    {r.url ? (
                      <a href={r.url} target="_blank" rel="noopener noreferrer">
                        {r.event}
                      </a>
                    ) : (
                      r.event
                    )}
                  </span>
                  {r.by && <span>{r.by}</span>}
                </span>
                <span className={styles.day}>{shortDate(r.day)}</span>
              </li>
            ))}
          </ul>
          {rows.length < total && (
            <button type="button" className={styles.all} disabled={waits} onClick={() => list(reason, rows.length)}>
              {rows.length < MORE ? `Show all ${total.toLocaleString("en-US")}` : `Show ${Math.min(MORE, total - rows.length)} more of ${total.toLocaleString("en-US")}`}
            </button>
          )}
          {total < count && <p className={styles.small}>The newest {total.toLocaleString("en-US")} are listed. All {count.toLocaleString("en-US")} are counted.</p>}
        </>
      )}
      <details className={styles.small}>
        <summary>How this is counted</summary>
        {[...HOW, ...(mayCompare ? HOW_COMPARED : [])].map((text) => (
          <p key={text}>{text}</p>
        ))}
      </details>
    </div>
  );
}
