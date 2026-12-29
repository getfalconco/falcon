"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { reportUncaught, track, trackPage } from "./track";

/** In the app's layout, once: notes every page that is opened, and reports errors that nothing caught. */
export default function Usage() {
  const pathname = usePathname();
  // The address that the visitor sees: the middleware serves it from another one.
  useEffect(() => trackPage(window.location.pathname), [pathname]);
  useEffect(() => {
    const onError = (e: ErrorEvent) => reportUncaught(e.error);
    const onRejection = (e: PromiseRejectionEvent) => reportUncaught(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}

/** Beside a message that something could not be shown: notes that somebody saw it. The server has told the error itself. */
export function SawError() {
  useEffect(() => track("error"), []);
  return null;
}
