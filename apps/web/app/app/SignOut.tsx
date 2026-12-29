"use client";

import Logout03Icon from "@hugeicons/core-free-icons/Logout03Icon";
import UserCircleIcon from "@hugeicons/core-free-icons/UserCircleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, useContext, type ReactNode } from "react";
import type { Kind } from "@/lib/emails/kinds";
import { useGoing } from "./Going";
import styles from "./SignOut.module.css";
import app from "./app.module.css";

type Known = { email: string; owner: boolean; prices: boolean; decisions: boolean; emailsOff: Kind[]; isNew: boolean };
const Account = createContext<Known>({ email: "", owner: false, prices: false, decisions: false, emailsOff: [], isNew: false });

/**
 * Who is signed in. `owner` only decides what the rail shows; the owner's pages check for themselves on the server.
 * `prices`: whether pages may ask for what is worked out from prices (lib/auth/price-views.ts); the answers decide it anew.
 * `decisions`: whether this user can decide on trades by hand (decisions/my-decisions.ts).
 * `emailsOff`: the kinds of emails that this user could switch on (EmailsOff.tsx).
 * `isNew`: the first days of an account (Welcome.tsx).
 */
export const useAccount = () => useContext(Account);

export function AccountProvider({ children, ...account }: Known & { children: ReactNode }) {
  return <Account.Provider value={account}>{children}</Account.Provider>;
}

/** The last items of the rail, below `children`. A plain form: signing out loads a new page, so nothing of the user stays in memory. */
export function SignOut({ open, children }: { open: boolean; children?: ReactNode }) {
  const { email } = useAccount();
  const { at } = useGoing();
  return (
    <div className={styles.account}>
      <p className={styles.email} title={email}>
        {email}
      </p>
      {children}
      {/* A page of its own, without the rail. */}
      <a href="/account" className={app.railItem} style={{ cursor: "var(--cursor-pointing-hand)" }} aria-current={at === "/account" ? "page" : undefined} aria-label="Account" title={open ? undefined : "Account"}>
        <HugeiconsIcon icon={UserCircleIcon} size={20} strokeWidth={1.5} />
        <span className={app.railLabel}>Account</span>
      </a>
      <form method="post" action="/auth/sign-out">
        <button type="submit" className={app.railItem} aria-label={`Sign out ${email}`} title={open ? undefined : `Sign out ${email}`}>
          <HugeiconsIcon icon={Logout03Icon} size={20} strokeWidth={1.5} />
          <span className={app.railLabel}>Sign out</span>
        </button>
      </form>
    </div>
  );
}
