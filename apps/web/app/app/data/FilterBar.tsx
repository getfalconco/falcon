"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import shared from "../portfolio.module.css";
import Menu, { below, opens, type MenuState } from "../workflows/Menu";
import styles from "./data.module.css";
import { TABLES, TYPES, address, type Filters } from "./filters";
import type { Chain } from "./read";

const NAMES = { events: "Events", prices: "Prices", locks: "Locks" };
const FIELDS = ["q", "from", "to"] as const;
const WAIT = 500;

const sentence = (words: string) => words[0].toUpperCase() + words.slice(1);

/** What the table below shows. Every choice is a new address, so Back and Reload work. */
export default function FilterBar({ filters, types, chain, chainFailed }: { filters: Filters; types: string[]; chain: Chain | null; chainFailed: boolean }) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const waiting = useRef<ReturnType<typeof setTimeout>>();
  const field = (name: (typeof FIELDS)[number]) => form.current!.elements.namedItem(name) as HTMLInputElement;
  const show = (change: Partial<Filters> = {}) => {
    clearTimeout(waiting.current);
    const typed: Partial<Filters> = {};
    // Half a date is not valid: until it is whole the old one stays.
    for (const name of FIELDS) if (field(name).validity.valid) typed[name] = field(name).value.trim();
    startLoading(() => router.push(address({ ...filters, ...typed, page: 1, ...change }), { scroll: false }));
  };
  const showSoon = () => {
    clearTimeout(waiting.current);
    waiting.current = setTimeout(show, WAIT);
  };

  // Another view was opened, for example with Back: the fields follow, but not the one somebody types in.
  useEffect(() => {
    for (const name of FIELDS) {
      const input = form.current!.elements.namedItem(name) as HTMLInputElement;
      if (document.activeElement !== input) input.value = filters[name];
    }
  }, [filters]);
  useEffect(() => () => clearTimeout(waiting.current), []);

  const names: Record<string, string> = filters.table === "events" ? Object.fromEntries(types.map((t) => [t, sentence(t)])) : TYPES[filters.table];
  const all = filters.table === "prices" ? "All days" : "All types";
  const openTypes = (button: Element) =>
    setMenu({ label: "Type", ...below(button), groups: [{ label: "Show", items: [["", all], ...Object.entries(names)].map(([type, name]) => ({ name, on: filters.type === type, act: () => show({ type }) })) }] });

  return (
    <div className={`${shared.positionsHead} ${styles.controls}`} aria-busy={loading}>
      <div className={shared.facts}>
        <div className={shared.joined} role="group" aria-label="Table">
          {TABLES.map((table) => (
            <button key={table} type="button" aria-pressed={table === filters.table} onClick={() => show({ table, type: "" })}>
              {NAMES[table]}
            </button>
          ))}
        </div>
        {chainFailed && <span className={shared.fact}>Chain not checked</span>}
        {chain && chain.checked > 0 && (
          <span className={shared.fact} data-broken={chain.brokenAt !== null || undefined} title={chain.hash ? `Last hash ${chain.hash}` : undefined}>
            {chain.brokenAt === null ? `${chain.checked.toLocaleString("en-US")} locks, chain unbroken` : `Chain broken at lock ${chain.brokenAt}`}
          </span>
        )}
      </div>
      <form
        ref={form}
        className={styles.fields}
        role="search"
        noValidate
        onChange={showSoon}
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <label className={styles.search}>
          <HugeiconsIcon icon={Search01Icon} size={13} strokeWidth={1.75} aria-hidden />
          <input name="q" type="text" aria-label="Search by ticker or company" placeholder="Ticker or company" autoComplete="off" spellCheck={false} maxLength={80} defaultValue={filters.q} />
        </label>
        <span className={styles.dates}>
          {(["from", "to"] as const).map((name) => (
            <label key={name}>
              {sentence(name)}
              <input name={name} type="date" defaultValue={filters[name]} min="2000-01-01" max="2099-12-31" />
            </label>
          ))}
        </span>
        <button type="button" className={shared.filter} {...opens("data-type", menu?.from)} data-on={filters.type ? true : undefined} onClick={(e) => (menu ? setMenu(null) : openTypes(e.currentTarget))}>
          {filters.type ? (names[filters.type] ?? filters.type) : all}
          <HugeiconsIcon icon={ArrowDown01Icon} size={12} strokeWidth={2} aria-hidden />
        </button>
        {(filters.q || filters.from || filters.to || filters.type) && (
          <button
            type="button"
            className={shared.filter}
            onClick={() => {
              form.current!.reset();
              show({ q: "", from: "", to: "", type: "" });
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
