"use client";

import { useState } from "react";
import { AfterKind } from "./After";
import styles from "./after.module.css";
import { KINDS, type Kind } from "./kinds";

/** One kind of event, opened by a click. It is asked for when it is opened for the first time. */
function Fold({ kind, last, cik, first }: { kind: Kind; last: string; cik: string; first: boolean }) {
  const [asked, setAsked] = useState(first);
  return (
    <details className={styles.fold} open={first} onToggle={(e) => e.currentTarget.open && setAsked(true)}>
      <summary>
        <b>{KINDS[kind].name}</b>
        <span>Last on {last}</span>
      </summary>
      <div className={styles.after}>{asked && <AfterKind kind={kind} cik={cik} />}</div>
    </details>
  );
}

/** On a company's page: what came after past events of the kinds that it had in the last 12 months. */
export default function AfterCompany({ cik, kinds }: { cik: string; kinds: { kind: Kind; last: string }[] }) {
  if (kinds.length === 0) return <p className={styles.small}>This company filed nothing in the last 12 months that Falcon has a long history of.</p>;
  return (
    <div className={styles.folds}>
      {kinds.map((k, i) => (
        <Fold key={k.kind} {...k} cik={cik} first={i === 0} />
      ))}
    </div>
  );
}
