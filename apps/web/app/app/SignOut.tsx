"use client";

import Logout03Icon from "@hugeicons/core-free-icons/Logout03Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, useContext, type ReactNode } from "react";
import styles from "./SignOut.module.css";
import app from "./app.module.css";

const Account = createContext({ email: "", owner: false });

/** Who is signed in. `owner` only decides what the rail shows; the owner's pages check for themselves on the server. */
export const useAccount = () => useContext(Account);

export function AccountProvider({ email, owner, children }: { email: string; owner: boolean; children: ReactNode }) {
  return <Account.Provider value={{ email, owner }}>{children}</Account.Provider>;
}

/** The bottom of the rail, with signing out as its last item. A plain form: signing out loads a new page, so nothing of the user stays in memory. */
export function SignOut({ open, children }: { open: boolean; children?: ReactNode }) {
  const { email } = useAccount();
  return (
    <div className={styles.account}>
      <p className={styles.email} title={email}>
        {email}
      </p>
      {children}
      <form method="post" action="/auth/sign-out">
        <button type="submit" className={app.railItem} aria-label={`Sign out ${email}`} title={open ? undefined : `Sign out ${email}`}>
          <HugeiconsIcon icon={Logout03Icon} size={20} strokeWidth={1.5} />
          <span className={app.railLabel}>Sign out</span>
        </button>
      </form>
    </div>
  );
}
