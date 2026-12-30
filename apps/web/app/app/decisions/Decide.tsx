"use client";

import BalanceScaleIcon from "@hugeicons/core-free-icons/BalanceScaleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { useAccount } from "../SignOut";
import { longDate } from "../portfolio";
import shared from "../portfolio.module.css";
import Dialog from "../workflows/Dialog";
import { LIMITS } from "../workflows/model";
import { PRICE, REASON, WRONG, lengthOf, problemOf, type Wish, type WrongKind } from "./decision";
import styles from "./decisions.module.css";
import { send } from "./send";

const SIDES = [
  { side: "buy", name: "Buy", text: "You expect the price to rise." },
  { side: "short", name: "Short", text: "You expect the price to fall." },
] as const;

type Of = { cik: string; name: string; /** The filing that is the reason, when there is one. */ accession?: string };
/** What was typed stays when the panel is closed and opened again. */
type Typed = { side: Wish["side"]; size: string; days: string; reason: string; wrong: WrongKind | ""; percent: string };
const NOTHING: Typed = { side: "buy", size: "3", days: "20", reason: "", wrong: "", percent: "10" };
/** A field with something else than a number in it is no number at all. */
const numberIn = (text: string) => (/^\d+([.,]\d+)?$/.test(text.trim()) ? Number(text.trim().replace(",", ".")) : NaN);

function Form({ cik, accession, typed, onType, onDone }: Of & { typed: Typed; onType: (typed: Typed) => void; onDone: (opens: string | null) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const short = typed.side === "short";
  const put = (more: Partial<Typed>) => {
    onType({ ...typed, ...more });
    setProblem(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const { side, reason, wrong } = typed;
    const wish = { side, size: numberIn(typed.size), days: numberIn(typed.days), reason, wrong: wrong === "" ? null : wrong === "price" ? { kind: wrong, percent: numberIn(typed.percent) } : { kind: wrong } };
    const notYet = problemOf(wish);
    if (notYet) return setProblem(notYet);
    setBusy(true);
    setProblem(null);
    const answer = await send({ do: "decide", cik, accession: accession ?? null, ...wish });
    setBusy(false);
    if ("problem" in answer) setProblem(answer.problem);
    else onDone(answer.opens ?? null);
  };
  const length = lengthOf(typed.reason);

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <fieldset className={styles.sides}>
        <legend>What do you want to do?</legend>
        {SIDES.map(({ side, name, text }) => (
          <label key={side}>
            <input type="radio" name="side" value={side} checked={typed.side === side} onChange={() => put({ side })} />
            <span>
              <b>{name}</b>
              {text}
            </span>
          </label>
        ))}
      </fieldset>
      <div className={styles.numbers}>
        <label>
          Share of your portfolio
          <span className={styles.number}>
            <input type="text" inputMode="decimal" autoComplete="off" value={typed.size} onChange={(e) => put({ size: e.target.value })} aria-describedby={`${id}-size`} />%
          </span>
          <small id={`${id}-size`}>
            {LIMITS.size.min} to {LIMITS.size.max}
          </small>
        </label>
        <label>
          For how long
          <span className={styles.number}>
            <input type="text" inputMode="numeric" autoComplete="off" value={typed.days} onChange={(e) => put({ days: e.target.value })} aria-describedby={`${id}-days`} />
            trading days
          </span>
          <small id={`${id}-days`}>
            {LIMITS.days.min} to {LIMITS.days.max}. Five are a week.
          </small>
        </label>
      </div>
      <label>
        Why?
        <textarea rows={4} maxLength={REASON.max} value={typed.reason} onChange={(e) => put({ reason: e.target.value })} aria-describedby={`${id}-reason`} />
        <small id={`${id}-reason`}>{length < REASON.min ? `One sentence of at least ${REASON.min} characters. ${length} so far.` : "You see it again when the trade has ended."}</small>
      </label>
      <label>
        <span>
          What would prove you wrong? <small>Optional</small>
        </span>
        <select value={typed.wrong} onChange={(e) => put({ wrong: e.target.value as Typed["wrong"] })}>
          <option value="">I do not say</option>
          {Object.entries(WRONG(short)).map(([kind, text]) => (
            <option key={kind} value={kind}>
              {text}
            </option>
          ))}
        </select>
      </label>
      {typed.wrong === "price" && (
        <label>
          By how many percent
          <span className={styles.number}>
            <input type="text" inputMode="decimal" autoComplete="off" value={typed.percent} onChange={(e) => put({ percent: e.target.value })} aria-describedby={`${id}-percent`} />%
          </span>
          <small id={`${id}-percent`}>
            {PRICE.min} to {PRICE.max}, from the price it is opened at to the end of a day
          </small>
        </label>
      )}
      {typed.wrong !== "" && <p className={styles.small}>{typed.wrong === "self" ? "Falcon does not check this one." : "Falcon checks it when new data comes and tells you. It does not close the trade."}</p>}
      <ul className={styles.rules}>
        <li>It opens at the next market open if there is room, and pays the same costs as a workflow&apos;s trade.</li>
        <li>Until that open you can take it back. After that your reason and the time stay as they are.</li>
      </ul>
      <div role="alert" className={styles.problem}>
        {problem && <p>{problem}</p>}
      </div>
      <button type="submit" className={styles.send} aria-disabled={busy} aria-busy={busy}>
        {busy ? "Saving" : short ? "Short" : "Buy"}
      </button>
    </form>
  );
}

/** The button for a trade by hand, and the form it opens. Without the tables for it there is none. `order`: its word on a company's page. */
export default function Decide({ order, ...of }: Of & { order?: true }) {
  const { decisions } = useAccount();
  const [shown, setShown] = useState<"form" | { opens: string | null } | null>(null);
  const [typed, setTyped] = useState(NOTHING);
  if (!decisions) return null;
  const word = order ? "Order" : "Buy or short";
  return (
    <>
      <button type="button" className={`${shared.filter} ${styles.button}`} aria-haspopup="dialog" aria-label={`${word} ${of.name}`} onClick={() => setShown("form")}>
        <HugeiconsIcon icon={BalanceScaleIcon} size={13} strokeWidth={2} aria-hidden />
        {word}
      </button>
      {shown && (
        <Dialog title={`${word} ${of.name}`} onClose={() => setShown(null)}>
          {shown === "form" ? (
            <Form
              {...of}
              typed={typed}
              onType={setTyped}
              onDone={(opens) => {
                setTyped(NOTHING);
                setShown({ opens });
              }}
            />
          ) : (
            <div className={styles.saved} role="status">
              <p>
                Saved with your reason. It opens at {shown.opens ? `the market open on ${longDate(shown.opens)}` : "the next market open"}, if there is room. Until then you can take it back.
              </p>
              <Link href="/decisions">Your decisions</Link>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
