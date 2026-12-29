"use client";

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
import { SignOut, useAccount } from "./SignOut";
import styles from "./app.module.css";
import Feedback from "./feedback/Feedback";

/** Addresses as the app host has them (middleware.ts). */
const PAGES = [
  { name: "Portfolio", href: "/", icon: MoneyBag02Icon },
  { name: "Events", href: "/events", icon: News01Icon },
  { name: "Workflows", href: "/workflows", icon: WorkflowSquare03Icon },
  { name: "Data", href: "/data", icon: Database01Icon, ownerOnly: true },
] as const;

/** `page`: the one that is open, or null when it is none of these. */
export default function Rail({ page = "Portfolio" }: { page?: (typeof PAGES)[number]["name"] | null }) {
  const [open, setOpen] = useState(false);
  const { owner } = useAccount();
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
      {PAGES.filter((p) => owner || !("ownerOnly" in p)).map(({ name, href, icon }) => (
        // Not loaded ahead: a page's code is for that page only.
        <Link key={name} href={href} prefetch={false} className={styles.railItem} style={{ cursor: "var(--cursor-pointing-hand)" }} aria-current={name === page ? "page" : undefined} aria-label={name} title={open ? undefined : name}>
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
