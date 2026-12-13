"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Check, ChevronsUpDown, Globe, Search } from "lucide-react";
import { countries as FLAG_CODES } from "country-flag-icons";
import * as Flags from "country-flag-icons/react/3x2";
import {
  FIELD_SURFACE,
  ICON_STROKE,
  SEARCH_FIELD_INPUT,
  SEARCH_FIELD_LG,
} from "@/components/ui/field-styles";

/**
 * Country picker for onboarding: the auth field (SEARCH_FIELD_LG, a little
 * taller) with a floating "Country" label, the flag on the left and a list
 * with type-to-search. Flags are the bundled SVGs of country-flag-icons, so
 * nothing is fetched from a third party.
 */

type FlagComponent = (props: { className?: string; "aria-hidden"?: boolean }) => JSX.Element;
const FLAGS = Flags as unknown as Record<string, FlagComponent>;

// country-flag-icons also draws regions and placeholders that are not in ISO 3166-1.
const NOT_ISO = new Set(["AC", "EU", "IC", "TA", "XA", "XC", "XK", "XO"]);

type Country = { code: string; name: string; search: string };

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** All ISO 3166-1 countries, English names from Intl.DisplayNames, sorted by name. */
export const COUNTRIES: Country[] = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  return FLAG_CODES.filter((code) => /^[A-Z]{2}$/.test(code) && !NOT_ISO.has(code))
    .map((code) => {
      const name = names.of(code) ?? code;
      return { code, name, search: fold(name) };
    })
    .sort((a, b) => collator.compare(a.name, b.name));
})();

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

/** The region of the browser's locale (en-GB gives GB), or null when it names none. */
export function guessCountry(): string | null {
  const tags = [...(navigator.languages ?? []), navigator.language, Intl.DateTimeFormat().resolvedOptions().locale];
  for (const tag of tags) {
    try {
      const region = tag ? new Intl.Locale(tag).region : undefined;
      if (region && BY_CODE.has(region)) return region;
    } catch {
      // Not a valid locale tag: try the next one.
    }
  }
  return null;
}

function filterCountries(query: string): Country[] {
  const q = fold(query.trim());
  if (!q) return COUNTRIES;
  const starts: Country[] = [];
  const contains: Country[] = [];
  for (const c of COUNTRIES) {
    if (c.search.startsWith(q) || c.code.toLowerCase() === q) starts.push(c);
    else if (c.search.includes(q)) contains.push(c);
  }
  return [...starts, ...contains];
}

function FlagBox({ code }: { code: string | null }) {
  const Flag = code ? FLAGS[code] : undefined;
  if (!Flag) return <Globe width={18} height={18} strokeWidth={ICON_STROKE} className="shrink-0 text-quiet" aria-hidden />;
  return (
    <span className="flex h-4 w-6 shrink-0 overflow-hidden rounded-[3px] ring-1 ring-black/10">
      <Flag className="h-full w-full" aria-hidden />
    </span>
  );
}

export default function CountrySelect({ value, onChange }: { value: string | null; onChange: (code: string) => void }) {
  const uid = useId();
  const labelId = `${uid}-label`;
  const valueId = `${uid}-value`;
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => filterCountries(query), [query]);
  const selected = value ? BY_CODE.get(value) ?? null : null;

  function openList(initialQuery = "") {
    const list = filterCountries(initialQuery);
    const at = initialQuery ? 0 : list.findIndex((c) => c.code === value);
    setQuery(initialQuery);
    setActive(Math.max(0, at));
    setOpen(true);
  }

  function close(restoreFocus: boolean) {
    setOpen(false);
    setQuery("");
    if (restoreFocus) triggerRef.current?.focus();
  }

  function choose(country: Country | undefined) {
    if (!country) return;
    onChange(country.code);
    close(true);
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // close() only uses refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // optionId is derived from the stable useId value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  function onTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openList();
    } else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typing on the closed field starts a search with that letter.
      e.preventDefault();
      openList(e.key);
    }
  }

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const last = results.length - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(last, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, last));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <div className={`${SEARCH_FIELD_LG} !h-14 !cursor-pointer`}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={selected ? `${labelId} ${valueId}` : labelId}
          onClick={() => (open ? close(true) : openList())}
          onKeyDown={onTriggerKeyDown}
          className="flex h-full w-full min-w-0 items-center gap-3 text-left outline-none"
        >
          <FlagBox code={selected?.code ?? null} />
          <span className="flex min-w-0 flex-1 flex-col justify-center">
            <span
              id={labelId}
              className={selected ? "text-[11px] leading-4 text-quiet" : "text-[15px] leading-5 text-faint"}
            >
              Country
            </span>
            {selected ? (
              <span id={valueId} className="truncate text-[15px] leading-5 text-fore">
                {selected.name}
              </span>
            ) : null}
          </span>
          <ChevronsUpDown width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0 text-quiet" aria-hidden />
        </button>
      </div>

      {open ? (
        <div
          className={`absolute inset-x-0 top-full z-20 mt-2 overflow-hidden ${FIELD_SURFACE} !shadow-[0_8px_28px_rgba(0,0,0,0.08)]`}
        >
          <div className="flex h-11 items-center gap-2.5 border-b border-line/[0.08] px-3.5 text-[15px]">
            <Search width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0 text-quiet" aria-hidden />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-label="Search countries"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={results.length ? optionId(active) : undefined}
              autoComplete="off"
              spellCheck={false}
              placeholder="Search countries"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKeyDown}
              className={SEARCH_FIELD_INPUT}
            />
          </div>
          <ul id={listId} role="listbox" aria-labelledby={labelId} className="max-h-[264px] overflow-y-auto p-1">
            {results.map((c, i) => (
              <li
                key={c.code}
                id={optionId(i)}
                role="option"
                aria-selected={c.code === value}
                data-active={i === active || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(c)}
                className="flex h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 text-[15px] text-fore data-[active]:bg-surface-2"
              >
                <FlagBox code={c.code} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                {c.code === value ? (
                  <Check width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0 text-quiet" aria-hidden />
                ) : null}
              </li>
            ))}
          </ul>
          {results.length === 0 ? <p className="px-3.5 pb-3 pt-2 text-sm text-quiet">No matches</p> : null}
        </div>
      ) : null}
    </div>
  );
}
