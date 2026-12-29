"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount } from "./SignOut";
import styles from "./Welcome.module.css";

/** Three at most, each read in a few seconds. Nothing here may promise a result. */
const SCREENS = [
  {
    title: "Falcon follows company events",
    text: "US companies report to the SEC what happens to them: earnings, purchases by insiders, late reports, and more. Falcon collects this under Events. Falcon is a test version with virtual money, and nothing in it is investment advice.",
  },
  {
    title: "A workflow says what to do about them",
    text: "Under Workflows, open an example or build your own: which events count, and whether to buy or go short. Falcon counts what it would have done in the past, losses too. Then press Turn on. From that moment it waits for new events.",
  },
  {
    title: "Tell us what you think",
    text: "Is something wrong, missing or hard to understand? Press Feedback at the bottom of the bar on the left and write it down. That is what this test is for.",
  },
];

/** Kept in the browser. Another device shows it again, but only in an account's first days. */
const SEEN = "falcon.welcome";
let seen = false;

function wasSeen() {
  try {
    return seen || window.localStorage.getItem(SEEN) !== null;
  } catch {
    return seen;
  }
}

/** The first visit, over any page of the app. Closed in any way, also with Escape, it does not come back. */
export default function Welcome() {
  const { isNew } = useAccount();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => setOpen(isNew && !wasSeen()), [isNew]);
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
  }, [open]);
  // Each screen is read out from its title.
  useEffect(() => {
    if (open) title.current!.focus();
  }, [open, at]);
  if (!open) return null;
  const last = at === SCREENS.length - 1;
  const done = () => {
    seen = true;
    try {
      window.localStorage.setItem(SEEN, "1");
    } catch {
      // Then it comes again on the next visit.
    }
    setOpen(false);
  };
  return (
    <dialog ref={dialog} className={styles.welcome} aria-labelledby="welcome-title" aria-describedby="welcome-text" onClose={done}>
      <p className={styles.step}>
        {at + 1} of {SCREENS.length}
      </p>
      <h2 id="welcome-title" ref={title} tabIndex={-1}>
        {SCREENS[at].title}
      </h2>
      <p id="welcome-text">{SCREENS[at].text}</p>
      <div className={styles.buttons}>
        {!last && (
          <button type="button" className={styles.skip} onClick={() => dialog.current!.close()}>
            Skip
          </button>
        )}
        {at > 0 && (
          <button type="button" onClick={() => setAt(at - 1)}>
            Back
          </button>
        )}
        <button type="button" className={styles.next} onClick={() => (last ? dialog.current!.close() : setAt(at + 1))}>
          {last ? "Start" : "Next"}
        </button>
      </div>
    </dialog>
  );
}
