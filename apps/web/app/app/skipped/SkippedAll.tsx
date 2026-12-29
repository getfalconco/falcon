"use client";

import { useState } from "react";
import overview from "../overview.module.css";
import Skipped, { type Ask } from "./Skipped";

const ask: Ask = ({ reason, skip, compare }, signal) => fetch(`/skipped?${new URLSearchParams({ ...(reason !== undefined && { reason }), ...(skip && { skip: String(skip) }), ...(compare && { compare: "1" }) })}`, { signal });

/** Of all workflows of the account together. */
export default function SkippedAll() {
  return <Skipped ask={ask} />;
}

/** Below the page without a trade: counted only when somebody wants to know. */
export function Without() {
  const [open, setOpen] = useState(false);
  return (
    <section className={`${overview.panel} ${overview.more}`} aria-label="Signals without a trade">
      <div className={overview.title}>
        <h2>Signals without a trade</h2>
        <button type="button" className={overview.pill} aria-expanded={open} aria-pressed={open} onClick={() => setOpen(!open)}>
          Why did it not buy?
        </button>
      </div>
      {open && <SkippedAll />}
    </section>
  );
}
