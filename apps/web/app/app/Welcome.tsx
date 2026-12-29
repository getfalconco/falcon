"use client";

import { useEffect, useState, type ComponentType } from "react";
import { useAccount } from "./SignOut";
import { ASKED, onOpen, type Start } from "./first/open";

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

/** Whether the address asks for the questions, which it then does only once. */
function wereAsked() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(ASKED)) return false;
  url.searchParams.delete(ASKED);
  window.history.replaceState(window.history.state, "", url);
  return true;
}

type Props = { start: Start; onDone: () => void };

/**
 * The first visit, over any page of the app: the first questions (first/Questions.tsx). Closed in any way, also with
 * Escape, they do not come back by themselves. Whoever wants them again opens them from the empty Portfolio page or from
 * the account page. Their code is loaded only when they open.
 */
export default function Welcome() {
  const { isNew } = useAccount();
  const [start, setStart] = useState<Start | null>(null);
  const [Questions, setQuestions] = useState<ComponentType<Props> | null>(null);
  useEffect(() => {
    if (wereAsked() || (isNew && !wasSeen())) setStart("begin");
  }, [isNew]);
  useEffect(() => onOpen(setStart), []);
  useEffect(() => {
    // Without the code there are no questions, and the page is there as it is.
    if (start) import("./first/Questions").then((part) => setQuestions(() => part.default), () => setStart(null));
  }, [start]);
  if (!start || !Questions) return null;
  const done = () => {
    seen = true;
    try {
      window.localStorage.setItem(SEEN, "1");
    } catch {
      // Then it comes again on the next visit.
    }
    setStart(null);
  };
  return <Questions start={start} onDone={done} />;
}
