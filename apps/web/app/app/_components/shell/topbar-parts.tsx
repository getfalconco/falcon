"use client";

import { Fragment, type ReactNode } from "react";
import { LogOut } from "lucide-react";
import { Dropdown } from "./ui";

/**
 * Pieces of the desktop top bar shared by the Workspace (TopBar.tsx) and the
 * admin (app/admin): the breadcrumb parts after the first one and the account
 * circle with its menu.
 */

/** One page part of the breadcrumb after the workspace; `onClick` makes a parent part go back up to it. */
export type Crumb = { id: string; label: ReactNode; title?: string; onClick?: () => void };

export const CRUMB = "inline-flex h-8 items-center rounded-lg px-1.5 text-fs-14 font-medium outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/** "/ Part / Part": each part after a slash, the last one marked as the current page. */
export function Crumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <>
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        return (
          <Fragment key={c.id}>
            <span className="shrink-0 px-0.5 text-fs-15 text-faint-3" aria-hidden>
              /
            </span>
            {c.onClick && !last ? (
              <button type="button" onClick={c.onClick} title={c.title} className={`${CRUMB} shrink-0 text-quiet-2 transition-colors hover:bg-line/[0.05] hover:text-fore`}>
                {c.label}
              </button>
            ) : (
              <span title={c.title} aria-current={last ? "page" : undefined} className={`${CRUMB} cursor-default ${last ? "min-w-0 text-fore" : "shrink-0 text-quiet-2"}`}>
                <span className="min-w-0 truncate">{c.label}</span>
              </span>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The account circle (photo or initial) and its menu: Sign out, or Leave
 * preview when there is no account (`onSignOut` null).
 */
export function AccountMenu({ email, photo = null, onSignOut }: { email: string | null; photo?: string | null; onSignOut: (() => void) | null }) {
  const initial = (email?.trim()[0] ?? "P").toUpperCase();
  return (
    <Dropdown
      label="Account"
      kind="menu"
      align="right"
      width={232}
      groups={[
        {
          label: "Account",
          items: onSignOut
            ? [{ id: "out", label: "Sign out", icon: LogOut, description: email ?? undefined }]
            : [{ id: "leave", label: "Leave preview", icon: LogOut, description: "Preview, no account" }],
        },
      ]}
      onSelect={(id) => (id === "out" && onSignOut ? onSignOut() : window.location.assign("/"))}
      button={({ open, props }) => (
        <button
          {...props}
          title={email ?? "Preview"}
          className={`ml-1 flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-avatar text-fs-13 font-medium text-fore-3 outline-none transition-colors hover:bg-avatar-hover focus-visible:ring-2 focus-visible:ring-line/25 ${
            open ? "bg-avatar-hover" : ""
          }`}
        >
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; next/image would proxy and cache it.
            <img src={photo} alt="" width={32} height={32} className="h-8 w-8 object-cover" />
          ) : (
            initial
          )}
        </button>
      )}
    />
  );
}
