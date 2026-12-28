"use client";

import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import data from "../data/data.module.css";
import { LAST_PAGE } from "../data/filters";
import shared from "../portfolio.module.css";
import styles from "./events.module.css";
import { address, type EventFilters } from "./filters";
import { LIST, SCROLLER } from "./ids";

/** The way to older events and back. Another page starts at its top. */
export default function Pages({ filters, more }: { filters: EventFilters; more: boolean }) {
  const nav = useRef<HTMLElement>(null);
  const { page } = filters;
  const shown = useRef(page);
  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    document.getElementById(SCROLLER)!.scrollTop = 0;
    if (nav.current?.contains(document.activeElement)) document.getElementById(LIST)?.focus({ preventScroll: true });
  }, [page]);
  if (page === 1 && !more) return null;
  const link = (to: number) => ({ href: address({ ...filters, page: to }), prefetch: false, scroll: false, className: `${shared.filter} ${styles.page}` });
  return (
    <nav ref={nav} className={data.pages} aria-label="Pages">
      <span>Page {page}</span>
      {page === LAST_PAGE && <span>Search or pick a date to go further back</span>}
      <span className={data.steps}>
        {page > 1 && (
          <Link {...link(page - 1)}>
            <HugeiconsIcon icon={ArrowLeft01Icon} size={12} strokeWidth={2} aria-hidden />
            Newer
          </Link>
        )}
        {more && (
          <Link {...link(page + 1)}>
            Older
            <HugeiconsIcon icon={ArrowRight01Icon} size={12} strokeWidth={2} aria-hidden />
          </Link>
        )}
      </span>
    </nav>
  );
}
