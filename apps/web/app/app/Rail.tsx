"use client";

import BalanceScaleIcon from "@hugeicons/core-free-icons/BalanceScaleIcon";
import Database01Icon from "@hugeicons/core-free-icons/Database01Icon";
import MoneyBag02Icon from "@hugeicons/core-free-icons/MoneyBag02Icon";
import News01Icon from "@hugeicons/core-free-icons/News01Icon";
import PanelLeftCloseIcon from "@hugeicons/core-free-icons/PanelLeftCloseIcon";
import PanelLeftOpenIcon from "@hugeicons/core-free-icons/PanelLeftOpenIcon";
import WorkflowSquare03Icon from "@hugeicons/core-free-icons/WorkflowSquare03Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useState } from "react";
import FalconMark from "./FalconMark";
import { useGoing } from "./Going";
import { SignOut, useAccount } from "./SignOut";
import styles from "./app.module.css";
import Feedback from "./feedback/Feedback";

/** Addresses as the app host has them (middleware.ts). */
const PAGES = [
  { name: "Portfolio", href: "/", icon: MoneyBag02Icon },
  { name: "Events", href: "/events", icon: News01Icon },
  { name: "Workflows", href: "/workflows", icon: WorkflowSquare03Icon },
  // Only for who may see what is worked out from prices, and where the database has the tables for them.
  { name: "Your decisions", href: "/decisions", icon: BalanceScaleIcon, needs: "decisions" },
  { name: "Data", href: "/data", icon: Database01Icon, needs: "owner" },
] as const;

/** Stays while the pages change. The page that is open is marked, or the one that was just clicked. */
export default function Rail() {
  const [open, setOpen] = useState(false);
  const { at } = useGoing();
  const account = useAccount();
  // On a phone the open rail covers the page (app.module.css).
  const close = () => window.matchMedia("(max-width: 640px)").matches && setOpen(false);
  return (
    <nav className={styles.rail} data-open={open} aria-label="Main">
      <div className={styles.railHead}>
        <button type="button" className={styles.railToggle} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={open ? "Collapse sidebar" : "Expand sidebar"}>
          <span className={styles.mark}>
            <FalconMark />
          </span>
          {/* The arrow shows where the rail will move; Hugeicons names these two the other way round. */}
          <span className={styles.toggleIcon}>
            <HugeiconsIcon icon={open ? PanelLeftOpenIcon : PanelLeftCloseIcon} size={20} strokeWidth={1.5} />
          </span>
        </button>
      </div>
      {PAGES.filter((p) => !("needs" in p) || account[p.needs]).map(({ name, href, icon }) => (
        // Not loaded ahead: the click is answered without it (Going.tsx), and every page would ask the server for all the others.
        <Link key={name} href={href} prefetch={false} onClick={close} className={styles.railItem} style={{ cursor: "var(--cursor-pointing-hand)" }} aria-current={(href === "/" ? at === href : at === href || at.startsWith(`${href}/`)) ? "page" : undefined} aria-label={name} title={open ? undefined : name}>
          <HugeiconsIcon icon={icon} size={20} strokeWidth={1.5} />
          <span className={styles.railLabel}>{name}</span>
        </Link>
      ))}
      <SignOut open={open}>
        <Feedback open={open} />
      </SignOut>
    </nav>
  );
}
