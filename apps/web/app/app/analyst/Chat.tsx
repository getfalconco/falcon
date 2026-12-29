"use client";

import ArrowUp02Icon from "@hugeicons/core-free-icons/ArrowUp02Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import MessageCircleIcon from "@hugeicons/core-free-icons/MessageCircleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Logo from "../../components/Logo";
import { ASK_ANALYST } from "../ask-analyst";
import { useEscape } from "../useEscape";
import styles from "./analyst.module.css";
import { ANSWER, APPROVAL, FIRST_MESSAGES, QUESTION, REPLY, STARTED, SUGGESTION, TASK, type Message } from "./samples";

type Request = { text: string; task: string };

function FromAnalyst({ about, text }: Message) {
  return (
    <p className={styles.theirs}>
      {about && <b>{about}</b>}
      {text}
    </p>
  );
}

/** A suggestion of the Analyst. It goes away with either button. */
function Suggestion({ onHide, onStart }: { onHide: () => void; onStart: () => void }) {
  return (
    <div className={styles.card}>
      <p className={styles.cardTitle}>{SUGGESTION.title}</p>
      <p className={styles.cardText}>{SUGGESTION.text}</p>
      <div className={styles.choices}>
        <button type="button" className={styles.light} onClick={onHide}>
          Hide
        </button>
        <button type="button" className={styles.dark} onClick={onStart}>
          Start
        </button>
      </div>
    </div>
  );
}

/** A change that waits for a yes. `answer`: what the card says once a button was pressed. */
function Approval({ answer, onAnswer }: { answer: string | null; onAnswer: (answer: string) => void }) {
  return (
    <div className={styles.card}>
      <p className={styles.cardHead}>
        <span className={styles.ticker}>{APPROVAL.ticker}</span>
        {APPROVAL.title}
      </p>
      <dl className={styles.change}>
        <dt>From</dt>
        <dd>{APPROVAL.from}</dd>
        <dt>To</dt>
        <dd>{APPROVAL.to}</dd>
      </dl>
      {answer ? (
        <p className={styles.answer}>{answer}</p>
      ) : (
        <div className={styles.choices}>
          <button type="button" className={styles.light} onClick={() => onAnswer(APPROVAL.no)}>
            Not now
          </button>
          <button type="button" className={styles.dark} onClick={() => onAnswer(APPROVAL.yes)}>
            Move it
          </button>
        </div>
      )}
    </div>
  );
}

/** The button at the bottom right and the sheet it opens. Everything stays on the screen: nothing is sent or kept. */
export default function Chat() {
  const [open, setOpen] = useState(false);
  const [suggested, setSuggested] = useState(true);
  const [answer, setAnswer] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [requests, setRequests] = useState<Request[]>([]);
  const opener = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const talk = useRef<HTMLDivElement>(null);
  /** Text selected with the mouse may end outside the sheet; only a press that also began there closes it. */
  const pressedOutside = useRef(false);

  // The sheet closes by itself; nothing behind it may.
  useEscape(open, () => {});

  const toNewest = () => {
    talk.current!.scrollTop = talk.current!.scrollHeight;
  };
  useEffect(toNewest, [requests]);

  const show = () => {
    sheet.current!.showModal();
    toNewest();
    setOpen(true);
  };
  // An "Ask Analyst" on the page.
  useEffect(() => {
    window.addEventListener(ASK_ANALYST, show);
    return () => window.removeEventListener(ASK_ANALYST, show);
  });
  const close = () => sheet.current!.close();
  /** The buttons of a card go away with the press, and must not take the focus with them. */
  const keepFocus = () => talk.current!.focus({ preventScroll: true });

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setRequests([...requests, { text: text.trim(), task: TASK }]);
    setText("");
  };

  /** From the last thing to the first and back. The browser alone would let the focus go to its own bars in between. */
  const stayInside = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const stops = [...sheet.current!.querySelectorAll<HTMLElement>("button, input, [tabindex]")];
    const [from, to] = e.shiftKey ? [stops[0], stops.at(-1)!] : [stops.at(-1)!, stops[0]];
    if (document.activeElement !== from) return;
    e.preventDefault();
    to.focus();
  };

  return (
    <>
      <button ref={opener} type="button" className={styles.opener} aria-haspopup="dialog" onClick={show}>
        <HugeiconsIcon icon={MessageCircleIcon} size={17} strokeWidth={2.15} aria-hidden />
        Analyst
      </button>
      <dialog
        ref={sheet}
        className={styles.sheet}
        aria-label="Analyst"
        aria-modal="true"
        onKeyDown={stayInside}
        onClose={() => {
          setOpen(false);
          opener.current!.focus();
        }}
        onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
        onClick={(e) => pressedOutside.current && e.target === e.currentTarget && close()}
      >
        <div className={styles.panel}>
          <header className={styles.head}>
            <span className={styles.face}>
              <Logo size={34} />
            </span>
            <span className={styles.status} role="status">
              {requests.length ? "Working" : "Analyst"}
            </span>
            <button type="button" className={styles.close} aria-label="Close" onClick={close}>
              <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={2.4} aria-hidden />
            </button>
          </header>
          <div ref={talk} className={styles.talk} role="log" aria-label="Messages" tabIndex={0}>
            <p className={styles.time}>{STARTED}</p>
            {FIRST_MESSAGES.map((m) => (
              <FromAnalyst key={m.text} {...m} />
            ))}
            {suggested && (
              <Suggestion
                onHide={() => {
                  setSuggested(false);
                  keepFocus();
                }}
                onStart={() => {
                  setSuggested(false);
                  setRequests([...requests, SUGGESTION.request]);
                  keepFocus();
                }}
              />
            )}
            <p className={styles.mine}>{QUESTION}</p>
            <p className={styles.seen}>Seen</p>
            <FromAnalyst {...ANSWER} />
            <Approval
              answer={answer}
              onAnswer={(said) => {
                setAnswer(said);
                keepFocus();
              }}
            />
            {requests.map(({ text, task }, i) => (
              <div key={i} className={styles.request}>
                <p className={styles.mine}>{text}</p>
                <p className={styles.theirs}>{REPLY}</p>
                <p className={styles.task}>
                  <span className={styles.spinner} aria-hidden />
                  {task}
                </p>
              </div>
            ))}
          </div>
          <form onSubmit={send}>
            <label className={styles.field}>
              <input type="text" aria-label="Message Analyst" placeholder="Message Analyst" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="submit" className={styles.send} aria-label="Send">
                <HugeiconsIcon icon={ArrowUp02Icon} size={19} strokeWidth={2.25} aria-hidden />
              </button>
            </label>
          </form>
          <p className={styles.note}>Analyst is AI and can be wrong.</p>
        </div>
      </dialog>
    </>
  );
}
