"use client";

import type { Kind } from "@/lib/emails/kinds";
import { useAccount } from "./SignOut";
import styles from "./EmailsOff.module.css";

/** Beside what an email could tell about: one quiet line, only while that kind is off and can be switched on. */
export default function EmailsOff({ kind, className = "" }: { kind: Kind; className?: string }) {
  const { emailsOff } = useAccount();
  if (!emailsOff.includes(kind)) return null;
  return (
    <span className={`${styles.off} ${className}`}>
      Emails are off. <a href="/account#emails">Switch them on</a>
    </span>
  );
}
