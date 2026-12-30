import { useEffect, useLayoutEffect, useRef } from "react";

/** What Escape can close, the latest on top. */
const open: (() => void)[] = [];

const onKeyDown = (e: KeyboardEvent) => {
  if (e.key === "Escape") open.at(-1)?.();
};

/** While `active`, Escape calls `close`, but only once everything opened later is closed. */
export function useEscape(active: boolean, close: () => void) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!active) return;
    const entry = () => latest.current();
    if (open.push(entry) === 1) document.addEventListener("keydown", onKeyDown);
    return () => {
      open.splice(open.indexOf(entry), 1);
      if (open.length === 0) document.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}
