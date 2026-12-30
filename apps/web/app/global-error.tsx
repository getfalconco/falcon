"use client";

import { useEffect } from "react";
import { isAppHost } from "@/lib/app-host";
import { reportProblem } from "./app/usage/track";

/** The last resort, when not even the outer layout can be shown. It has no styles of its own page to rely on. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  // The site has no accounts, and only somebody who is signed in can report.
  useEffect(() => {
    if (isAppHost(window.location.host)) reportProblem(error);
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeContent: "center", gap: 12, textAlign: "center", fontFamily: "system-ui, sans-serif", background: "#fafaf8", color: "#1c1c1c" }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Something went wrong</h1>
        <p style={{ margin: 0 }}>This page could not be shown.</p>
        <a href="" style={{ color: "inherit", textDecoration: "underline" }}>
          Try again
        </a>
      </body>
    </html>
  );
}
