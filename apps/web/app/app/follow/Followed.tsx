"use client";

import Link from "next/link";
import { useState } from "react";
import { companyPath } from "../events/types";
import styles from "../overview.module.css";
import { fullDate, shortDate } from "../portfolio";
import shared from "../portfolio.module.css";
import Follow, { KeepUp } from "./Follow";
import css from "./follow.module.css";
import type { Known } from "./known";
import type { Followed as Company } from "./my-follows";

/** Shown until somebody asks for all. */
const FEW = 8;

const NOT_LISTED = "No longer listed";

/** The followed companies on the Portfolio page. Nothing at all while there is none. */
export default function Followed({ known, companies }: { known: Known; companies: Company[] }) {
  const [all, setAll] = useState(false);
  const some = all ? companies : companies.slice(0, FEW);
  const year = new Date(known.at).toISOString().slice(0, 4);
  const date = (day: string) => (day.startsWith(year) ? shortDate(day) : fullDate(day));
  if (companies.length === 0) return <KeepUp known={known} />;
  return (
    <section className={`${styles.panel} ${styles.more} ${css.followed}`} aria-label="Following">
      <KeepUp known={known} />
      <h2>
        Following <span>{companies.length}</span>
      </h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col" className={styles.text}>
              Newest event
            </th>
            <th scope="col" className={styles.text}>
              Next results
            </th>
            <th scope="col">
              <span className={shared.announced}>Follow</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {some.map((c) => {
            const event = c.event?.title ?? "No event yet";
            const what = (
              <>
                <span className={styles.ticker}>{c.ticker}</span>
                <span className={styles.name}>
                  {c.name}
                  <small>
                    {event}
                    {c.event && `, ${date(c.event.day)}`}
                  </small>
                  <small>{!c.listed ? NOT_LISTED : c.results ? `Results expected ${date(c.results)}` : "Next results not known"}</small>
                </span>
              </>
            );
            return (
              <tr key={c.cik}>
                <th scope="row">
                  {/* Its old ticker may be another company's by now. */}
                  {c.listed ? (
                    <Link href={companyPath(c.ticker)} prefetch={false} className={styles.stock}>
                      {what}
                    </Link>
                  ) : (
                    <span className={css.left}>{what}</span>
                  )}
                </th>
                <td className={`${styles.text} ${css.event}`} title={event}>
                  {c.event && <span className={css.when}>{date(c.event.day)}</span>}
                  {event}
                </td>
                <td className={styles.text}>{!c.listed ? NOT_LISTED : c.results ? `Expected ${date(c.results)}` : "Not known"}</td>
                <td>
                  <Follow cik={c.cik} name={c.name} known={known} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {some.length < companies.length && (
        <button type="button" className={`${styles.pill} ${css.all}`} onClick={() => setAll(true)}>
          Show all {companies.length}
        </button>
      )}
      <p className={styles.none}>Days of results are estimates from earlier ones, not days that a company announced.</p>
    </section>
  );
}
