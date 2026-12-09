"use client";

import { Bell, CircleHelp, MessageSquareText } from "lucide-react";
import { isOwnAvatarPath } from "@/lib/account/avatar";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser, useAvatarUrl } from "@/lib/account/profile-client";
import BrandMark from "../../components/BrandMark";
import { ICON_BUTTON, usePopover, type Icon } from "./shell/ui";
import { AccountMenu, Crumbs, type Crumb } from "./shell/topbar-parts";
import { ICON_STROKE, type NavId } from "./Sidebar";
import { TopSearch } from "./TopSearch";
import { WorkspaceSwitcher, type WorkspaceSwitcherApi } from "./WorkspaceSwitcher";

export type { Crumb };

/**
 * Desktop top bar on the gray page: the Falcon mark and the breadcrumb (the
 * workspace switcher, then the open page, e.g. "Main / Falcon AI / <chat>")
 * on the left; Help, Assistant, notifications and the account circle (with
 * Settings and Sign out) on the right. The stock search has no field here:
 * Cmd/Ctrl+K opens it (TopSearch.tsx).
 */
export function TopBar({
  email,
  workspaces,
  crumbs,
  onNav,
  onHelp,
  onAssistant,
  onSettings,
  onNotificationSettings,
  onSignOut,
}: {
  email: string | null;
  workspaces: WorkspaceSwitcherApi;
  /** The focused pane's page after the workspace, from the rail's labels; empty with nothing open. */
  crumbs: Crumb[];
  onNav: (id: NavId) => void;
  onHelp: () => void;
  onAssistant: () => void;
  onSettings: () => void;
  onNotificationSettings: () => void;
  onSignOut: (() => void) | null;
}) {
  // The member's photo and name from Settings > Account, when set (never in the preview).
  const user = useAuthUser(onSignOut !== null);
  const profile = user ? readProfile(user.user_metadata) : null;
  const avatarPath = profile?.avatarPath ?? null;
  const photo = useAvatarUrl(user && isOwnAvatarPath(user.id, avatarPath) ? avatarPath : null);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 px-4">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1">
        <BrandMark size={24} className="mr-1.5" />
        {/* The workspace keeps its full name up to a point; the page after it truncates first. */}
        <div className="flex min-w-0 max-w-[11rem] shrink-0">
          <WorkspaceSwitcher api={workspaces} />
        </div>
        <Crumbs crumbs={crumbs} />
      </nav>

      <TopSearch onNav={onNav} />

      <div className="flex shrink-0 items-center gap-1">
        <BarTextButton icon={CircleHelp} onClick={onHelp}>
          Help
        </BarTextButton>
        <BarTextButton icon={MessageSquareText} onClick={onAssistant} label="Assistant, open Falcon AI">
          Assistant
        </BarTextButton>
        <span className="mx-2.5 h-4 w-px bg-line/[0.12]" aria-hidden />
        <Notifications onSettings={onNotificationSettings} />
        <AccountMenu
          email={email}
          name={profile?.fullName || profile?.preferredName || null}
          photo={photo}
          onSignOut={onSignOut}
          onSettings={onSettings}
          settingsHint={mac ? "⌘," : "Ctrl+,"}
        />
      </div>
    </header>
  );
}

/** A quiet icon-and-text button: muted at rest, no fill or border until hovered. */
function BarTextButton({ icon: I, onClick, label, children }: { icon: Icon; onClick: () => void; label?: string; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-fs-14 text-quiet-2 outline-none transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
    >
      <I width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
      {children}
    </button>
  );
}

/**
 * The bell and its popover. There is no notification feed yet, so it shows
 * the empty state and never a dot; `unread` is where a feed would plug in.
 */
function Notifications({ unread = 0, onSettings }: { unread?: number; onSettings: () => void }) {
  const pop = usePopover();
  const label = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <div ref={pop.wrapRef} className="relative">
      <button
        ref={pop.triggerRef}
        type="button"
        onClick={() => pop.setOpen((o) => !o)}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        className={`${ICON_BUTTON} relative text-quiet-2 ${pop.open ? "bg-line/[0.05] text-fore" : ""}`}
      >
        <Bell width={17} height={17} strokeWidth={ICON_STROKE} aria-hidden />
        {unread > 0 ? <span className="absolute right-[7px] top-[6px] size-[7px] rounded-full bg-down ring-2 ring-page" aria-hidden /> : null}
      </button>
      {pop.open ? (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-full z-50 mt-1.5 w-[300px] overflow-hidden rounded-xl border border-line/10 bg-raised text-fore shadow-[0_12px_32px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
        >
          <div className="flex h-10 items-center border-b border-line/[0.08] px-3 text-fs-13.5 font-medium">Notifications</div>
          <div className="flex flex-col items-center px-4 py-8 text-center">
            <Bell width={20} height={20} strokeWidth={1.5} className="text-faint" aria-hidden />
            <p className="mt-2.5 text-fs-13.5 text-fore">No notifications</p>
            <p className="mt-0.5 text-fs-12.5 text-quiet-2">Updates about your stocks will show up here.</p>
          </div>
          <div className="border-t border-line/[0.08] p-1.5">
            <button
              type="button"
              onClick={() => {
                pop.close(false);
                onSettings();
              }}
              className="flex h-8 w-full items-center rounded-lg px-2 text-left text-fs-13 text-quiet-2 outline-none transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:bg-line/[0.05] focus-visible:text-fore"
            >
              Notification settings
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
