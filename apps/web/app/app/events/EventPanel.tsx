"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useAccount } from "../SignOut";
import AfterEvent from "../after/After";
import Decide from "../decisions/Decide";
import Follow from "../follow/Follow";
import type { Known } from "../follow/known";
import { fullDate, fullTime } from "../portfolio";
import shared from "../portfolio.module.css";
import { useEscape } from "../useEscape";
import { dayName } from "./days";
import styles from "./events.module.css";
import { titleOf } from "./plain-words";
import { beginningOf } from "./quote";
import { companyPath, secPage, sentence, type EventGroup, type FiledEvent } from "./types";

/** The filing's own words, marked as a quotation. It is only ever text: nothing in it can become a part of the page. */
function Words({ evidence }: { evidence: string | null }) {
  const [all, setAll] = useState(false);
  const id = useId();
  if (!evidence?.trim()) return <p className={styles.missing}>Falcon did not keep the text of this filing. Read it at SEC.</p>;
  const beginning = beginningOf(evidence);
  return (
    <>
      <blockquote id={id} className={styles.quote}>
        {all || beginning === null ? evidence : `${beginning}...`}
      </blockquote>
      {beginning !== null && (
        <button type="button" className={styles.more} aria-expanded={all} aria-controls={id} onClick={() => setAll((v) => !v)}>
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

function Filing({ event, titled }: { event: FiledEvent; titled: boolean }) {
  const source = secPage(event.url);
  const facts = [
    { name: "Happened", value: event.happenedOn ? fullDate(event.happenedOn) : "Not known" },
    { name: "Accepted by SEC", value: `${fullTime(event.acceptedAt)} New York` },
    { name: "Seen by Falcon", value: event.seenAt ? `${fullTime(event.seenAt)} New York` : "Not seen when it came" },
    { name: "Form", value: event.form },
    { name: "Type", value: sentence(event.type) },
    { name: "Strength", value: sentence(event.strength) },
  ];
  return (
    <section className={styles.filing}>
      {titled && <h4 className={styles.filingTitle}>{titleOf(event)}</h4>}
      <div className={shared.detailText}>
        <p className={styles.label}>{event.evidence?.trim() ? "What the filing says, word for word" : "What the filing says"}</p>
        <Words evidence={event.evidence} />
      </div>
      <dl className={shared.detailFacts}>
        {facts.map(({ name, value }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <div>
          <dt>Source</dt>
          <dd>
            {source ? (
              <a href={source} target="_blank" rel="noopener noreferrer">
                Read the filing at SEC
                <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.75} aria-hidden />
              </a>
            ) : (
              "No link"
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** Everything behind a row, beside the list. Escape, the button and a click beside the panel close it. */
export default function EventPanel({ group, held, known, companyLink, onClose }: { group: EventGroup; held: boolean; known: Known | null; companyLink: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Text selected with the mouse may end outside the panel; only a press that also began there closes it. */
  const pressedOutside = useRef(false);
  const { events, day } = group;
  const [{ ticker, company, cik }] = events;
  const several = events.length > 1;
  const { prices } = useAccount();

  // The dialog closes by itself; nothing behind it may.
  useEscape(true, () => {});
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`${shared.detail} ${styles.panel}`}
      aria-labelledby="event-panel"
      onClose={onClose}
      onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
      onClick={(e) => pressedOutside.current && e.target === e.currentTarget && dialog.current!.close()}
    >
      <div className={shared.detailPanel}>
        <div className={shared.detailHead}>
          <div>
            <h3 id="event-panel" className={styles.panelTitle}>
              {several ? `${events.length} filings: ${sentence(events[0].type)}` : titleOf(events[0])}
            </h3>
            <p className={styles.who}>
              <span className={`${shared.ticker} ${shared.flat}`}>{ticker}</span>
              {company}
              {held && <span className={styles.tag}>In demo portfolio</span>}
            </p>
            {several && <p>{dayName(day)}</p>}
          </div>
          <button type="button" className={shared.square} aria-label="Close" onClick={() => dialog.current!.close()}>
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} />
          </button>
        </div>
        {cik && (
          <div className={styles.does}>
            {companyLink && <Follow cik={cik} name={company} known={known} alone />}
            <Decide cik={cik} name={company} accession={events[0].accession} />
          </div>
        )}
        {events.map((event) => (
          <Filing key={event.accession} event={event} titled={several} />
        ))}
        {prices && <AfterEvent events={events} />}
        {companyLink && cik && (
          <Link href={companyPath(ticker)} prefetch={false} className={`${shared.filter} ${styles.toCompany}`}>
            All about {ticker}
          </Link>
        )}
      </div>
    </dialog>
  );
}
