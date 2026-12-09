"use client";

import type { HTMLAttributes } from "react";
import { ChevronsUpDown } from "lucide-react";
import { isOwnAvatarPath } from "@/lib/account/avatar";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser, useAvatarUrl } from "@/lib/account/profile-client";
import { AccountMenu } from "./shell/topbar-parts";
import { ICON_STROKE } from "./Sidebar";

/**
 * The account row at the bottom of the sidebar: the member's photo (or
 * initials) and name; it opens the account menu upward with Settings (⌘, or
 * Ctrl+, from anywhere) and Sign out, or Leave preview without an account.
 * Settings hands focus back here when it closes (`data-settings-trigger`).
 * While the sidebar shows icons, only the circle shows.
 */
export function AccountRow({
  email,
  expanded,
  tip,
  onSettings,
  onSignOut,
}: {
  email: string | null;
  expanded: boolean;
  /** Tooltip handlers for the icons-only sidebar. */
  tip?: Pick<HTMLAttributes<HTMLButtonElement>, "onMouseEnter" | "onMouseLeave" | "onFocus" | "onBlur">;
  onSettings: () => void;
  onSignOut: (() => void) | null;
}) {
  // The member's photo and name from Settings > Account, when set (never in the preview).
  const user = useAuthUser(onSignOut !== null);
  const profile = user ? readProfile(user.user_metadata) : null;
  const avatarPath = profile?.avatarPath ?? null;
  const photo = useAvatarUrl(user && isOwnAvatarPath(user.id, avatarPath) ? avatarPath : null);
  const name = profile?.fullName || profile?.preferredName || null;
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const shown = name ?? email ?? "Preview";
  const fade = `transition-opacity duration-200 ease-out motion-reduce:transition-none ${expanded ? "opacity-100" : "opacity-0"}`;

  return (
    <AccountMenu
      email={email}
      name={name}
      photo={photo}
      onSignOut={onSignOut}
      onSettings={onSettings}
      settingsHint={mac ? "⌘," : "Ctrl+,"}
      side="top"
      align="left"
      button={({ open, props, initial }) => (
        <button
          {...props}
          {...tip}
          aria-label={`Account: ${shown}`}
          className={`flex h-9 w-full items-center gap-2 rounded-lg pl-2.5 pr-2 text-left text-fs-14 font-medium text-fore-3 outline-none transition-colors hover:bg-line/[0.04] focus-visible:ring-2 focus-visible:ring-line/20 ${
            open ? "bg-line/[0.06]" : ""
          }`}
        >
          <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-avatar text-fs-10 font-medium text-fore-3" aria-hidden>
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL; next/image would proxy and cache it.
              <img src={photo} alt="" width={20} height={20} className="size-5 object-cover" />
            ) : (
              initial
            )}
          </span>
          <span className={`min-w-0 flex-1 truncate ${fade}`}>{shown}</span>
          <ChevronsUpDown width={14} height={14} strokeWidth={ICON_STROKE} className={`shrink-0 text-faint ${fade}`} aria-hidden />
        </button>
      )}
    />
  );
}
