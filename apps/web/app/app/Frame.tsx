import FlaskConicalIcon from "@hugeicons/core-free-icons/FlaskConicalIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";
import Welcome from "./Welcome";
import styles from "./app.module.css";

/** The dark line around the whole page, thicker at the top to hold the notice, which every page has. */
export default function Frame({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div className={`${className} ${styles.frame}`}>
      <div className={styles.notice}>
        <HugeiconsIcon icon={FlaskConicalIcon} size={16} strokeWidth={1.5} aria-hidden />
        <span className={styles.mode}>Early Access Mode</span>
        <span className={styles.test}>Test version. Virtual money. Not investment advice.</span>
      </div>
      {children}
      <Welcome />
    </div>
  );
}
