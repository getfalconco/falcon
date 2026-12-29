"use client";

import LinkSquare02Icon from "@hugeicons/core-free-icons/LinkSquare02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { companyPath } from "../events/types";
import { direction, fullDate, fullTime, longDate, money, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import { PROVED } from "../telling";
import { plural } from "../workflows/words";
import { ANSWERS, NOTE, lengthOf, type Answer } from "./decision";
import styles from "./decisions.module.css";
import { send } from "./send";
import { ENOUGH, type Shown, type Summary } from "./summary";

const signed = (share: number) => percent(share, { plus: true, decimals: 1 });
const Toned = ({ text }: { text: string }) => <span className={shared[direction(text)]}>{text}</span>;

/** Sends one thing and shows the page anew when it was kept. */
function useSend() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = async (body: Record<string, unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    const answer = await send(body);
    setBusy(false);
    if ("problem" in answer) setProblem(answer.problem);
    else router.refresh();
    return !("problem" in answer);
  };
  return { busy, problem, go };
}
const Problem = ({ text }: { text: string | null }) => (
  <div role="alert" className={styles.problem}>
    {text && <p>{text}</p>}
  </div>
);

/** A button that asks once more, for what it does cannot be undone. */
function Sure({ name, text, body }: { name: string; text: string; body: Record<string, unknown> }) {
  const [asked, setAsked] = useState(false);
  const { busy, problem, go } = useSend();
  if (!asked)
    return (
      <button type="button" className={shared.filter} onClick={() => setAsked(true)}>
        {name}
      </button>
    );
  return (
    <div className={styles.sure} role="group" aria-label={name}>
      <p>{text}</p>
      <button type="button" className={styles.send} aria-disabled={busy} onClick={() => go(body)}>
        {name}
      </button>
      <button type="button" className={shared.filter} onClick={() => setAsked(false)}>
        Leave it
      </button>
      <Problem text={problem} />
    </div>
  );
}

function Ask({ id }: { id: string }) {
  const [held, setHeld] = useState<Answer | null>(null);
  const { busy, problem, go } = useSend();
  return (
    <form
      className={styles.ask}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (held) void go({ do: "answer", id, held });
      }}
    >
      <fieldset>
        <legend>Did your reason hold?</legend>
        {(Object.keys(ANSWERS) as Answer[]).map((answer) => (
          <label key={answer}>
            <input type="radio" name={`held-${id}`} value={answer} checked={held === answer} onChange={() => setHeld(answer)} />
            <span>{ANSWERS[answer]}</span>
          </label>
        ))}
      </fieldset>
      <button type="submit" className={styles.send} disabled={!held} aria-disabled={busy}>
        Save the answer
      </button>
      <small>It is about your reason, not about the money. It cannot be changed later.</small>
      <Problem text={problem} />
    </form>
  );
}

function AddNote({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const { busy, problem, go } = useSend();
  const field = useId();
  if (!open)
    return (
      <button type="button" className={shared.filter} onClick={() => setOpen(true)}>
        Add a note
      </button>
    );
  return (
    <form
      className={`${styles.form} ${styles.noting}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (lengthOf(text) === 0 || !(await go({ do: "note", id, text }))) return;
        setText("");
        setOpen(false);
      }}
    >
      <label htmlFor={field}>Your note</label>
      <textarea id={field} ref={(e) => e?.focus()} rows={2} maxLength={NOTE.max} value={text} onChange={(e) => setText(e.target.value)} />
      <div className={styles.actions}>
        <button type="submit" className={styles.send} aria-disabled={busy || lengthOf(text) === 0}>
          Save the note
        </button>
        <button type="button" className={shared.filter} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <Problem text={problem} />
    </form>
  );
}

const Filing = ({ url, text }: { url: string | null | undefined; text: string }) =>
  url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {text}
      <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.75} aria-hidden />
    </a>
  ) : (
    text
  );

/** Where it stands, in one or two sentences. */
export function standing(d: Shown): string {
  const [did, back] = d.short ? ["Shorted", "Bought back"] : ["Bought", "Sold"];
  switch (d.state) {
    case "back":
      return `You took it back on ${fullTime(d.takenBackAt!)}, before it was opened. It never was a trade.`;
    case "unpriced":
      return "Falcon has no prices of this company now, so this trade cannot be counted.";
    case "refused":
      return `It was not opened. ${d.note}.`;
    case "waiting":
      return `${d.opens ? `It opens at the market open on ${longDate(d.opens)}, if there is room.` : "It waits for its open."} You see it here when the prices of that day are in.`;
    case "open":
      return `${did} on ${longDate(d.opened!)}. Day ${d.day} of ${d.days}. ${d.closedAt ? "You closed it early. It ends" : "It ends"} ${d.ends ? `at the open on ${longDate(d.ends)}` : "when its days are over"}.`;
    case "closed":
      return `${did} on ${longDate(d.opened!)}. ${back} on ${fullDate(d.closed!)}: ${d.note!.charAt(0).toLowerCase()}${d.note!.slice(1)}.`;
  }
}

function One({ d }: { d: Shown }) {
  const facts: { name: string; value: ReactNode }[] = [
    { name: "Decided", value: `${fullTime(d.decidedAt)} New York` },
    { name: "Size and time", value: `${d.size}% of the portfolio for ${plural(d.days, "trading day")}` },
    ...(d.event ? [{ name: "The event", value: <Filing url={d.event.url} text={`${d.event.title}, ${fullDate(d.event.day)}`} /> }] : []),
    ...(d.wrong ? [{ name: "What would prove you wrong", value: d.wrong }] : []),
    ...(d.state === "open" ? [{ name: "Value now", value: money(d.value!, { decimals: 0 }) }] : []),
    ...(d.state === "open" || d.state === "closed"
      ? [{ name: d.state === "open" ? "Profit so far, after costs" : "Result after costs", value: d.profit == null ? "Not known" : <Toned text={`${money(d.profit, { plus: true, decimals: 0 })}, ${signed(d.share!)}`} /> }]
      : []),
    ...(d.state === "closed" ? [{ name: "Against similar companies", value: d.against == null ? "Not known" : <Toned text={signed(d.against)} /> }] : []),
    ...(d.answer ? [{ name: "Did your reason hold?", value: `${ANSWERS[d.answer]}, answered on ${fullTime(d.answeredAt!)}` }] : []),
  ];
  const title = `decision-${d.id}`;
  return (
    <article className={styles.card} aria-labelledby={title}>
      <h3 id={title}>
        {d.ticker ? (
          <Link href={companyPath(d.ticker)} prefetch={false} className={`${shared.ticker} ${shared.flat}`}>
            {d.ticker}
          </Link>
        ) : null}
        <span>{d.name}</span>
        <span className={styles.mark}>{d.short ? "Short by you" : "Bought by you"}</span>
      </h3>
      <blockquote>{d.reason}</blockquote>
      <p className={styles.standing}>{standing(d)}</p>
      {d.proof ? (
        <div className={styles.proof}>
          <b>{PROVED}</b>
          <p>
            {d.proof.text} {d.proof.url && <Filing url={d.proof.url} text="Read the filing at SEC" />}
          </p>
        </div>
      ) : (
        d.proofNote && <p className={styles.small}>{d.proofNote}</p>
      )}
      <dl className={shared.detailFacts}>
        {facts.map(({ name, value }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {d.can.includes("answer") && <Ask id={d.id} />}
      {/* Something else ended it, so it is too early to say. */}
      {d.state === "closed" && !d.answer && !d.can.includes("answer") && <p className={styles.small}>Falcon asks whether your reason held when its {plural(d.days, "trading day")} are over.</p>}
      {d.notes.length > 0 && (
        <ul className={styles.notes} aria-label="Your notes">
          {d.notes.map((note, i) => (
            <li key={i}>
              <small>{fullTime(note.at)}</small>
              {note.text}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        <AddNote id={d.id} />
        {d.can.includes("back") && <Sure name="Take it back" text={`It will not be opened, and stays in this list as taken back. This works until the open on ${longDate(d.until!)}.`} body={{ do: "back", id: d.id }} />}
        {d.can.includes("close") && <Sure name="Close it early" text="It ends at the next market open, and the time of this click is saved. This cannot be undone." body={{ do: "close", id: d.id }} />}
      </div>
    </article>
  );
}

/** How often the reasons held, and what came of it then and otherwise. No word on what to do with it. */
function Together({ summary: { finished, groups } }: { summary: Summary }) {
  if (!groups) return <p className={styles.lead}>The summary comes with {ENOUGH} finished decisions. You have {finished}. A decision is finished when its trade has ended and you have answered.</p>;
  const held = groups.find((g) => g.answer === "yes")?.count ?? 0;
  return (
    <section className={styles.card} aria-labelledby="decisions-together">
      <h2 id="decisions-together">
        Your reason held in {held} of {finished} finished decisions
      </h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Did it hold?</th>
            <th scope="col">Decisions</th>
            <th scope="col">Average result</th>
            <th scope="col">Against similar companies</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ answer, count, share, against }) => (
            <tr key={answer}>
              <th scope="row">{ANSWERS[answer]}</th>
              <td>{count}</td>
              <td>
                <Toned text={signed(share)} />
              </td>
              <td>{against === null ? "Not known" : <Toned text={signed(against)} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.small}>After costs, for each trade. The answers are your own. A few trades can be luck, and past results do not show what happens next.</p>
    </section>
  );
}

const GROUPS: { name: string; has: (d: Shown) => boolean }[] = [
  { name: "Waiting for your answer", has: (d) => d.can.includes("answer") },
  { name: "Open or waiting for the open", has: (d) => d.state === "open" || d.state === "waiting" },
  { name: "Ended", has: (d) => d.state === "closed" && !d.can.includes("answer") },
  { name: "Never opened", has: (d) => d.state === "refused" || d.state === "back" || d.state === "unpriced" },
];

export default function Decisions({ shown, summary }: { shown: Shown[]; summary: Summary }) {
  if (shown.length === 0)
    return (
      <div className={styles.page}>
        <section className={styles.card}>
          <h2>No decision yet</h2>
          <p>
            Open a company from the search at the top, or an event on the <Link href="/events">Events</Link> page, and press &quot;Buy or short&quot;. You write down why, the trade runs with virtual money, and at the end you see whether your reason held.
          </p>
        </section>
      </div>
    );
  return (
    <div className={styles.page}>
      <Together summary={summary} />
      {GROUPS.map(({ name, has }) => {
        const these = shown.filter(has);
        return (
          these.length > 0 && (
            <section key={name} className={styles.group} aria-label={name}>
              <h2>
                {name} <span>{these.length}</span>
              </h2>
              {these.map((d) => (
                <One key={d.id} d={d} />
              ))}
            </section>
          )
        );
      })}
    </div>
  );
}
