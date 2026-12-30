"use client";

import { useEffect } from "react";
import Card from "../account/Card";
import styles from "../account/account.module.css";
import app from "./app.module.css";
import { reportProblem } from "./usage/track";

/** Instead of a page of the app that broke, on the server or in the browser. */
export default function AppError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => reportProblem(error), [error]);
  return (
    <main className={app.canvas}>
      <Card title="Something went wrong">
        <p className={styles.text}>This page could not be shown. Try again in a moment.</p>
        {/* The same address anew: after a new version, this page's code may be gone. */}
        <a className={styles.submit} href="">
          Try again
        </a>
      </Card>
    </main>
  );
}
