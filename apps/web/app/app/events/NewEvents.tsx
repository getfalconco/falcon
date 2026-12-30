"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import shared from "../portfolio.module.css";
import { newLabel } from "./days";
import { address, filterParams, type EventFilters } from "./filters";
import { LIST } from "./ids";
import { poll } from "./poll";
import styles from "./events.module.css";

const EVERY = 120_000;

/** Says how many events have come in since the list was made (`mark`). It stands in the title row, so the list moves only when somebody asks for them. */
export default function NewEvents({ mark, filters }: { mark: string; filters: EventFilters }) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [loading, startLoading] = useTransition();
  const params = filterParams(filters);
  params.set("since", mark);
  const question = `/events/new?${params}`;

  useEffect(() => {
    let current = true;
    setCount(0);
    const check = async () => {
      try {
        const response = await fetch(question);
        if (!response.ok) return;
        const { count } = (await response.json()) as { count: number };
        if (current) setCount(count);
      } catch {
        // No connection right now: the next check is two minutes away.
      }
    };
    const stop = poll(check, EVERY, document);
    return () => {
      current = false;
      stop();
    };
  }, [question]);

  const add = () => {
    // This button goes away with the answer.
    document.getElementById(LIST)?.focus({ preventScroll: true });
    startLoading(() => {
      if (filters.page > 1) router.push(address({ ...filters, page: 1 }), { scroll: false });
      router.refresh();
    });
  };
  return (
    <div role="status">
      {count > 0 && (
        <button type="button" className={`${shared.filter} ${styles.new}`} aria-busy={loading} onClick={add}>
          {newLabel(count, filters)}
        </button>
      )}
    </div>
  );
}
