"use client";

import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useGoing } from "./Going";
import styles from "./app.module.css";
import css from "./Search.module.css";
import { companyPath } from "./events/types";
import Follow, { useFollow } from "./follow/Follow";
import type { Known } from "./follow/known";
import shared from "./portfolio.module.css";
import { searchHere } from "./search/here";
import { asker, isSlash, tidy, type Answer, type Found } from "./search/lookup";
import { useEscape } from "./useEscape";

const NOBODY: Known = { at: 0, ciks: [] };

/** Once the page and what it shows are there, so that nothing on it waits for this. */
function whenQuiet(work: () => void): () => void {
  const soon = () => (window.requestIdleCallback ? window.requestIdleCallback(work, { timeout: 2_000 }) : setTimeout(work, 500));
  if (document.readyState === "complete") soon();
  else window.addEventListener("load", soon, { once: true });
  return () => window.removeEventListener("load", soon);
}

/** One for the open page and all its search fields. */
const here = searchHere();

/**
 * Finds a company by its ticker or name and opens its page, or follows it: an ARIA combobox with a grid of two columns.
 * The focus stays in the field; the right arrow at its end leads to the Follow button. "/" leads to the field.
 * With `onChoose` it only says which company was chosen, and the list stands below the field instead of over the page.
 */
export default function Search({ onChoose }: { onChoose?: (company: Found) => void }) {
  const { go: goTo } = useGoing();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  /** The newest answer. While a newer one is on its way the old list stays, so that it does not flicker. */
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [active, setActive] = useState(0);
  /** The Follow button of the active company, and not the company itself. */
  const [onFollow, setOnFollow] = useState(false);
  /** Enter was pressed before the answer was there: the first company opens when it comes. */
  const hurry = useRef(false);

  const go = (company: Found) => {
    hurry.current = false;
    setOpen(false);
    setText("");
    setAnswer(null);
    // Nothing may come back after that.
    ask("");
    if (onChoose) onChoose(company);
    else goTo(companyPath(company.ticker));
  };
  const told = useRef<(answer: Answer) => void>(() => undefined);
  useEffect(() => {
    told.current = (next) => {
      setAnswer(next);
      setActive(0);
      setOnFollow(false);
      if (hurry.current && next.companies?.length) go(next.companies[0]);
      hurry.current = false;
    };
  });
  const [ask] = useState(() => asker((next) => told.current(next), here));
  useEffect(() => () => ask(""), [ask]);
  useEffect(() => whenQuiet(here.ready), []);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!isSlash(e, e.target instanceof Element ? e.target : null, document.querySelector("dialog[open]") !== null)) return;
      e.preventDefault();
      input.current!.focus();
      input.current!.select();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const q = tidy(text);
  const shown = open && q !== "" && answer !== null;
  const companies = (shown && answer.companies) || [];
  const followed = useSyncExternalStore(here.listen, here.known, () => null);
  const known = onChoose ? null : followed;
  const current = answer?.text === q;
  const chosen = companies[active];
  const follow = useFollow(chosen?.cik ?? "", known ?? NOBODY);
  useEscape(open && q !== "", () => {
    hurry.current = false;
    setOpen(false);
  });

  const type = (value: string) => {
    hurry.current = false;
    setText(value);
    setOpen(true);
    setOnFollow(false);
    if (!tidy(value)) setAnswer(null);
    ask(value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "Enter") {
      // Chooses a company, and does not send the form that the field may be in.
      e.preventDefault();
      if (!q) return;
      setOpen(true);
      if (current && answer.companies) {
        if (onFollow && chosen) follow.click();
        else if (answer.companies.length > 0) go(answer.companies[active]);
      } else {
        hurry.current = true;
        ask(text, true);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!q) return;
      e.preventDefault();
      if (!shown) return setOpen(true);
      if (companies.length > 0) setActive((active + (e.key === "ArrowDown" ? 1 : companies.length - 1)) % companies.length);
    } else if (e.key === "ArrowRight" && !onFollow && !e.shiftKey && chosen && known) {
      const { selectionStart, value } = input.current!;
      // Before the end of the text the arrow moves the cursor.
      if (selectionStart !== value.length) return;
      e.preventDefault();
      setOnFollow(true);
    } else if (e.key === "ArrowLeft" && onFollow) {
      e.preventDefault();
      setOnFollow(false);
    } else if (e.key === "Escape") {
      // The first one only closes the list, not the dialog around it.
      if (open && q) e.preventDefault();
      else setText("");
    }
  };

  const problem = shown && answer.companies === null ? "Search did not work. Try again, or reload the page." : shown && current && companies.length === 0 ? "No company found" : "";
  return (
    <div className={onChoose ? `${css.box} ${css.inside}` : css.box} onBlur={() => setOpen(false)}>
      <label className={styles.search}>
        <HugeiconsIcon icon={Search01Icon} size={16} strokeWidth={1.5} />
        <input
          ref={input}
          type="text"
          placeholder="Search companies"
          aria-label="Search companies"
          spellCheck={false}
          autoComplete="off"
          maxLength={80}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="grid"
          aria-expanded={companies.length > 0}
          aria-controls={`${id}list`}
          aria-activedescendant={companies.length > 0 ? `${id}${active}${onFollow ? "follow" : ""}` : undefined}
          value={text}
          onChange={(e) => type(e.target.value)}
          onFocus={() => (setOpen(true), here.ready())}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </label>
      {/* A press here must not take the focus from the text. */}
      <div id={`${id}list`} role="grid" aria-label="Companies" className={css.list} hidden={companies.length === 0} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        {companies.map((c, i) => (
          <div key={c.cik} role="row" className={css.row} data-active={i === active || undefined} onPointerMove={() => (setActive(i), setOnFollow(false))}>
            <div id={`${id}${i}`} role="gridcell" aria-selected={i === active && !onFollow} className={css.company} onClick={() => go(c)}>
              <span className={css.name}>{c.name}</span>
              <span className={shared.tickerText}>{c.ticker}</span>
              {c.sector && <span className={css.sector}>{c.sector}</span>}
            </div>
            {known && (
              <div role="gridcell" onClick={() => setActive(i)} data-active={(i === active && onFollow) || undefined}>
                <Follow id={`${id}${i}follow`} inList cik={c.cik} name={c.name} known={known} />
              </div>
            )}
          </div>
        ))}
        {follow.problem && (
          <p className={css.problem} aria-hidden>
            {follow.problem}
          </p>
        )}
      </div>
      {problem && (
        <p className={`${css.list} ${css.problem}`} onMouseDown={(e) => e.preventDefault()}>
          {problem}
        </p>
      )}
      <span role="status" className={shared.announced}>
        {problem || follow.problem || (onFollow && chosen && `${follow.on ? "Following" : "Not following"} ${chosen.name}`) || (companies.length > 0 && current ? `${companies.length} ${companies.length === 1 ? "company" : "companies"}` : "")}
      </span>
    </div>
  );
}
