"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const TABS: { seg: string; label: string }[] = [
  { seg: "", label: "Overview" },
  { seg: "runs", label: "Runs" },
  { seg: "costs", label: "Costs" },
  { seg: "freshness", label: "Data freshness" },
  { seg: "decisions", label: "Decision inspector" },
  { seg: "freeze", label: "Freeze check" },
  { seg: "deviations", label: "Deviation log" },
];

/** The panel's pages; keeps ?preview=1 across them. */
export function KestrelTabs({ base }: { base: string }) {
  const pathname = usePathname();
  const preview = useSearchParams().get("preview") === "1";
  const rest = pathname.startsWith(base) ? pathname.slice(base.length).replace(/^\//, "").split("/")[0] ?? "" : "";
  return (
    <nav aria-label="Kestrel pages" className="flex shrink-0 gap-1 overflow-x-auto border-b border-line/[0.08] px-4">
      {TABS.map((t) => {
        const active = rest === t.seg;
        const href = `${base}${t.seg ? `/${t.seg}` : ""}${preview ? "?preview=1" : ""}`;
        return (
          <Link
            key={t.seg}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-2.5 py-2 text-fs-12.5 ${active ? "border-fore font-medium text-fore" : "border-transparent text-quiet hover:text-fore"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
