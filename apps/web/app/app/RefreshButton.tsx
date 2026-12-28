"use client";

import Refresh04Icon from "@hugeicons/core-free-icons/Refresh04Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { refresher } from "./load";
import { loadMyPortfolio } from "./my-portfolio";
import type { Portfolio } from "./portfolio";
import styles from "./portfolio.module.css";

/** Signed out meanwhile, there is no answer: the page is loaded again, which leads to /sign-in. */
async function reload(): Promise<Portfolio> {
  const portfolio: Portfolio | undefined = await loadMyPortfolio();
  if (portfolio) return portfolio;
  window.location.reload();
  throw new Error("Signed out");
}

/** Loads the portfolio again. The icon turns meanwhile, and always to the end of a turn. */
export default function RefreshButton({ onLoading, onLoaded }: { onLoading: (loading: boolean) => void; onLoaded: (portfolio: Portfolio) => void }) {
  const [turning, setTurning] = useState(false);
  const [outcome, setOutcome] = useState<"loaded" | "failed" | null>(null);
  const loading = useRef(false);

  const [refresh] = useState(() => {
    const set = (now: boolean) => {
      loading.current = now;
      onLoading(now);
    };
    return refresher(reload, {
      start: () => {
        set(true);
        setTurning(true);
        setOutcome(null);
      },
      loaded: (portfolio) => {
        set(false);
        onLoaded(portfolio);
        setOutcome("loaded");
      },
      failed: () => {
        set(false);
        setOutcome("failed");
      },
    });
  });

  return (
    <>
      <span role="status" className={outcome === "failed" ? styles.refreshFailed : styles.announced}>
        {outcome === "failed" ? "Could not refresh" : outcome === "loaded" ? "Portfolio refreshed" : ""}
      </span>
      <button type="button" className={styles.square} aria-label="Refresh" aria-busy={turning} onClick={() => !turning && refresh()}>
        <span className={styles.refreshIcon} data-turning={turning || undefined} onAnimationIteration={() => !loading.current && setTurning(false)}>
          <HugeiconsIcon icon={Refresh04Icon} size={15} strokeWidth={2} />
        </span>
      </button>
    </>
  );
}
