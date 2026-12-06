"use client";

import { Fragment, type ReactNode } from "react";
import { LogOut, Settings } from "lucide-react";
import { isOwnAvatarPath } from "@/lib/account/avatar";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser, useAvatarUrl } from "@/lib/account/profile-client";
import BrandMark from "../../components/BrandMark";
import { Dropdown, ICON_BUTTON } from "./shell/ui";
import type { NavId } from "./Sidebar";
import { TopSearch } from "./TopSearch";
import { WorkspaceSwitcher, type WorkspaceSwitcherApi } from "./WorkspaceSwitcher";

export type TopLink = "workspace" | "dashboard" | "docs";

const LINKS: { id: TopLink; label: string }[] = [
  { id: "workspace", label: "Workspace" },
  { id: "dashboard", label: "Dashboard" },
  { id: "docs", label: "Docs" },
];

/** One page part of the breadcrumb after the workspace; `onClick` makes a parent part go back up to it. */
export type Crumb = { id: string; label: ReactNode; title?: string; onClick?: () => void };

const CRUMB = "inline-flex h-8 items-center rounded-lg px-1.5 text-fs-14 font-medium outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/**
 * Desktop top bar on the gray page: the Falcon mark and the breadcrumb (the
 * workspace switcher, then the open page, e.g. "Main / Falcon AI / <chat>")
 * on the left, the stock search in the middle, text links, settings and the
 * account circle on the right.
 */
export function TopBar({
  email,
  workspaces,
  crumbs,
  activeLink,
  onNav,
  onLink,
  onSettings,
  onSignOut,
}: {
  email: string | null;
  workspaces: WorkspaceSwitcherApi;
  /** The focused pane's page after the workspace, from the rail's labels; empty with nothing open. */
  crumbs: Crumb[];
  activeLink: TopLink;
  onNav: (id: NavId) => void;
  onLink: (id: TopLink) => void;
  onGuide: () => void;
  onSettings: () => void;
  onSignOut: (() => void) | null;
}) {
  const initial = (email?.trim()[0] ?? "P").toUpperCase();
  // The member's photo from Settings > Account, when they set one (never in the preview).
  const user = useAuthUser(onSignOut !== null);
  const avatarPath = user ? readProfile(user.user_metadata).avatarPath : null;
  const photo = useAvatarUrl(user && isOwnAvatarPath(user.id, avatarPath) ? avatarPath : null);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  return (
    // The search narrows before the right side (links, gear, avatar: about 325px) would push it off center.
    <header className="grid h-14 shrink-0 grid-cols-[1fr_minmax(180px,min(380px,calc(100%_-_700px)))_1fr] items-center gap-4 px-4">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
        <BrandMark size={24} className="mr-1.5" />
        {/* The workspace keeps its full name up to a point; the page after it truncates first. */}
        <div className="flex min-w-0 max-w-[11rem] shrink-0">
          <WorkspaceSwitcher api={workspaces} />
        </div>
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
      </nav>

      <TopSearch workspaces={workspaces} onNav={onNav} />

      <div className="flex shrink-0 items-center justify-self-end gap-1">
        <nav aria-label="Main" className="mr-2 flex items-center gap-0.5">
          {LINKS.map((l) => {
            const on = l.id === activeLink;
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => onLink(l.id)}
                aria-current={on ? "page" : undefined}
                className={`inline-flex h-8 items-center rounded-lg px-2.5 text-fs-14 outline-none transition-colors hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20 ${
                  on ? "font-medium text-fore" : "text-quiet-2"
                }`}
              >
                {l.label}
              </button>
            );
          })}
        </nav>
        <button
          type="button"
          onClick={onSettings}
          title={`Settings (${mac ? "⌘," : "Ctrl+,"})`}
          aria-label="Settings"
          data-settings-trigger
          className={ICON_BUTTON}
        >
          <Settings width={17} height={17} strokeWidth={1.75} aria-hidden />
        </button>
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
      </div>
    </header>
  );
}
