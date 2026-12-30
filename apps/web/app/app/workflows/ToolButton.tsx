"use client";

import type PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";

/** A button of the toolbar with only an icon. One that is off keeps the keyboard focus. */
export default function ToolButton({ name, keys, off, icon, onClick }: { name: string; keys?: string; off?: boolean; icon: typeof PlusSignIcon; onClick: () => void }) {
  return (
    <button type="button" aria-label={name} title={keys ? `${name} (${keys})` : name} aria-disabled={off || undefined} onClick={() => !off && onClick()}>
      <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />
    </button>
  );
}
