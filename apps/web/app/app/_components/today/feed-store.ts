"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requireSupabase } from "@/lib/supabase";
import { notificationTitle, type FeedItemView, type FeedPayload } from "@/lib/today/feed-items";
import { authHeaders } from "@/lib/workspace/api-auth";
import { fixtureTwinPayload } from "./TwinTradePost";

/**
 * The Today feed's stored posts (GET /api/today/feed): fetched once, again
 * when Supabase Realtime says one of the member's feed_items rows changed
 * (migration 20261227_feed_items_realtime.sql; RLS sends a member only their
 * own rows), when the page comes back into view, and when a held item (the
 * morning note at the member's time) is due. No polling.
 *
 * The preview (no account) has no stored posts, unless its address has
 * feedUser=<member id> (`next dev` only: that member's feed, read-only), or
 * twin=1 (a fixture Falcon Duo trade post, TwinTradePost.tsx).
 *
 * A post the server flags `notify` (the member's push channel) shows one
 * browser notification with a generic title, only when the member already
 * granted the permission; nothing of the post's text goes into it.
 */

const EMPTY: FeedPayload = { items: [], meet: null, unread: 0, nextShowAt: null };

export type FeedStore = {
  payload: FeedPayload;
  loaded: boolean;
  /** Replaces Meet Falcon's thread (after the thesis route answered). */
  setMeet: (thread: FeedItemView | null) => void;
  markRead: (ids: string[]) => void;
  /** One post was on screen: marked read with the others seen in the same moment (one request). */
  markSeen: (id: string) => void;
  dismiss: (id: string) => void;
  refresh: () => void;
};

async function post(body: Record<string, unknown>): Promise<void> {
  await fetch("/api/today/feed", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) }).catch(() => undefined);
}

export function useFeedStore(signedIn: boolean, userId: string | null): FeedStore {
  const [payload, setPayload] = useState<FeedPayload>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const seq = useRef(0);
  const notified = useRef(new Set<string>());

  const devUser = typeof window === "undefined" || signedIn ? null : new URLSearchParams(window.location.search).get("feedUser");
  const enabled = signedIn ? Boolean(userId) : Boolean(devUser);

  const refresh = useCallback(() => {
    if (!enabled) return;
    const n = ++seq.current;
    void (async () => {
      const url = devUser ? `/api/today/feed?user=${encodeURIComponent(devUser)}` : "/api/today/feed";
      const res = await fetch(url, { cache: "no-store", headers: devUser ? {} : await authHeaders() }).catch(() => null);
      if (!res?.ok || n !== seq.current) return;
      const next = (await res.json().catch(() => null)) as FeedPayload | null;
      if (!next || n !== seq.current) return;
      setPayload(next);
      setLoaded(true);
    })();
  }, [enabled, devUser]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The preview with twin=1 (`next dev` only): a Falcon Duo trade post.
  useEffect(() => {
    const fixture = fixtureTwinPayload(signedIn);
    if (fixture) setPayload(fixture);
  }, [signedIn]);

  // New or changed rows of this member's: ask again (a burst of changes is one request).
  useEffect(() => {
    if (!signedIn || !userId) return;
    const client = requireSupabase();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 400);
    };
    const channel = client
      .channel(`feed-items-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feed_items", filter: `user_id=eq.${userId}` }, soon)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [signedIn, userId, refresh]);

  // Back into view: ask again (Realtime may have dropped while the tab slept).
  useEffect(() => {
    if (!enabled) return;
    const onShow = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.removeEventListener("focus", onShow);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [enabled, refresh]);

  // A held item (today's morning note at the member's time): ask again when it is due.
  useEffect(() => {
    if (!payload.nextShowAt) return;
    const wait = Date.parse(payload.nextShowAt) - Date.now() + 1_000;
    if (!(wait > 0) || wait > 24 * 3_600_000) return;
    const t = setTimeout(refresh, wait);
    return () => clearTimeout(t);
  }, [payload.nextShowAt, refresh]);

  // One generic browser notification per flagged item, only with the permission already granted.
  useEffect(() => {
    if (!signedIn || typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;
    for (const i of payload.items) {
      if (!i.notify || notified.current.has(i.id)) continue;
      notified.current.add(i.id);
      try {
        new Notification("Falcon", { body: notificationTitle(i.kind), tag: `falcon-feed-${i.id}` });
      } catch {
        // Some browsers allow notifications only from a service worker; the post is in the feed either way.
      }
      void post({ action: "notified", id: i.id });
    }
  }, [payload.items, signedIn]);

  const setMeet = useCallback((thread: FeedItemView | null) => setPayload((p) => ({ ...p, meet: thread })), []);
  const markRead = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      setPayload((p) => ({ ...p, items: p.items.map((i) => (ids.includes(i.id) ? { ...i, read: true } : i)), unread: Math.max(0, p.unread - ids.length) }));
      if (signedIn) void post({ action: "read", ids });
    },
    [signedIn],
  );
  const seen = useRef<{ ids: string[]; timer: ReturnType<typeof setTimeout> | null }>({ ids: [], timer: null });
  const markSeen = useCallback(
    (id: string) => {
      const q = seen.current;
      if (!q.ids.includes(id)) q.ids.push(id);
      if (q.timer) return;
      q.timer = setTimeout(() => {
        const ids = q.ids.splice(0);
        q.timer = null;
        markRead(ids);
      }, 800);
    },
    [markRead],
  );
  const dismiss = useCallback(
    (id: string) => {
      setPayload((p) => ({ ...p, items: p.items.filter((i) => i.id !== id) }));
      if (signedIn) void post({ action: "dismiss", id });
    },
    [signedIn],
  );
  return { payload, loaded, setMeet, markRead, markSeen, dismiss, refresh };
}
