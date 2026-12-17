"use client";

import { Fragment, type ReactNode } from "react";
import { LogOut, MessageSquareText, Settings } from "lucide-react";
import { Dropdown, type TriggerProps } from "./ui";

/**
 * Pieces of the admin's top bar (app/admin), the account menu shared with the
 * Workspace's sidebar: the breadcrumb parts after the first one and the
 * account circle with its menu.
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
 * The account circle (photo or initial) and its menu: Settings when
 * `onSettings` is given, Send feedback when `onFeedback` is, then Sign out, or Leave preview when there is no
 * account (`onSignOut` null). With Settings, the circle is also where focus
 * returns when Settings closes (`data-settings-trigger`). `button` swaps the
 * circle for another trigger (the sidebar's account row), which spreads the
 * props it is given; `side` and `align` place the menu.
 */
export function AccountMenu({
  email,
  name = null,
  photo = null,
  onSignOut,
  onSettings,
  settingsHint,
  onFeedback,
  button,
  side = "bottom",
  align = "right",
}: {
  email: string | null;
  /** The member's full name, for initials ("Ada Lovelace" reads "AL"); the email's first letter otherwise. */
  name?: string | null;
  photo?: string | null;
  onSignOut: (() => void) | null;
  onSettings?: () => void;
  /** Keyboard shortcut shown beside Settings, e.g. "Ctrl+,". */
  settingsHint?: string;
  onFeedback?: () => void;
  button?: (state: { open: boolean; props: TriggerProps & { "data-settings-trigger"?: string }; initial: string }) => ReactNode;
  side?: "bottom" | "top";
  align?: "left" | "right";
}) {
  const initial = initialsOf(name, email);
  return (
    <Dropdown
      label="Account"
      kind="menu"
      align={align}
      side={side}
      width={232}
      groups={[
        {
          label: "Account",
          items: [
            ...(onSettings ? [{ id: "settings", label: "Settings", icon: Settings, hint: settingsHint }] : []),
            ...(onFeedback ? [{ id: "feedback", label: "Send feedback", icon: MessageSquareText }] : []),
            onSignOut
              ? { id: "out", label: "Sign out", icon: LogOut, description: email ?? undefined }
              : { id: "leave", label: "Leave preview", icon: LogOut, description: "Preview, no account" },
          ],
        },
      ]}
      onSelect={(id) => {
        // After the menu hands focus back to the circle, so Settings (or the feedback form) keeps it.
        if (id === "settings") setTimeout(() => onSettings?.(), 0);
        else if (id === "feedback") setTimeout(() => onFeedback?.(), 0);
        else if (id === "out" && onSignOut) onSignOut();
        else window.location.assign("/");
      }}
      button={({ open, props }) =>
        button ? (
          button({ open, props: { ...props, "data-settings-trigger": onSettings ? "" : undefined }, initial })
        ) : (
        <button
          {...props}
          title={email ?? "Preview"}
          data-settings-trigger={onSettings ? "" : undefined}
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
        )
      }
    />
  );
}

/** Up to two initials from a name, else the email's first letter, else "P" (preview). */
export function initialsOf(name: string | null | undefined, email: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length) return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0][0]).toUpperCase();
  return (email?.trim()[0] ?? "P").toUpperCase();
}
