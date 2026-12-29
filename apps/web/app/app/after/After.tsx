"use client";

import { useEffect, useState } from "react";
import styles from "./after.module.css";
import { likeOf, type After as Data, type Kind } from "./kinds";
import { PAST, howCounted, howOften, share, verdictOf, whatCame, whyWider } from "./say";

/** Null: it could not be read. The browser keeps nothing; the server has each answer ready after the first time. */
function useAfter(question: string) {
  const [answer, setAnswer] = useState<{ question: string; data: Data | null }>();
  useEffect(() => {
    const stop = new AbortController();
    fetch(`/events/after?${question}`, { signal: stop.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
      .catch(() => null)
      .then((data) => !stop.signal.aborted && setAnswer({ question, data }));
    return () => stop.abort();
  }, [question]);
  return answer?.question === question ? answer.data : undefined;
}

export function AfterText({ data }: { data: Data }) {
  const wider = whyWider(data);
  // With too few cases everywhere there is only their number.
  return (
    <>
      <p>
        {howOften(data)} <b>{whatCame(data)}</b>
      </p>
      {wider && <p>{wider}</p>}
      {data.rows.some((r) => r.shown) && (
        <>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Trading days after</th>
                <th scope="col">Middle case</th>
                <th scope="col">Half of them between</th>
                <th scope="col">Cases</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map(({ days, cases, shown }) => (
                <tr key={days}>
                  <th scope="row">
                    {days}
                    <span>{verdictOf(shown)}</span>
                  </th>
                  <td>{shown ? share(shown.middle, true) : "-"}</td>
                  <td>{shown ? `${share(shown.low, true)} and ${share(shown.high, true)}` : "-"}</td>
                  <td>{cases.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.small}>Percent ahead of similar companies, after costs. {PAST}</p>
        </>
      )}
      <details className={styles.small}>
        <summary>How this is counted</summary>
        {howCounted(data).map((text) => (
          <p key={text}>{text}</p>
        ))}
      </details>
    </>
  );
}

/** What came after past events of one kind, asked for when this is shown. `at`: the moment whose size of the company counts, else now. */
export function AfterKind({ kind, cik, at }: { kind: Kind; cik: string; at?: string }) {
  const data = useAfter(new URLSearchParams({ kind, cik, ...(at && { at }) }).toString());
  if (data) return <AfterText data={data} />;
  return (
    <p role="status" className={styles.wait}>
      {data === null ? "This could not be counted right now." : "Counting past events..."}
    </p>
  );
}

type Filed = Parameters<typeof likeOf>[0] & { cik: string | null; acceptedAt: string };
/** In the panel of an event: of several filings in one the first that can be counted. */
export default function AfterEvent({ events }: { events: Filed[] }) {
  const counted = events.find((e) => "kind" in likeOf(e)) ?? events[0];
  const like = likeOf(counted);
  return (
    <section className={styles.after}>
      <h4>After events like this one</h4>
      {"kind" in like ? <AfterKind kind={like.kind} cik={counted.cik ?? ""} at={counted.acceptedAt} /> : <p>{like.not}</p>}
    </section>
  );
}
