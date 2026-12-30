import type { ReactNode } from "react";
import FalconMark from "../app/FalconMark";
import styles from "./account.module.css";

export default function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.card}>
      <FalconMark />
      <h1 className={styles.title}>{title}</h1>
      {children}
    </div>
  );
}
