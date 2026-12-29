"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState } from "react";
import { useGoing } from "../Going";
import Search from "../Search";
import styles from "../Welcome.module.css";
import { followNow, useFollow } from "../follow/Follow";
import type { Known } from "../follow/known";
import { fullDate } from "../portfolio";
import { savedNow } from "../saved-now";
import type { Found } from "../search/lookup";
import css from "./first.module.css";
import type { Start } from "./open";
import { HOLDS, INTERESTS, holdOf, readyFor, type Answers, type Hold, type Interest, type Look } from "./ready";
import { NOT_COUNTED, lastSaid, pastSaid } from "./say";
import { turnOnReady } from "./turn-on";

const MOST = 5;
const LONGEST = 12_000;

type Event = { title: string; day: string };
type Step = "intro" | "companies" | "interest" | "hold" | "ready" | "end";
const FIRST: Record<Start, Step> = { begin: "intro", companies: "companies", ready: "ready" };
const QUESTIONS: Step[] = ["companies", "interest", "hold"];

const TITLES: Record<Exclude<Step, "ready" | "end">, string> = {
  intro: "Falcon follows company events",
  companies: "Which companies do you know?",
  interest: "What interests you most?",
  hold: "How long would you keep a stock?",
};

const get = async <T,>(path: string): Promise<T | null> => {
  const response = await fetch(path, { signal: AbortSignal.timeout(LONGEST) }).catch(() => null);
  return response?.ok && !response.redirected ? response.json().catch(() => null) : null;
};

/** Keeps the answers in the account, where that is possible. Nobody waits for it: the questions work without it. */
const keep = (answers: Answers) =>
  savedNow(
    async () => {
      const response = await fetch("/first", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answers), keepalive: true, signal: AbortSignal.timeout(LONGEST) });
      if (!response.ok) throw new Error("not kept");
    },
    // Only the Portfolio page shows something of them.
    window.location.pathname === "/" ? undefined : window.location.href,
  ).catch(() => {});

/** One company that was chosen. It is followed from the click on. */
function Chosen({ company, event, known, onRemove }: { company: Found; /** Undefined: not known yet, or it could not be read. */ event: Event | null | undefined; known: Known; onRemove: () => void }) {
  const { on, problem, click } = useFollow(company.cik, known);
  return (
    <li>
      <span className={css.ticker}>{company.ticker}</span>
      <span className={css.name}>
        {company.name}
        <small role="status">{problem ?? (event === undefined ? (on ? "Following" : "") : event ? `${fullDate(event.day)}: ${event.title}` : "No event yet")}</small>
      </span>
      <button
        type="button"
        aria-label={`Stop following ${company.name}`}
        onClick={() => {
          if (on) click();
          onRemove();
        }}
      >
        <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} aria-hidden />
      </button>
    </li>
  );
}

function Choice<T extends string>({ label, all, value, onChange }: { label: string; all: Record<T, { name: string; about: string }>; value: T | null; onChange: (value: T) => void }) {
  return (
    <fieldset className={css.choices} aria-label={label}>
      {(Object.keys(all) as T[]).map((key) => (
        <label key={key}>
          <input type="radio" name={label} checked={value === key} onChange={() => onChange(key)} />
          <span>
            <b>{all[key].name}</b>
            {all[key].about}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Three questions, each of which can be skipped, and all of them at once. From the answers one ready workflow, with what
 * it did in the past. It is made and turned on only by the button that says so.
 */
export default function Questions({ start, onDone }: { start: Start; onDone: () => void }) {
  const { go } = useGoing();
  const [step, setStep] = useState<Step>(FIRST[start]);
  /** Undefined: not known yet. Null: following does not work here, so there is no question about companies. */
  const [known, setKnown] = useState<Known | null>();
  const [before, setBefore] = useState<Answers | null>(null);
  const [chosen, setChosen] = useState<Found[]>([]);
  /** The newest one of each chosen company, by its number. */
  const [events, setEvents] = useState<Record<string, Event | null>>({});
  const [interest, setInterest] = useState<Interest | null>(null);
  const [hold, setHold] = useState<Hold | null>(null);
  /** By the answers it is for. Null: it could not be counted. */
  const [looks, setLooks] = useState<Record<string, Look | null>>({});
  const [turning, setTurning] = useState(false);
  const [problem, setProblem] = useState("");
  const [on, setOn] = useState<"on" | "already" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
    void get<{ known: Known | null; answers: Answers | null }>("/first").then((there) => {
      setKnown(there?.known ?? null);
      // A start that has nothing to begin with.
      if ((start === "ready" && !there?.answers?.interest) || (start === "companies" && !there?.known)) setStep("interest");
      if (!there?.answers) return;
      setBefore(there.answers);
      // What was clicked meanwhile counts.
      setInterest((now) => now ?? there.answers!.interest);
      setHold((now) => now ?? there.answers!.hold);
    });
  }, [start]);
  // Each step is read out from its title.
  useEffect(() => title.current!.focus(), [step]);

  const held = holdOf({ interest, hold });
  const key = interest && `interest=${interest}&hold=${held}`;
  // Asked for as soon as the workflow is known, so that nobody waits for it later.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!key || asked.current.has(key) || !["hold", "ready"].includes(step)) return;
    asked.current.add(key);
    void get<Look>(`/first?${key}`).then((look) => {
      // Asked again when somebody comes back to it.
      if (!look) asked.current.delete(key);
      setLooks((all) => ({ ...all, [key]: look }));
    });
  }, [key, step]);

  // Nothing left to search for: the field is gone, and with it the focus.
  const full = chosen.length === MOST;
  useEffect(() => {
    if (full) next.current?.focus();
  }, [full]);

  const steps: Step[] = ["intro", ...QUESTIONS.filter((s) => s !== "companies" || known !== null), ...(interest ? (["ready"] as const) : []), "end"];
  const go1 = (by: 1 | -1, from = steps) => {
    setProblem("");
    setStep(from[from.indexOf(step) + by] ?? "end");
  };
  /** After the last question. */
  const leave = (answers: Answers) => {
    if (answers.interest || answers.hold || before) void keep(answers);
    setBefore(answers);
    setInterest(answers.interest);
    setHold(answers.hold);
    setStep(answers.interest ? "ready" : "end");
  };
  const skip = () => {
    if (step === "interest") {
      setInterest(null);
      setStep("hold");
    } else if (step === "hold") leave({ interest, hold: null });
    else go1(1);
  };
  const forward = () => (step === "hold" ? leave({ interest, hold }) : go1(1));
  const finish = () => {
    dialog.current!.close();
    if (window.location.pathname !== "/") go("/");
  };

  const ready = interest && readyFor(interest, held);
  const look = key ? looks[key] : undefined;
  const turn = async () => {
    setTurning(true);
    setProblem("");
    const said = await turnOnReady(ready!);
    setTurning(false);
    if (typeof said !== "string") return setProblem(said.problem);
    setOn(said);
    setStep("end");
  };

  const question = QUESTIONS.filter((s) => s !== "companies" || known !== null).indexOf(step);
  const count = known === null ? 2 : 3;
  const answered = step === "companies" ? chosen.length > 0 : step === "interest" ? interest !== null : hold !== null;
  const heading = step === "ready" ? (ready?.name ?? "") : step === "end" ? (on === "on" ? "Your workflow is on" : on === "already" ? "This workflow is on already" : "That is all") : TITLES[step];
  return (
    <dialog ref={dialog} className={`${styles.welcome} ${css.questions}`} aria-labelledby="first-title" aria-describedby="first-text" onClose={onDone}>
      <div className={css.head}>
        <p className={styles.step}>{question >= 0 ? `Question ${question + 1} of ${count}` : step === "ready" ? "A ready workflow for your answers" : "Falcon"}</p>
        {step !== "end" && step !== "ready" && (
          <button type="button" className={css.quiet} onClick={() => dialog.current!.close()}>
            Skip all
          </button>
        )}
      </div>
      <h2 id="first-title" ref={title} tabIndex={-1}>
        {heading}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (question >= 0 && answered) forward();
        }}
      >
        <div className={css.body}>
          {step === "intro" && (
            <div id="first-text">
              <p>US companies tell the SEC, the US stock market authority, what happens to them: results, purchases by their own officers, buybacks, bad news. Falcon collects this every day.</p>
              <p>A workflow says what to do when something like that happens, and Falcon does it with virtual money. This is a test version, and nothing in it is investment advice.</p>
              <p>{known === null ? "Two" : "Three"} short questions show you how it works. You can skip each of them.</p>
            </div>
          )}
          {step === "companies" && (
            <>
              <p id="first-text">{full ? `That is ${MOST}. You can follow more later: the search is at the top of every page.` : `Choose up to ${MOST}, by name or ticker. Falcon then shows you their newest events.`}</p>
              {known ? (
                <>
                  {!full && (
                    <Search
                      onChoose={(company) => {
                        followNow(company.cik, known);
                        void get<{ event: Event | null }>(`/first?cik=${company.cik}`).then((found) => found && setEvents((all) => ({ ...all, [company.cik]: found.event })));
                        setChosen((all) => (all.some((c) => c.cik === company.cik) ? all : [...all, company]));
                      }}
                    />
                  )}
                  <ul className={css.chosen} aria-label="Chosen companies">
                    {chosen.map((c) => (
                      <Chosen key={c.cik} company={c} event={events[c.cik]} known={known} onRemove={() => (setChosen(chosen.filter((x) => x !== c)), title.current!.focus())} />
                    ))}
                  </ul>
                </>
              ) : (
                <p>One moment.</p>
              )}
            </>
          )}
          {step === "interest" && (
            <>
              <p id="first-text">Falcon shows you one workflow that watches for it.</p>
              <Choice label="Interest" all={INTERESTS} value={interest} onChange={setInterest} />
            </>
          )}
          {step === "hold" && (
            <>
              <p id="first-text">The workflow sells after this time.</p>
              <Choice label="Time" all={HOLDS} value={hold} onChange={setHold} />
            </>
          )}
          {step === "ready" && ready && (
            <div id="first-text" className={css.ready}>
              <p className={css.what}>{ready.said}</p>
              <div className={css.past} aria-busy={look === undefined}>
                {look === undefined ? <p>Counting what it did in the past.</p> : look === null ? <p>{NOT_COUNTED}</p> : [...pastSaid(look), lastSaid(look.last)].map((text) => <p key={text}>{text}</p>)}
              </div>
              <p>It shows how Falcon works, with virtual money. It is no advice to buy or sell, and you can turn it off at any time.</p>
            </div>
          )}
          {step === "end" && (
            <div id="first-text">
              {on ? (
                <p>{on === "on" ? "From now on it waits for new events. " : ""}You see what it does on your Portfolio page. Under Workflows you can look at it, change it or turn it off.</p>
              ) : (
                <p>Your Portfolio page shows what you can do first. {chosen.length > 0 ? "The companies you chose are there too." : "Under Events you see what companies reported."}</p>
              )}
              <p>Is something wrong, missing or hard to understand? Press Feedback at the bottom of the bar on the left and write it down. That is what this test is for.</p>
            </div>
          )}
        </div>
        <p className={css.problem} role="alert">
          {problem}
        </p>
        <div className={styles.buttons}>
          {step !== "intro" && step !== "end" && step !== FIRST[start] && (
            <button type="button" className={styles.skip} disabled={turning} onClick={() => go1(-1)}>
              Back
            </button>
          )}
          {question >= 0 && (
            <>
              {(step !== "companies" || !answered) && (
                <button type="button" onClick={skip}>
                  Skip
                </button>
              )}
              <button key="next" ref={next} type="submit" className={styles.next} disabled={!answered}>
                Next
              </button>
            </>
          )}
          {step === "intro" && (
            <button type="button" className={styles.next} onClick={() => go1(1)}>
              Start
            </button>
          )}
          {step === "ready" && (
            <>
              <button type="button" disabled={turning} onClick={() => setStep("end")}>
                Not now
              </button>
              <button type="button" className={styles.next} disabled={turning || look === undefined || !ready} onClick={turn}>
                {turning ? "Turning it on" : "Turn it on"}
              </button>
            </>
          )}
          {step === "end" && (
            <button type="button" className={styles.next} onClick={finish}>
              Go to your portfolio
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
