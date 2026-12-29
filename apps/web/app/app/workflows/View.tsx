"use client";

import type { AnchorHTMLAttributes, MouseEvent } from "react";

const hrefOf = (id: string | null) => (id === null ? "?" : `?id=${encodeURIComponent(id)}`);

/** Opens a workflow, or the list. Only the address changes: the page has them all, so it also works without internet. */
export const openView = (id: string | null) => window.history.pushState(null, "", id === null ? window.location.pathname : hrefOf(id));

/** The same as a link, which can still be opened in another tab. */
export function ViewLink({ to, ...props }: { to: string | null } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openView(to);
  };
  return <a {...props} href={hrefOf(to)} onClick={onClick} />;
}
