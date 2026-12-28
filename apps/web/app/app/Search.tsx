"use client";

import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import styles from "./app.module.css";
import css from "./Search.module.css";
import { companyPath } from "./events/types";
import shared from "./portfolio.module.css";
import { asker, isSlash, tidy, type Answer, type Found } from "./search/lookup";
import { useEscape } from "./useEscape";

/** Finds a company by its ticker or name and opens its page: an ARIA combobox with a list. "/" leads to it. */
export default function Search() {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  /** The newest answer. While a newer one is on its way the old list stays, so that it does not flicker. */
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [active, setActive] = useState(0);
  const [leaving, leave] = useTransition();
  /** Enter was pressed before the answer was there: the first company opens when it comes. */
  const hurry = useRef(false);

  const go = ({ ticker }: Found) => {
    hurry.current = false;
    setOpen(false);
    // The text stays until the page is there.
    leave(() => {
      router.push(companyPath(ticker));
      setText("");
      setAnswer(null);
    });
  };
  const told = useRef<(answer: Answer) => void>(() => undefined);
  useEffect(() => {
    told.current = (next) => {
      setAnswer(next);
      setActive(0);
      if (hurry.current && next.companies?.length) go(next.companies[0]);
      hurry.current = false;
    };
  });
  const [ask] = useState(() => asker((next) => told.current(next)));
  // Nothing may come back after the page has changed.
  useEffect(() => () => ask(""), [ask]);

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
  const current = answer?.text === q;
  useEscape(open && q !== "", () => {
    hurry.current = false;
    setOpen(false);
  });

  const type = (value: string) => {
    hurry.current = false;
    setText(value);
    setOpen(true);
    if (!tidy(value)) setAnswer(null);
    ask(value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "Enter") {
      if (!q || leaving) return;
      setOpen(true);
      if (current && answer.companies) {
        if (answer.companies.length > 0) go(answer.companies[active]);
      } else {
        hurry.current = true;
        ask(text, true);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!q) return;
      e.preventDefault();
      if (!shown) return setOpen(true);
      if (companies.length > 0) setActive((active + (e.key === "ArrowDown" ? 1 : companies.length - 1)) % companies.length);
    } else if (e.key === "Escape" && !open) setText("");
  };

  const problem = shown && answer.companies === null ? "Search did not work. Try again, or reload the page." : shown && current && companies.length === 0 ? "No company found" : "";
  return (
    <div className={css.box} onBlur={() => setOpen(false)}>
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
          aria-expanded={companies.length > 0}
          aria-controls={`${id}list`}
          aria-activedescendant={companies.length > 0 ? `${id}${active}` : undefined}
          aria-busy={leaving || undefined}
          value={text}
          onChange={(e) => type(e.target.value)}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </label>
      {/* A press here must not take the focus from the text. */}
      <ul id={`${id}list`} role="listbox" aria-label="Companies" className={css.list} hidden={companies.length === 0} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        {companies.map((c, i) => (
          <li key={c.ticker} id={`${id}${i}`} role="option" aria-selected={i === active} onPointerMove={() => setActive(i)} onClick={() => go(c)}>
            <span className={css.ticker}>{c.ticker}</span>
            <span className={css.name}>{c.name}</span>
            {c.sector && <span className={css.sector}>{c.sector}</span>}
          </li>
        ))}
      </ul>
      {problem && (
        <p className={`${css.list} ${css.problem}`} onMouseDown={(e) => e.preventDefault()}>
          {problem}
        </p>
      )}
      <span role="status" className={shared.announced}>
        {problem || (companies.length > 0 && current ? `${companies.length} ${companies.length === 1 ? "company" : "companies"}` : "")}
      </span>
    </div>
  );
}
