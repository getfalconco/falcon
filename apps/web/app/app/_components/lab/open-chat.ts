"use client";

import { useSyncExternalStore } from "react";

/**
 * The Falcon AI chat open in each Desk tab (by tab id), so the top bar's
 * breadcrumb can show "Falcon AI / <chat name>" and take the member back to
 * the chat list. StrategyTab publishes; the Workspace reads.
 */
export type OpenChat = { title: string; back: () => void };

const chats = new Map<string, OpenChat>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  listeners.forEach((l) => l());
}

export function publishOpenChat(tabId: string, chat: OpenChat | null): void {
  if (chat) chats.set(tabId, chat);
  else if (!chats.delete(tabId)) return;
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The chat open in the Desk tab `tabId`, or null on the chat list (or when `tabId` is not a Desk tab). */
export function useOpenChat(tabId: string | null): OpenChat | null {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  return tabId ? chats.get(tabId) ?? null : null;
}
