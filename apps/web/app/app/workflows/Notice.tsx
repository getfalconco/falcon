"use client";

import { fullDate } from "../portfolio";
import { useData } from "./data";
import styles from "./workflows.module.css";

/** Above the boxes and the list when something about the data is not as it should be. */
export default function Notice({ problem }: { problem?: string | null }) {
  const data = useData();
  const text = problem ?? (data === null ? "The market data is not there right now, so nothing can be counted. Your workflows are still here and can be changed." : data.old ? `The newest prices here are from ${fullDate(data.last)}. What came after that day is not counted.` : null);
  return text === null ? null : (
    <p role="status" className={styles.trouble}>
      {text}
    </p>
  );
}
