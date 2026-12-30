"use client";

import Link from "next/link";
import { useState } from "react";
import { opens } from "../SignalDetail";
import type { Known } from "../follow/known";
import shared from "../portfolio.module.css";
import EventPanel from "./EventPanel";
import { dayName, timeOf } from "./days";
import styles from "./events.module.css";
import { LIST } from "./ids";
import { titleOf } from "./plain-words";
import { companyPath, isHeld, sentence, strengthOf, type EventGroup } from "./types";

const COLUMNS = [
  { name: "Time (NY)", width: 84 },
  { name: "Company", width: 250 },
  { name: "What happened" },
  { name: "Type", width: 176 },
  { name: "Strength", width: 92 },
];

/** The groups of each day. They come newest day first. */
function byDay(groups: EventGroup[]) {
  const days: { day: string; groups: EventGroup[] }[] = [];
  for (const group of groups) {
    if (days.at(-1)?.day !== group.day) days.push({ day: group.day, groups: [] });
    days.at(-1)!.groups.push(group);
  }
  return days;
}

/** Events in rows under a heading for each day, and the panel that a row opens. `held`: tickers of open positions in the reader's demo portfolio. `known`: the companies they follow. `companyLinks`: false on a company's own page. */
export default function EventList({ groups, held, known = null, companyLinks = true }: { groups: EventGroup[]; held: string[]; known?: Known | null; companyLinks?: boolean }) {
  const [open, setOpen] = useState<EventGroup | null>(null);

  // On its own page the company is no news.
  const columns = COLUMNS.filter(({ name }) => companyLinks || name !== "Company");
  const row = (group: EventGroup) => {
    const strength = strengthOf(group);
    const [newest] = group.events;
    // The words of the filing that gives the row its strength.
    const title = titleOf(group.events.find((e) => e.strength === strength)!);
    const { className, onClick } = opens(() => setOpen(group));
    return (
      <tr key={group.key} role="row" className={`${className} ${styles.row}`} onClick={onClick}>
        <td role="cell" className={styles.time}>
          {timeOf(newest.acceptedAt)}
        </td>
        {companyLinks && (
          <td role="cell" className={styles.company} title={newest.company}>
            <span className={shared.symbolContent}>
              {newest.cik ? (
                <Link href={companyPath(newest.ticker)} prefetch={false} className={`${shared.ticker} ${shared.flat} ${styles.link}`} onClick={(e) => e.stopPropagation()}>
                  {newest.ticker}
                </Link>
              ) : (
                <span className={`${shared.ticker} ${shared.flat}`}>{newest.ticker}</span>
              )}
              <span className={styles.name}>{newest.company}</span>
            </span>
          </td>
        )}
        <th role="rowheader" scope="row" className={styles.title}>
          <button type="button" aria-haspopup="dialog">
            {title}
          </button>{" "}
          {group.events.length > 1 && <span className={styles.tag}>{group.events.length} filings</span>}{" "}
          {isHeld(newest.ticker, held) && <span className={styles.tag}>In portfolio</span>}
        </th>
        <td role="cell" className={styles.type}>
          {sentence(newest.type)}
        </td>
        <td role="cell" className={styles.strength}>
          <span className={`${shared.percentChip} ${shared.flat}`} data-strength={strength}>
            {sentence(strength)}
          </span>
        </td>
      </tr>
    );
  };

  return (
    <>
      <div id={LIST} className={`${shared.tableBox} ${styles.box}`} tabIndex={-1} role="group" aria-label="Events">
        {/* The roles are written out because narrow windows show the rows as blocks, and some browsers then forget that it is a table. */}
        <table role="table" className={`${shared.table} ${shared.log} ${styles.events}`} aria-label="Events, newest first">
          <colgroup>
            {columns.map(({ name, width }) => (
              <col key={name} style={{ width }} />
            ))}
          </colgroup>
          <thead role="rowgroup">
            <tr role="row">
              {columns.map(({ name }) => (
                <th key={name} role="columnheader" scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          {byDay(groups).map(({ day, groups }) => (
            <tbody key={day} role="rowgroup">
              <tr role="row" className={styles.day}>
                <th role="rowheader" scope="rowgroup" colSpan={columns.length}>
                  {dayName(day)}
                </th>
              </tr>
              {groups.map(row)}
            </tbody>
          ))}
        </table>
      </div>
      {open && <EventPanel key={open.key} group={open} held={isHeld(open.events[0].ticker, held)} known={known} companyLink={companyLinks} onClose={() => setOpen(null)} />}
    </>
  );
}
