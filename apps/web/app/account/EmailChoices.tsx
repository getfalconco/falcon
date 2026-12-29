"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { MESSAGES } from "@/lib/auth/messages";
import { ALL_KINDS, KINDS } from "@/lib/emails/kinds";
import type { EmailSettings } from "@/lib/emails/settings";
import { saveEmails } from "./emails";
import { useAnswer } from "./fields";
import styles from "./account.module.css";

/** Which emails somebody wants. All are off until they are switched on here. */
export default function EmailChoices({ kinds, zone }: EmailSettings) {
  const id = useId();
  const { busy, problem, sent, run, reset } = useAnswer();
  const [on, setOn] = useState(kinds);
  // The server does not know where this browser is, so the list comes after the first drawing.
  const [at, setAt] = useState(zone ?? "");
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    setAt((was) => was || here);
    setZones([...new Set([...(zone ? [zone] : []), here, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])])].sort());
  }, [zone]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(() => saveEmails(on, at));
  };
  return (
    <section id="emails" className={styles.delete} aria-labelledby={`${id}title`}>
      <h2 id={`${id}title`}>Emails</h2>
      <p className={styles.text}>At most one in two hours and five a day. The rest waits for the next one. Prices and results stay in Falcon.</p>
      <form method="post" onSubmit={submit} onChange={reset}>
        <div className={styles.ticks}>
          {ALL_KINDS.map((kind) => (
            <label key={kind}>
              <input type="checkbox" checked={on.includes(kind)} onChange={(e) => setOn(ALL_KINDS.filter((k) => (k === kind ? e.target.checked : on.includes(k))))} />
              <span>
                {KINDS[kind].name}
                <small className={styles.small}>{KINDS[kind].words}</small>
              </span>
            </label>
          ))}
        </div>
        <div className={`${styles.field} ${styles.zone}`}>
          <label htmlFor={`${id}zone`}>Your time zone</label>
          <select id={`${id}zone`} value={at} onChange={(e) => setAt(e.target.value)}>
            {(zones.length > 0 ? zones : [at]).map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>
          <p className={styles.hint}>The letter comes on Saturday at 8 in the morning there.</p>
        </div>
        <button type="submit" className={styles.second} disabled={zones.length === 0} aria-disabled={busy} aria-busy={busy}>
          Save
        </button>
        <p role="status" className={problem ? styles.problem : styles.hint}>
          {problem ? MESSAGES[problem] : sent && !busy ? (on.length > 0 ? "Saved." : "Saved. You get none of these emails.") : ""}
        </p>
      </form>
    </section>
  );
}
