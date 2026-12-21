"use client";

import type { ReactNode } from "react";

/** A card link whose page does not exist yet: looks and acts clickable, goes nowhere for now. */
export default function PendingLink({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <a href="#" className={className} onClick={(e) => e.preventDefault()}>
      {children}
    </a>
  );
}
