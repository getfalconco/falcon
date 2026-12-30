import { GeistSans } from "geist/font/sans";
import type { ReactNode } from "react";
import Frame from "../app/Frame";
import styles from "./account.module.css";

/** The app's frame with one panel and nothing around it. */
export default function Shell({ children }: { children: ReactNode }) {
  return (
    <Frame className={GeistSans.className}>
      <div className={styles.bar}>
        <main className={styles.panel}>{children}</main>
      </div>
    </Frame>
  );
}
