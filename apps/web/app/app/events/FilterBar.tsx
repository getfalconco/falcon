"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState } from "react";
import { useGoing } from "../Going";
import data from "../data/data.module.css";
import shared from "../portfolio.module.css";
import Menu, { below, opens, type MenuState } from "../workflows/Menu";
import { NO_FILTERS, address, strengthsOf, toggled, type EventFilters } from "./filters";
import { STRENGTHS, sentence } from "./types";

const FIELDS = ["q", "from", "to"] as const;
const WAIT = 500;

/** What the list below shows. Every choice is a new address, so Back, Reload and a link work. */
export default function FilterBar({ filters, types }: { filters: EventFilters; types: string[] }) {
  const { go, going } = useGoing();
  /** What was asked for last, a moment ahead of what is shown: a second click builds on the first. */
  const [wanted, setWanted] = useState(filters);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const waiting = useRef<ReturnType<typeof setTimeout>>();
  const field = (name: (typeof FIELDS)[number]) => form.current!.elements.namedItem(name) as HTMLInputElement;
  const show = (change: Partial<EventFilters> = {}) => {
    clearTimeout(waiting.current);
    const typed: Partial<EventFilters> = {};
    // Half a date is not valid: until it is whole the old one stays.
    for (const name of FIELDS) if (field(name).validity.valid) typed[name] = field(name).value.trim();
    const next = { ...wanted, ...typed, page: 1, ...change };
    setWanted(next);
    go(address(next), form.current);
  };

  // Another view was opened, for example with Back: the fields follow, but not the one somebody types in.
  useEffect(() => {
    setWanted(filters);
    for (const name of FIELDS) {
      const input = form.current!.elements.namedItem(name) as HTMLInputElement;
      if (document.activeElement !== input) input.value = filters[name];
    }
  }, [filters]);
  useEffect(() => () => clearTimeout(waiting.current), []);

  const on = strengthsOf(wanted);
  const openTypes = (button: Element) =>
    setMenu({
      label: "Type",
      ...below(button),
      // Somebody who picks a type wants to see all of it, however strong.
      groups: [{ label: "Show", items: ["", ...types].map((type) => ({ name: type ? sentence(type) : "All types", on: wanted.type === type, act: () => show({ type, strengths: null }) })) }],
    });

  return (
    <div className={`${shared.positionsHead} ${data.controls}`} aria-busy={going}>
      <div className={shared.joined} role="group" aria-label="Strength">
        {STRENGTHS.map((s) => (
          <button key={s} type="button" aria-pressed={on.includes(s)} onClick={() => show({ strengths: toggled(wanted, s).strengths })}>
            {sentence(s)}
          </button>
        ))}
      </div>
      <form
        ref={form}
        className={data.fields}
        role="search"
        aria-label="Filter events"
        noValidate
        onChange={() => {
          clearTimeout(waiting.current);
          waiting.current = setTimeout(show, WAIT);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <label className={data.search}>
          <HugeiconsIcon icon={Search01Icon} size={13} strokeWidth={1.75} aria-hidden />
          <input name="q" type="text" aria-label="Filter by ticker or company" placeholder="Ticker or company" autoComplete="off" spellCheck={false} maxLength={80} defaultValue={filters.q} />
        </label>
        <span className={data.dates}>
          {(["from", "to"] as const).map((name) => (
            <label key={name}>
              {sentence(name)}
              <input name={name} type="date" defaultValue={filters[name]} min="2000-01-01" max="2099-12-31" />
            </label>
          ))}
        </span>
        <button type="button" className={shared.filter} aria-pressed={wanted.mine} aria-label="Mine: companies that you follow or that your workflows hold" title="Companies that you follow or that your workflows hold" data-on={wanted.mine || undefined} onClick={() => show({ mine: !wanted.mine })}>
          Mine
        </button>
        <button type="button" className={shared.filter} {...opens("events-type", menu?.from)} data-on={wanted.type ? true : undefined} onClick={(e) => (menu ? setMenu(null) : openTypes(e.currentTarget))}>
          {wanted.type ? sentence(wanted.type) : "All types"}
          <HugeiconsIcon icon={ArrowDown01Icon} size={12} strokeWidth={2} aria-hidden />
        </button>
        {address({ ...wanted, page: 1 }) !== address(NO_FILTERS) && (
          <button
            type="button"
            className={shared.filter}
            onClick={() => {
              for (const name of FIELDS) field(name).value = "";
              show(NO_FILTERS);
            }}
          >
            Clear
          </button>
        )}
      </form>
      {menu && <Menu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
