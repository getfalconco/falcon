"use client";

import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import styles from "./app.module.css";

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const ZONE = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" });

function Clock() {
  // Empty until mounted: the server knows neither the visitor's time nor their zone.
  const [now, setNow] = useState<Date | null>(null);
  // Ticks on the minute, so the clock never lags the system's.
  useEffect(() => {
    if (!now) return setNow(new Date());
    const id = setTimeout(() => setNow(new Date()), 60_000 - (Date.now() % 60_000) + 20);
    return () => clearTimeout(id);
  }, [now]);
  return (
    <div className={styles.clock}>
      {now && (
        <>
          <time>{TIME.format(now)}</time>
          <span className={styles.zone}>{ZONE.formatToParts(now).find((p) => p.type === "timeZoneName")?.value}</span>
        </>
      )}
    </div>
  );
}

export default function TopBar() {
  return (
    <header className={styles.topbar}>
      <label className={styles.search}>
        <HugeiconsIcon icon={Search01Icon} size={16} strokeWidth={1.5} />
        <input type="text" placeholder="Search companies" aria-label="Search companies" spellCheck={false} autoComplete="off" />
      </label>
      <Clock />
    </header>
  );
}
