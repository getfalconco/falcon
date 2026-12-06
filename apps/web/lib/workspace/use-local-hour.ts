"use client";

import { useEffect, useState } from "react";

/** The viewer's local hour, read on the client only and re-checked at every minute boundary; null before mount. */
export function useLocalHour(): number | null {
  const [hour, setHour] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const now = new Date();
      setHour(now.getHours());
      timer = setTimeout(tick, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return hour;
}
