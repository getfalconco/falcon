"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import styles from "./account.module.css";

/** The way back into the app, which says at once that it was pressed. */
export default function BackToFalcon() {
  const router = useRouter();
  const [going, start] = useTransition();
  return (
    <a
      className={styles.submit}
      href="/"
      aria-disabled={going || undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        start(() => router.push("/"));
      }}
    >
      {going ? "Opening Falcon" : "Back to Falcon"}
    </a>
  );
}
