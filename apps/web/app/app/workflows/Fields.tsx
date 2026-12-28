"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LIMITS, type Body } from "./model";
import { sayNumber, type Choice, type Num, type Part } from "./sentences";
import styles from "./workflows.module.css";

/** "nodrag" and "nopan" keep the canvas from taking the pointer; they do nothing elsewhere. */
export const STILL = "nodrag nopan";

export type Change = (body: Body, field: string) => void;

/** Words with the browser's own list of choices lying over them, so that a click, a key and a screen reader all find it. */
export function Select({ part: { label, value, text, options, field, to }, look = styles.value, onChange }: { part: Choice; look?: string; onChange: Change }) {
  return (
    <span className={`${look} ${STILL}`}>
      <span aria-hidden>{text}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(to(e.target.value), field)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.off}>
            {o.off && o.value !== value ? `${o.name} (no real data yet)` : o.name}
          </option>
        ))}
      </select>
    </span>
  );
}

/**
 * A number typed in place. What is within the limits counts at once; anything else is only said to be wrong, and on
 * leaving the field it goes to the nearest limit or back to the last good number. So no flow ever holds a bad one.
 */
function NumberField({ part: { label, limit, value, before, after, optional, note, field, to }, onChange, onDone }: { part: Num; onChange: Change; onDone: (byKey: boolean) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const { min, max, whole } = LIMITS[limit];
  const parse = (text: string) => (/^\s*\d*[.,]?\d+\s*$|^\s*\d+[.,]\s*$/.test(text) ? Number(text.replace(",", ".")) : null);
  const fine = (n: number | null): n is number => n !== null && n >= min && n <= max && (!whole || Number.isInteger(n));
  const typed = draft === null ? value : parse(draft);
  const empty = draft !== null && draft.trim() === "";
  const wrong = draft !== null && !(empty && optional) && !fine(typed);
  // An undo while the field has the focus changes the value under what was typed.
  const text = draft !== null && (wrong || empty || typed === value) ? draft : String(value);
  const give = (n: number | null) => n !== value && onChange(to(n), field);
  useEffect(() => input.current!.select(), []);
  return (
    <span className={`${styles.numberField} ${STILL}`}>
      {before}
      <input
        ref={input}
        type="text"
        inputMode={whole ? "numeric" : "decimal"}
        autoComplete="off"
        style={{ width: `${Math.max(2, text.length) + 1}ch` }}
        aria-label={`${label}, ${`${before ?? ""}${after}`.trim() || "a number"}`}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong || note ? id : undefined}
        value={text}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = parse(e.target.value);
          if (fine(n)) give(n);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onDone(true);
        }}
        onBlur={() => {
          if (empty && optional) give(null);
          else if (wrong && typed !== null) give(Math.min(max, Math.max(min, whole ? Math.round(typed) : typed)));
          onDone(false);
        }}
      />
      <span aria-hidden>{after}</span>
      {wrong ? (
        <span id={id} role="alert" className={styles.wrong}>
          {whole ? "A whole number, " : ""}
          {min} to {max}
        </span>
      ) : (
        note && (
          <span id={id} className={styles.wrong}>
            {note}
          </span>
        )
      )}
    </span>
  );
}

/** A number of the sentence. A click makes it a field, and leaving that makes it words again. */
function NumberPart({ part, start, onChange }: { part: Num; /** Begins as a field. */ start: boolean; onChange: Change }) {
  const [typing, setTyping] = useState(start);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (!typing && back.current) button.current?.focus({ preventScroll: true });
    back.current = false;
  }, [typing]);
  if (typing) {
    return (
      <NumberField
        part={part}
        onChange={onChange}
        onDone={(byKey) => {
          // Leaving by a key first blurs the field, which counts what was typed; the focus then comes back here.
          if (byKey) {
            back.current = true;
            (document.activeElement as HTMLElement).blur();
          } else setTyping(false);
        }}
      />
    );
  }
  const text = sayNumber(part);
  return (
    <button ref={button} type="button" className={`${styles.value} ${STILL}`} aria-label={`${part.label}: ${text}`} onClick={() => setTyping(true)}>
      {text}
    </button>
  );
}

/** One sentence with the parts of it that can be changed. `typing`: the field that was just added. */
export const Sentence = ({ parts, typing, onChange }: { parts: Part[]; typing?: string | null; onChange: Change }) => (
  <p className={styles.say}>
    {parts.map((part, i) => {
      if (typeof part === "string") return part;
      const key = `${i} ${part.field} ${part.label}`;
      return part.kind === "choice" ? <Select key={key} part={part} onChange={onChange} /> : <NumberPart key={key} part={part} start={typing === part.field} onChange={onChange} />;
    })}
  </p>
);
