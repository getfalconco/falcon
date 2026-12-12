"use client";

import { useState } from "react";
import type { ChartNews } from "@/lib/stock/chart";

/**
 * A news publisher's round badge: a white tile in both themes (icons are
 * drawn for white) with the icon at 70% from GET /api/publisher-icon/[domain],
 * a hairline inside; the source's initials when the publisher is unknown or
 * its icon fails.
 */
export function PublisherBadge({ item, size = 24, className = "" }: { item: Pick<ChartNews, "domain" | "initials">; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      aria-hidden
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white font-semibold tracking-[0.02em] text-[#3d3b3a] ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.37) }}
    >
      {item.domain && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- a same-origin icon proxy; next/image adds nothing here.
        <img
          src={`/api/publisher-icon/${encodeURIComponent(item.domain)}`}
          alt=""
          width={Math.round(size * 0.7)}
          height={Math.round(size * 0.7)}
          decoding="async"
          onError={() => setFailed(true)}
          className="object-contain"
          style={{ width: "70%", height: "70%" }}
        />
      ) : (
        item.initials
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)]" />
    </span>
  );
}
