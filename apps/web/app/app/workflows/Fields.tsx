"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { LIMITS, type Limit } from "./model";
import styles from "./workflows.module.css";

/** "nodrag" and "nopan" keep the canvas from taking the pointer; they do nothing elsewhere. */
const STILL = "nodrag nopan";

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; name: string; /** Shown, but it cannot be chosen. */ off?: boolean }[]; onChange: (value: T) => void }) {
  return (
    <span className={`${styles.select} ${STILL}`}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.off}>
            {o.off && o.value !== value ? `${o.name} (no real data yet)` : o.name}
          </option>
        ))}
      </select>
      <HugeiconsIcon icon={ArrowDown01Icon} size={11} strokeWidth={2} aria-hidden />
    </span>
  );
}

type NumberProps = { label: string; limit: Limit; unit?: string } & ({ value: number; optional?: false; onChange: (value: number) => void } | { value: number | null; optional: true; onChange: (value: number | null) => void });

/**
 * A number typed in place. What is within the limits counts at once; anything else is only said to be wrong, and on
 * leaving the field it goes to the nearest limit or back to the last good number. So no flow ever holds a bad one.
 */
export function NumberField({ label, limit, unit, value, optional, onChange }: NumberProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const { min, max, whole } = LIMITS[limit];
  const parse = (text: string) => (/^\s*\d*[.,]?\d+\s*$|^\s*\d+[.,]\s*$/.test(text) ? Number(text.replace(",", ".")) : null);
  const fine = (n: number | null): n is number => n !== null && n >= min && n <= max && (!whole || Number.isInteger(n));
  const typed = draft === null ? value : parse(draft);
  const empty = draft !== null && draft.trim() === "";
  const wrong = draft !== null && !(empty && optional) && !fine(typed);
  // An undo while the field has the focus changes the value under what was typed.
  const text = draft !== null && (wrong || typed === value) ? draft : value === null ? "" : String(value);
  const give = (n: number | null) => n !== value && (onChange as (value: number | null) => void)(n);
  return (
    <span className={`${styles.numberField} ${STILL}`}>
      <input
        type="text"
        inputMode={whole ? "numeric" : "decimal"}
        autoComplete="off"
        size={4}
        aria-label={unit ? `${label}, ${unit}` : label}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? id : undefined}
        placeholder={optional ? "none" : undefined}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = parse(e.target.value);
          if (fine(n)) give(n);
          else if (optional && e.target.value.trim() === "") give(null);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={() => {
          if (wrong && typed !== null) give(Math.min(max, Math.max(min, whole ? Math.round(typed) : typed)));
          setDraft(null);
        }}
      />
      {unit && <span aria-hidden>{unit}</span>}
      {wrong && (
        <span id={id} role="alert" className={styles.wrong}>
          {whole ? "A whole number, " : ""}
          {min} to {max}
        </span>
      )}
    </span>
  );
}
