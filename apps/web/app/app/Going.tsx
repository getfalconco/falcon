"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode, type UIEvent } from "react";
import Shapes from "./Shapes";
import styles from "./app.module.css";
import { isSaving, isShownAt, onSaved, takeSaved } from "./saved-now";

/** `at`: the address that is open or was clicked last, `going`: it is on its way. `go` opens one: from a part of the page that is no longer shown it does nothing. */
const Context = createContext<{ at: string; going: boolean; go: (href: string, from?: Element | null) => void; arrive: () => void }>({ at: "/", going: false, go: () => {}, arrive: () => {} });
export const useGoing = () => useContext(Context);

/** After so many ms without the next page its shapes are shown. One that the browser still has comes sooner. */
const SOON = 60;

/** The address that the visitor sees: on the server it is the one behind it (middleware.ts). */
const seen = (path: string) => path.replace(/^\/app(?=\/|$)/, "") || "/";

/** What scrolls up and down in a page: the outermost part of it that can. */
const scrollerIn = (page: Element) => [...page.querySelectorAll("div")].find((e) => e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY === "auto");

/**
 * The rail, the top bar and the open page between them (layout.tsx). A click on any link of the app is answered here at
 * once, without the server: the rail shows where it leads, and the page's place its shapes until the page is there.
 */
export default function Going({ rail, topBar, children }: { rail: ReactNode; topBar: ReactNode; children: ReactNode }) {
  const router = useRouter();
  const path = seen(usePathname());
  const address = `${path}?${useSearchParams()}`;
  const [going, start] = useTransition();
  /** `anew`: also when it is the page that is open. */
  const [to, setTo] = useState({ path, anew: false });
  const [late, setLate] = useState(false);
  /** A workflow was still being saved when this page opened: until it is, the page would show what was before. */
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const place = useRef<HTMLDivElement>(null);
  /** The part of the page that a filter or a step changes. */
  const busy = useRef<Element | null>(null);
  /** How far down each address was left, for the way back to it. */
  const tops = useRef(new Map<string, number>());
  const arriving = useRef<{ back: boolean; from: string; focus: Element | null } | null>(null);
  const now = useRef({ path, address });

  const wait = useCallback((path: string, anew: boolean) => {
    clearTimeout(timer.current);
    setLate(false);
    timer.current = setTimeout(() => setLate(true), SOON);
    setTo({ path, anew });
  }, []);

  const go = useCallback(
    (href: string, from?: Element | null) => {
      if (from && from.getClientRects().length === 0) return;
      const url = new URL(href, window.location.href);
      const same = url.pathname === window.location.pathname;
      // The workflows page has all of them: only the address changes (workflows/View.tsx).
      if (same && url.pathname === "/workflows") return window.history.pushState(null, "", href);
      // An open one would keep the rail from being used until the page is there.
      for (const dialog of place.current!.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
      busy.current?.removeAttribute("data-busy");
      busy.current = same ? (from?.closest("section") ?? place.current!.querySelector("main")) : null;
      busy.current?.setAttribute("data-busy", "");
      arriving.current = { back: false, from: window.location.pathname, focus: document.activeElement };
      wait(url.pathname, false);
      start(() => {
        router.push(href, { scroll: false });
        // The browser may still have the page from before something was saved.
        if (takeSaved()) router.refresh();
      });
    },
    [router, wait],
  );

  /** The page is there, not only its shapes: the focus goes to its title, and on the way back it is as far down as it was. */
  const arrive = useCallback(() => {
    const [page, how] = [place.current?.querySelector("main"), arriving.current];
    if (!page || !how || place.current!.dataset.away || place.current!.querySelector("main[data-loading]")) return;
    arriving.current = null;
    const top = how.back ? tops.current.get(now.current.address) : undefined;
    if (top) scrollerIn(page)?.scrollTo({ top });
    else tops.current.delete(now.current.address);
    const focused = document.activeElement;
    const typing = focused instanceof HTMLInputElement && focused.value !== "";
    const title = page.querySelector("h1");
    if (!title || typing || how.from === now.current.path || (focused !== document.body && focused !== how.focus)) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, []);

  // Before the shapes that leave call `arrive`.
  useLayoutEffect(() => {
    now.current = { path, address };
  }, [path, address]);

  useEffect(() => {
    if (going) return;
    busy.current?.removeAttribute("data-busy");
    if (path === "/workflows" || !isSaving()) arrive();
  }, [going, path, address, arrive]);

  useEffect(() => {
    const back = () => {
      arriving.current = { back: true, from: now.current.path, focus: document.activeElement };
      if (!takeSaved()) return;
      wait(window.location.pathname, true);
      start(() => router.refresh());
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [router, wait]);

  // Saved while another page was already opening: that one may not know of it.
  useEffect(() => {
    const look = () => {
      if (isSaving()) return;
      setSaving(false);
      if (window.location.pathname === "/workflows" || isShownAt(window.location.href) || !takeSaved()) return;
      setTo({ path, anew: true });
      setLate(true);
      start(() => router.refresh());
    };
    // Only one that was already on its way: one that fails is tried again and again.
    setSaving(isSaving());
    look();
    return onSaved(look);
  }, [path, router]);

  const onClick = (e: MouseEvent) => {
    const link = (e.target as Element).closest("a");
    const href = link?.getAttribute("href");
    if (!href?.startsWith("/") || link!.target || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(href, link);
  };
  const onScroll = (e: UIEvent) => {
    const page = place.current!.querySelector("main:not([data-loading])");
    if (page && !going && e.target === scrollerIn(page)) tops.current.set(now.current.address, (e.target as Element).scrollTop);
  };
  const waiting = (going && late && (to.anew || to.path !== path)) || (saving && path !== "/workflows");
  return (
    <Context.Provider value={{ at: going ? to.path : path, going, go, arrive }}>
      <div className={styles.app} onClickCapture={onClick}>
        {rail}
        {topBar}
        <div ref={place} className={styles.place} data-away={waiting || undefined} onScrollCapture={onScroll}>
          {children}
        </div>
        {waiting && <Shapes path={going ? to.path : path} />}
      </div>
    </Context.Provider>
  );
}
