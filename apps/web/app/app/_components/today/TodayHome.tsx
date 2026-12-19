"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { ArrowRight, ArrowUp, Bell, Briefcase, CalendarClock, CalendarDays, ChartLine, Check, Ellipsis, FlaskConical, History, Landmark, MoonStar, Newspaper, Paperclip, X } from "lucide-react";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser } from "@/lib/account/profile-client";
import { calendarUrl, type CalendarResponse } from "@/lib/calendar/client";
import { dayPart, greetingName } from "@/lib/workspace/greeting";
import type { PortfolioSummary, SummaryPart } from "@/lib/today/portfolio-summary";
import { authHeaders } from "@/lib/workspace/api-auth";
import { addDays, buildSuggestions, nyDate, type CalendarItem, type NewsStory, type SuggestionIcon } from "@/lib/workspace/today-suggestions";
import { storyHref, storyTarget, takeStoryParam } from "@/lib/workspace/ticker-link";
import { NewsProcessCard, type ProcessTarget } from "../database/NewsProcessCard";
import { useWorkspace } from "../context";
import { ASSISTANT_NAME } from "../lab/FalconMark";
import { askFalconAI, showFalconChats } from "../lab/app-bridge";
import { IMAGE_TYPES, MAX_IMAGES } from "../lab/images";
import { useCalmMotion } from "../lab/motion";
import { ICON_STROKE } from "../Sidebar";
import HedgeFundBanner, { useHedgeFundCard } from "../HedgeFundBanner";
import { requireSupabase } from "@/lib/supabase";
import { savedSetup, setupDue } from "@/lib/today/setup-due";
import { AnalystSetup, usePreviewSetup } from "./AnalystSetup";
import { ProcessingCard } from "./ProcessingCard";
import { TodayPositions, useTodayPositions } from "./TodayPositions";
import { TiltedTiles, type TiltedTile } from "./TiltedTiles";
import { useOfficeRun, type OfficeRun } from "./office-run";

/**
 * The top of the Today page: a greeting by the member's local time, a
 * composer that opens a new Falcon AI chat and sends what was typed (with any
 * images), suggestion chips built from the member's portfolio (the Daily
 * summary's own chips), the market calendar and high impact news
 * (lib/workspace/today-suggestions.ts), and the Daily
 * summary: the reader's own portfolio (/api/today/summary,
 * lib/today/portfolio-summary.ts).
 * Above them all, the card stack: "Your portfolio is being processed" while
 * the member's office runs (office-run.tsx), the connect card for a member
 * with no portfolio, then Make Falcon yours. With a portfolio, the
 * positions card (TodayPositions.tsx) beside the column on wide panes, under
 * it on narrow ones.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
/** The Today page's background: a warm off-white (a lifted dark surface in dark); its header strip (Workspace.tsx) uses it too. */
export const TODAY_BG = "bg-[#FAFAF9] dark:bg-surface-3";
const ICON_BTN = `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fore-4 transition-colors hover:bg-line/[0.06] hover:text-fore disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
const CHIP = `inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-line/[0.05] px-3 text-fs-13 font-medium text-fore-3 transition-colors hover:bg-line/[0.09] hover:text-fore ${FOCUS}`;
const MAX_INPUT = 200;
/** The composer: pure white (the elevated surface in dark) with a hairline border and a soft neutral shadow, so it
 * lifts off the off-white Today page. */
const COMPOSER_SURFACE =
  "border border-line/[0.08] bg-surface shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.03)] dark:bg-raised dark:shadow-[0_2px_8px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.3)]";
/** Chips shown before "More". */
const VISIBLE = 2;
/**
 * The greeting's waving hand: Apple's emoji artwork on every system (the
 * member's choice), public/emoji/1f44b.png = img/apple/64/1f44b.png from
 * emoji-datasource-apple@16.0.0
 * (https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/1f44b.png),
 * the 64px source drawn at the heading's size.
 */
const WAVE_SRC = "/emoji/1f44b.png";

const CHIP_ICON: Record<SuggestionIcon, typeof History> = {
  earnings: CalendarDays,
  portfolio: Briefcase,
  reporting: CalendarClock,
  news: Newspaper,
  macro: Landmark,
  market: ChartLine,
  strategy: FlaskConical,
};

/** The card row under the summary (TodayCards), off for now; set to true to bring it back with its entrance step. */
const SHOW_TODAY_CARDS = false;

/** Time between one entrance step and the next. */
const ENTRANCE_STEP_MS = 70;
const entranceDelay = (step: number) => ({ "--today-delay": `${step * ENTRANCE_STEP_MS}ms` }) as CSSProperties;

/** The analyst setup (AnalystSetup.tsx), which takes the page's place while open; the Workspace keeps the flag for the pane's header. */
export type TodaySetup = { open: boolean; onOpen: () => void; onClose: () => void };

export function TodayHome({ signedIn, setup }: { signedIn: boolean; setup: TodaySetup }) {
  const data = useTodayData();
  // Read once here: the chips are built from the summary's portfolio (its own chips), the summary shows it.
  const summary = useSummary(signedIn);
  const showConnect = useConnectCard();
  const showHoldings = useHoldingsCard();
  const office = useOfficeRun();
  const analyst = useSetupDue(signedIn);
  const top = useTopCards(showConnect, showHoldings, office, analyst.key);
  // The card stack, when shown on arrival, is the first step and the rest
  // come one step later. Fixed at mount: a delay changed under a running entrance would restart it.
  const [first] = useState(() => (showConnect || showHoldings ? 1 : 0));
  const pageRef = useRef<HTMLDivElement>(null);
  const card = useHedgeFundCard();
  const corner = useCornerCard(pageRef);
  const { model: positions, pending: positionsPending } = useTodayPositions();
  // The two columns are laid out while the holdings load too, so the main column does not move when the card comes.
  // Off while the setup has the page's place, so the page is measured again when it comes back.
  const side = useSideColumn(pageRef, (!!positions || positionsPending) && !setup.open, card.show ? corner : null);
  // While the setup is open it is the Dashboard's page: the rail keeps Dashboard selected, and going elsewhere and
  // back finds it still open. It is left by the header's back arrow (Today) or by Start Falcon.
  if (setup.open) {
    return (
      <AnalystSetup
        signedIn={signedIn}
        saved={analyst.saved}
        onClose={setup.onClose}
        onDone={() => {
          // Back to Today with the analyst card closed (as its X does); the office's card now leads the stack.
          top.dismiss("analyst");
          setup.onClose();
        }}
      />
    );
  }
  // Proportions of the Today reference: the block 11.5% of the page's width in from the left, 3.5% of the window
  // down (24 to 48px), text up to 760px with a narrower composer; above any decoration on the page. The page is a
  // warm off-white (a lifted dark surface in dark) so the white composer stands out. On each mount the blocks come in
  // one after another (.today-in in globals.css).
  return (
    <>
    <div
      ref={pageRef}
      className={`min-h-0 flex-1 overflow-y-auto ${TODAY_BG} pb-10 pr-8 pt-[clamp(24px,3.5vh,48px)]`}
      // Room under the last line for the hedge fund card, so the page always scrolls clear of it.
      style={card.show && corner ? { paddingBottom: corner.height + CORNER_EDGE * 2 } : undefined}
    >
      <div className={side ? "relative z-10 flex items-start" : "relative z-10 ml-[11.5%] max-w-[760px]"} style={side ? { paddingLeft: side.left, columnGap: side.gap } : undefined}>
        <div className={side ? "min-w-0 max-w-[760px] flex-1" : undefined}>
          <TopSlot cards={top.cards} onDismiss={top.dismiss} onAnalystStart={setup.onOpen} />
          <div className="today-in" style={entranceDelay(first)}>
            <Greeting signedIn={signedIn} />
            <p className="mt-1.5 text-fs-15 leading-fs-22 text-quiet">Your markets, summarized and ready to explore.</p>
          </div>
          <div className="today-in" style={entranceDelay(first + 1)}>
            <Composer />
          </div>
          <div className="today-in" style={entranceDelay(first + 2)}>
            <Suggestions data={data} chips={summary.summary?.state === "ok" ? (summary.summary.chips ?? null) : null} />
          </div>
          <div className="today-in" style={entranceDelay(first + 3)}>
            <Summary state={summary} slotDelay={(first + 3) * ENTRANCE_STEP_MS} />
          </div>
          {positions && !side ? (
            <div className={`today-in ${SECTION_GAP}`} style={entranceDelay(first + 4)}>
              <TodayPositions model={positions} surface={CONNECT_SURFACE} column={false} />
            </div>
          ) : null}
          {SHOW_TODAY_CARDS ? (
            <div className="today-in" style={entranceDelay(first + 4)}>
              <TodayCards />
            </div>
          ) : null}
        </div>
        {positions && side ? (
          // Next to the main column, top-aligned with the first card and held in view while the page scrolls, clear of the
          // hedge fund card when that card is below it.
          <div className="today-in sticky top-0 flex shrink-0 flex-col" style={{ ...entranceDelay(first), width: side.width, maxHeight: side.maxHeight }}>
            <TodayPositions model={positions} surface={CONNECT_SURFACE} column />
          </div>
        ) : null}
      </div>
    </div>
    {card.show && corner ? (
      // Fixed in the pane's bottom right corner, outside the scrolling page, so it is always in view.
      <HedgeFundBanner
        width={corner.width}
        onDismiss={card.dismiss}
        className="today-in absolute z-20"
        style={{ ...entranceDelay(first + 4), right: corner.right, bottom: CORNER_EDGE }}
      />
    ) : null}
    </>
  );
}

/* --------------------------------------------------- hedge fund card */

/** Margin from the pane's edges (the page's own right padding). */
const CORNER_EDGE = 32;

type CornerPlace = { width: number; height: number; right: number };

/** The card's width by the Today pane's width: smaller where the text column leaves less room (2:1 throughout). */
function cornerWidth(pane: number): number {
  return pane >= 1400 ? 360 : pane >= 1150 ? 330 : 300;
}

/**
 * The hedge fund card's size and place (HedgeFundBanner), fixed in the Today
 * pane's bottom right corner at every width: 300 to 360px wide by the pane's
 * width, `right` clear of the page's scrollbar. Null until measured.
 */
function useCornerCard(pageRef: RefObject<HTMLDivElement>): CornerPlace | null {
  const [place, setPlace] = useState<CornerPlace | null>(null);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const measure = () => {
      const width = cornerWidth(page.offsetWidth);
      const right = CORNER_EDGE + page.offsetWidth - page.clientWidth;
      setPlace((p) => (p && p.width === width && p.right === right ? p : { width, height: width / 2, right }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(page);
    return () => ro.disconnect();
  }, [pageRef]);
  return place;
}

/* --------------------------------------------------- positions column */

/** The main column's width, the gap to the positions card (32px, up to 48px when there is room) and the card's width range. */
const MAIN_W = 760;
const SIDE_GAP = 32;
const SIDE_GAP_MAX = 48;
const SIDE_MIN = 300;
const SIDE_MAX = 360;
/** The page's right padding (pr-8). */
const PAGE_PAD_R = 32;
/** The least room left of the main column when it moves left to make room for the card. */
const MIN_LEFT = 32;
/** Room kept for the page's scrollbar, so the choice does not flip as the scrollbar comes and goes. */
const SCROLLBAR_ROOM = 8;

type SidePlace = { left: number; width: number; gap: number; maxHeight: number };

/**
 * Where the positions card goes on a page `w` wide: right beside the main
 * column, the two centered on the page as one block (the same room left and
 * right, at least 32px); the gap between them 48px, down to 32px when the
 * page is tight; the card as wide as the hedge fund card (300 to 360px),
 * down to 300px when the page is tight. Null when even that does not fit:
 * the card goes under the main column.
 */
function sidePlace(w: number): { left: number; width: number; gap: number } | null {
  const free = w - PAGE_PAD_R - MAIN_W - SIDE_GAP - MIN_LEFT;
  const width = Math.max(SIDE_MIN, Math.min(SIDE_MAX, cornerWidth(w), free));
  if (free < width) return null;
  const gap = Math.min(SIDE_GAP_MAX, SIDE_GAP + free - width);
  return { left: Math.round((w - MAIN_W - gap - width) / 2), width, gap };
}

/**
 * The positions card's place beside the main column (sidePlace), measured
 * from the Today page; its height stops above the hedge fund card when that
 * card shows below it (`corner`), else 40px above the page's bottom. Null
 * while there is no card, before the first measure, or on a page too narrow
 * for two columns.
 */
function useSideColumn(pageRef: RefObject<HTMLDivElement>, enabled: boolean, corner: CornerPlace | null): SidePlace | null {
  const [place, setPlace] = useState<SidePlace | null>(null);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page || !enabled) {
      setPlace(null);
      return;
    }
    const measure = () => {
      const at = sidePlace(page.offsetWidth - SCROLLBAR_ROOM);
      const top = Number.parseFloat(getComputedStyle(page).paddingTop) || 0;
      // The hedge fund card sits in the pane's bottom right corner: the column stops above it only where the two overlap.
      const below = !!at && !!corner && at.left + MAIN_W + at.gap + at.width + 16 > page.offsetWidth - corner.right - corner.width;
      const bottom = below && corner ? corner.height + CORNER_EDGE + 16 : 40;
      const next = at ? { ...at, maxHeight: Math.max(240, page.clientHeight - top - bottom) } : null;
      setPlace((p) => (p && next && p.left === next.left && p.width === next.width && p.gap === next.gap && p.maxHeight === next.maxHeight ? p : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(page);
    return () => ro.disconnect();
  }, [pageRef, enabled, corner]);
  return place;
}

/* ------------------------------------------------------- connect card */

/**
 * Whether the connect card may show: the member's portfolio (the list the
 * summary's portfolio line is built from) has loaded and is empty. It goes
 * once a portfolio is connected, or when the member closes it (useTopCards).
 * The preview starts with no portfolio, so it shows there. (An earlier
 * version kept falcon.today.connect-dismissed.v1:<userId>; that key is not
 * read, so an old close does not hide the card now.)
 */
function useConnectCard(): boolean {
  const { portfolio, portfolioLoaded } = useWorkspace();
  return portfolioLoaded && portfolio.length === 0;
}

/* ------------------------------------------------- Make Falcon yours */

/**
 * Whether Make Falcon yours is due (lib/today/setup-due.ts): until the member
 * finishes it (user_metadata.analyst_setup_v1; the preview's in this page's
 * memory), then again only when a portfolio account appears that the saved
 * setup does not cover. `key` (the current account ids) while due, else null;
 * nothing while the account is still loading. `saved` is the finished setup,
 * which fills the wizard in when it comes back.
 *
 * A setup saved before knownAccountIds counts every account there now as
 * covered: once the stored accounts have loaded, they are written into it, so
 * an account added later brings the setup back.
 */
function useSetupDue(signedIn: boolean): { key: string | null; saved: unknown } {
  const { holdings } = useWorkspace();
  const user = useAuthUser(signedIn);
  const preview = usePreviewSetup();
  const saved: unknown = signedIn ? user?.user_metadata?.analyst_setup_v1 : preview;
  const covered = savedSetup(saved);
  const ids = holdings.data ? holdings.data.accounts.map((a) => a.id).sort() : holdings.status === "error" ? [] : null;
  const idsKey = ids ? ids.join(",") : null;
  const backfill = signedIn && covered !== null && covered.known === null && holdings.mode === "sizes" && holdings.status === "ready" && !holdings.test && idsKey !== null;
  const backfilled = useRef(false);
  useEffect(() => {
    if (!backfill || backfilled.current || idsKey === null) return;
    backfilled.current = true;
    const known = idsKey ? idsKey.split(",") : [];
    void (async () => {
      const client = requireSupabase();
      const { data } = await client.auth.getUser();
      const fresh: unknown = data.user?.user_metadata?.analyst_setup_v1;
      if (!fresh || typeof fresh !== "object" || savedSetup(fresh)?.known) return;
      const portfolio = (fresh as { portfolio?: unknown }).portfolio;
      await client.auth.updateUser({ data: { analyst_setup_v1: { ...fresh, portfolio: { ...(portfolio && typeof portfolio === "object" ? portfolio : {}), knownAccountIds: known } } } });
    })().catch(() => undefined);
  }, [backfill, idsKey]);
  if (signedIn && user === undefined) return { key: null, saved: null };
  return { key: setupDue(covered, ids) ? (idsKey ?? "") : null, saved };
}

/* ------------------------------------------------------ top card stack */

type TopCard = "processing" | "connect" | "analyst";

/**
 * The cards stacked at the top of the page, top card first: the connect card
 * (while there is no portfolio) and then Make Falcon yours, less the ones the
 * member closed. With a portfolio only Make Falcon yours can show (above the
 * holdings section). Closes are kept in memory only, on purpose for now: a
 * reload brings the cards back. Make Falcon yours shows only while it is due
 * (useSetupDue): a finished setup keeps it away until a new account appears.
 *
 * The office's card leads while its run goes (it has no X). When the run
 * ends with Falcon's first look the card expands into it (ProcessingCard);
 * without one it leaves the way a closed card does (ProcessingCard calls
 * dismiss), and a run that ended while Today was not shown leaves no card
 * behind unless it has a first look.
 */
function useTopCards(showConnect: boolean, showHoldings: boolean, office: OfficeRun, analystKey: string | null): { cards: TopCard[]; dismiss: (card: TopCard) => void } {
  const [closed, setClosed] = useState<ReadonlySet<TopCard>>(() => new Set());
  // Make Falcon yours shows while useSetupDue gives a key; a close holds for that key only, so a new account brings it back.
  const [closedAnalyst, setClosedAnalyst] = useState<string | null>(null);
  // The run whose card was seen running on this page, and the run whose card has left.
  const [seenRun, setSeenRun] = useState<number | null>(null);
  const [closedRun, setClosedRun] = useState<number | null>(null);
  if (office.status === "running" && seenRun !== office.runId) setSeenRun(office.runId);
  const dismiss = (card: TopCard) => {
    if (card === "processing") setClosedRun(office.runId);
    else if (card === "analyst") setClosedAnalyst(analystKey);
    else setClosed((c) => new Set([...c, card]));
  };
  const cards: TopCard[] = [];
  // A run with Falcon's first look keeps its card (now "Here's what I found") even when it ended while Today was not shown.
  const processing = office.status === "running" || (office.status === "done" && (seenRun === office.runId || office.look !== null));
  if (processing && closedRun !== office.runId) cards.push("processing");
  if (showConnect && !closed.has("connect")) cards.push("connect");
  if ((showConnect || showHoldings) && analystKey !== null && closedAnalyst !== analystKey) cards.push("analyst");
  return { cards, dismiss };
}

/** The stack's motion: the closed card leaves, the next comes forward and the page below glides to the new height. */
const STACK_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
const STACK_LEAVE_MS = 220;
const STACK_ENTER_MS = 320;
const STACK_GLIDE_MS = 320;

/**
 * The slot above the greeting: the card stack and, with a portfolio, the
 * holdings section, with the gap to the greeting inside it. When a close
 * changes its height (the next card is shorter, or the last card goes) the
 * slot's height glides there, so the greeting and everything under it rise
 * smoothly while the cards move. Instant under reduced motion. Its height is
 * free (auto) the rest of the time, so the cards' own loading never animates.
 */
function TopSlot({ cards, onDismiss, onAnalystStart }: { cards: TopCard[]; onDismiss: (card: TopCard) => void; onAnalystStart: () => void }) {
  const calm = useCalmMotion();
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const settle = useRef<() => void>();
  useEffect(() => () => settle.current?.(), []);
  // After a close has rendered: glide from the pinned height to the new one, then let the height go free again.
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!pending.current || !outer || !inner) return;
    pending.current = false;
    void outer.offsetHeight; // the pinned height is laid out first, so the change below transitions
    outer.style.transition = `height ${STACK_GLIDE_MS}ms ${STACK_EASE}`;
    outer.style.height = `${inner.offsetHeight}px`;
    const free = () => {
      clearTimeout(t);
      outer.removeEventListener("transitionend", onEnd);
      outer.style.transition = "";
      outer.style.height = "";
      settle.current = undefined;
    };
    const onEnd = (e: TransitionEvent) => {
      if (e.target === outer && e.propertyName === "height") free();
    };
    const t = setTimeout(free, STACK_GLIDE_MS + 200);
    outer.addEventListener("transitionend", onEnd);
    settle.current = free;
  });
  const dismiss = (card: TopCard) => {
    const outer = outerRef.current;
    if (!calm && outer) {
      settle.current?.();
      outer.style.height = `${outer.offsetHeight}px`;
      pending.current = true;
    }
    onDismiss(card);
  };
  const filled = cards.length > 0;
  return (
    <div ref={outerRef} className="today-in">
      <div ref={innerRef} className={filled ? "space-y-4 pb-8" : undefined}>
        <TopCardStack cards={cards} onDismiss={dismiss} calm={calm} onAnalystStart={onAnalystStart} />
      </div>
    </div>
  );
}

/**
 * The top card with the edge of the next one showing below it, like a deck:
 * the back card slightly narrower, 8px lower and paler. Closing the top card
 * fades it up and away over the next card, which comes forward from the back
 * card's place; the edge below folds away when nothing is left behind. The
 * closed card keeps its place in the tree while it leaves (so the cards are
 * not remade). Instant under reduced motion.
 */
function TopCardStack({ cards, onDismiss, calm, onAnalystStart }: { cards: TopCard[]; onDismiss: (card: TopCard) => void; calm: boolean; onAnalystStart: () => void }) {
  const [leaving, setLeaving] = useState<TopCard | null>(null);
  // The card that came forward after a close; the first card on the page comes in with the page.
  const [promoted, setPromoted] = useState<TopCard | null>(null);
  const top = cards[0] ?? null;
  const behind = cards.length > 1;
  const shown = [...(leaving && leaving !== top ? [leaving] : []), ...(top ? [top] : [])];
  if (!shown.length) return null;
  const close = (card: TopCard) => {
    if (leaving) return;
    if (!calm) {
      setLeaving(card);
      setPromoted(cards[1] ?? null);
    }
    onDismiss(card);
  };
  const fold = calm ? "" : "transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]";
  return (
    <div className={`relative ${behind ? "pb-2" : ""}`}>
      {top ? (
        // The back card: the top card's size, 8px lower (the stack's bottom padding), so only its lower edge shows; it
        // folds up behind the top card when nothing is left behind.
        <div
          aria-hidden
          className={`absolute inset-x-0 bottom-0 top-2 origin-bottom rounded-xl ${CONNECT_SURFACE} ${fold} ${
            behind ? "scale-x-[0.95] opacity-80 dark:opacity-60" : "-translate-y-2 opacity-0"
          }`}
        />
      ) : null}
      {shown.map((c) => (
        <StackCard key={c} leaving={c === leaving} entering={c === promoted && c !== leaving} onLeft={() => setLeaving(null)}>
          {c === "processing" ? (
            <ProcessingCard surface={CONNECT_SURFACE} onFinished={() => close(c)} />
          ) : c === "connect" ? (
            <ConnectBrokerageCard onDismiss={() => close(c)} />
          ) : (
            <AnalystCard onDismiss={() => close(c)} onStart={onAnalystStart} />
          )}
        </StackCard>
      ))}
    </div>
  );
}

/** One card in the stack: leaving (laid over the next card, fading up and away) or coming forward from the back card's place. */
function StackCard({ leaving, entering, onLeft, children }: { leaving: boolean; entering: boolean; onLeft: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onLeftRef = useRef(onLeft);
  onLeftRef.current = onLeft;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !leaving) return;
    const a = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-8px)" }], { duration: STACK_LEAVE_MS, easing: STACK_EASE, fill: "forwards" });
    a.onfinish = () => onLeftRef.current();
    return () => a.cancel();
  }, [leaving]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !entering) return;
    const a = el.animate(
      [
        { opacity: 0.6, transform: "translateY(8px) scaleX(0.95)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: STACK_ENTER_MS, easing: STACK_EASE },
    );
    return () => a.cancel();
  }, [entering]);
  return (
    <div ref={ref} className={leaving ? "pointer-events-none absolute inset-x-0 top-0 z-10" : "relative"}>
      {children}
    </div>
  );
}

/** The X at a top card's top right corner. */
function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Dismiss"
      title="Dismiss"
      onClick={onClick}
      className={`absolute right-3 top-3 z-10 inline-flex h-7 w-7 items-center justify-center rounded-md text-fore-4 transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}
    >
      <X width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
    </button>
  );
}

/** A top card's Get started button: dark gray with white text; in dark, a light gray with dark text. */
const START_BTN = `mt-4 inline-flex h-8 items-center rounded-md border border-transparent bg-[#2B2B2D] px-3 text-fs-13 font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#3A3A3D] dark:bg-[#E4E4E7] dark:text-[#1C1C1E] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-[#F0F0F2] ${FOCUS}`;

/** Make Falcon yours' plain tiles: white like the broker card's, glass in dark so their UI reads as the app's own. */
const SETUP_TILE = "dark:bg-white/[0.08]";
/** The wizard's chips (AnalystSetup Chips), chosen, at the tile's scale. */
const SETUP_CHIP = "inline-flex h-[18px] items-center gap-[3px] rounded-full bg-fore px-[7px] text-[9.5px] font-medium leading-none text-surface";

/**
 * Make Falcon yours' tiles on the broker card's plane: small pieces of the
 * setup wizard's own UI (AnalystSetup.tsx), so the member sees what they are
 * about to set. The morning note time, a topic toggle, the instrument chips,
 * the alert level, the returns currency and the benchmark, around the Falcon
 * mark. No tile is coloured.
 */
const SETUP_TILES: TiltedTile[] = [
  {
    key: "time",
    row: 3,
    col: 3,
    className: SETUP_TILE,
    children: <span className="text-fs-14 font-semibold tabular-nums text-fore">16:30</span>,
  },
  {
    key: "currency",
    row: 2,
    col: 2,
    className: SETUP_TILE,
    children: <span className="text-fs-14 font-semibold text-fore">₺ / $</span>,
  },
  {
    key: "benchmark",
    row: 4,
    col: 3,
    className: SETUP_TILE,
    children: <span className={SETUP_CHIP}>S&amp;P 500</span>,
  },
  {
    key: "falcon",
    row: 3,
    col: 2,
    className: SETUP_TILE,
    // The Falcon mark in the text colour, as the site's header draws it (Navbar).
    children: (
      <span
        className="block h-8 w-8 bg-fore"
        style={{
          WebkitMaskImage: "url(/brand/falcon-icon-on-light.png)",
          maskImage: "url(/brand/falcon-icon-on-light.png)",
          WebkitMaskSize: "contain",
          maskSize: "contain",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
        }}
      />
    ),
  },
  {
    key: "toggle",
    row: 2,
    col: 1,
    className: SETUP_TILE,
    // The settings Toggle, on.
    children: (
      <span className="relative inline-flex h-[18px] w-[33px] items-center rounded-full bg-[#2f7cf6]">
        <span className="absolute left-[2px] h-[14px] w-[14px] translate-x-[15px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)]" />
      </span>
    ),
  },
  {
    key: "chips",
    row: 4,
    col: 2,
    className: `${SETUP_TILE} flex-col gap-[3px]`,
    children: ["Stocks", "ETFs"].map((label) => (
      <span key={label} className={SETUP_CHIP}>
        <Check width={8} height={8} strokeWidth={3} aria-hidden />
        {label}
      </span>
    )),
  },
  {
    key: "alerts",
    row: 3,
    col: 1,
    className: `${SETUP_TILE} flex-col gap-[3px]`,
    children: (
      <>
        <Bell width={18} height={18} strokeWidth={ICON_STROKE} className="text-fore" aria-hidden />
        <span className="text-[9.5px] font-medium leading-none text-fore-3">Important</span>
      </>
    ),
  },
  // Plain tiles in the rest of the lattice, under the fade, so it reads as whole like the broker card's.
  ...([[2, 3], [2, 4], [3, 4], [4, 1], [4, 4]] as const).map(([row, col]) => ({ key: `blank-${row}-${col}`, row, col, className: SETUP_TILE })),
];

/**
 * Make Falcon yours: under the connect card in the stack (or the only top
 * card once a portfolio is connected). Get started opens the analyst setup
 * (AnalystSetup.tsx) in the Today page's place; Start Falcon there closes
 * this card the way its X does and shows a short line. On wide cards the
 * wizard's tiles sit on its right, on the broker card's plane.
 */
function AnalystCard({ onDismiss, onStart }: { onDismiss: () => void; onStart: () => void }) {
  return (
    <section aria-labelledby="today-analyst-title" className={`${CONNECT_SURFACE} relative overflow-hidden rounded-xl p-5 [container-type:inline-size]`}>
      <DismissButton onClick={onDismiss} />
      {/* By the card's own width (it can sit in a narrow split pane), so the tiles never run under the text. */}
      <TiltedTiles tiles={SETUP_TILES} show="[@container(min-width:700px)]:block" />
      {/* Narrower beside the tiles, so the body's lines end before them (as the broker card's text does). */}
      <div className="relative max-w-[500px] pr-8 [@container(min-width:700px)]:max-w-[480px]">
        <h2 id="today-analyst-title" className="text-fs-16 font-semibold leading-fs-22 text-fore">
          Make Falcon yours
        </h2>
        <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">
          Falcon already sees your portfolio. Now tell it how you invest, what to watch and when to reach you, and every note it writes will be about your money, not the market in general.
        </p>
        <button type="button" onClick={onStart} className={START_BTN}>
          Get started
        </button>
      </div>
    </section>
  );
}

type BrokerTile = {
  name: string;
  /** The broker's app icon in public/brokers/, filling the tile. */
  icon?: string;
  /** Without an icon: a listed broker's ticker for Falcon's logo route (lib/logo.ts), inset on a white tile. */
  ticker?: string;
  /** The tile's own colour behind an icon with transparent or white edges, so it reads as an app icon. */
  bg?: string;
  /** A bare mark rather than a full icon: drawn smaller, centred on the tile. */
  inset?: boolean;
  /** Enlarges an icon whose mark sits on a square of another colour, so the mark's colour fills the tile. */
  zoom?: number;
};

const TRADING212: BrokerTile = { name: "Trading 212", icon: "/brokers/trading212.png", bg: "#000000" };
const icon = (name: string, file: string): BrokerTile => ({ name, icon: `/brokers/${file}` });

/**
 * The connect card's icon lattice, row by row (four columns, four rows).
 * Each broker uses its app icon from public/brokers/ (App Store artwork;
 * Robinhood's supplied by the user; Trading 212 from the older marquee
 * files). Every app appears once: the rows the card's fade lets show hold
 * the twelve icons, and the top row, faded out, stays empty (null) rather
 * than repeats. The best known (Robinhood, Schwab, Fidelity, Interactive
 * Brokers) sit in the middle, where the fade leaves them whole.
 */
const BROKER_ROWS: (BrokerTile | null)[][] = [
  [null, null, null, null],
  [icon("Vanguard", "vanguard.jpg"), icon("Webull", "webull.jpg"), icon("E*TRADE", "etrade.jpg"), TRADING212],
  [icon("SoFi", "sofi.jpg"), icon("Interactive Brokers", "ibkr.jpg"), icon("Robinhood", "robinhood.png"), icon("Public", "public.jpg")],
  [icon("moomoo", "moomoo.jpg"), icon("Fidelity", "fidelity.jpg"), icon("Charles Schwab", "schwab.jpg"), icon("eToro", "etoro.jpg")],
];
const BROKER_TILES: TiltedTile[] = BROKER_ROWS.flatMap((cells, r) =>
  cells.flatMap((t, c) => {
    if (!t) return [];
    const src = t.icon ?? (t.ticker ? `/api/logo/${t.ticker}?style=color` : null);
    return [
      {
        key: t.name,
        row: r + 1,
        col: c + 1,
        style: t.bg ? { background: t.bg } : undefined,
        children: src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here.
          <img src={src} alt="" width={58} height={58} decoding="async" className={t.icon && !t.inset ? "h-full w-full object-cover" : "h-9 w-9 object-contain"} style={t.zoom ? { transform: `scale(${t.zoom})` } : undefined} />
        ) : null,
      },
    ];
  }),
);

/** The connect card's surface: the composer's (white, raised in dark, hairline border) with a soft shadow below only. */
const CONNECT_SURFACE =
  "border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_8px_-4px_rgba(0,0,0,0.06)] dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_4px_8px_-4px_rgba(0,0,0,0.45)]";

/**
 * A wide card above the greeting for a member with no portfolio: what
 * connecting a brokerage gives them and a Get started button, which folds
 * the sidebar to its icons and opens Integrations. Its X closes it for good
 * (TopCardStack). On wide screens a grid of brokerage app icons on one
 * tilted plane fills its right side.
 */
function ConnectBrokerageCard({ onDismiss }: { onDismiss: () => void }) {
  const { openIntegrations } = useWorkspace();
  const onConnect = () => openIntegrations({ collapseRail: true });
  return (
    <section aria-labelledby="today-connect-title" className={`${CONNECT_SURFACE} relative overflow-hidden rounded-xl p-5`}>
      <DismissButton onClick={onDismiss} />
      <TiltedTiles tiles={BROKER_TILES} show="xl:block" />
      <div className="relative max-w-[520px] xl:max-w-[460px]">
        <h2 id="today-connect-title" className="text-fs-16 font-semibold leading-fs-22 text-fore">
          Connect your brokerage
        </h2>
        <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">
          Falcon turns your portfolio into a daily briefing: the news, earnings and supplier moves that touch your stocks, what each could mean in dollars, and where your risk is concentrated.
        </p>
        <button type="button" onClick={onConnect} className={START_BTN}>
          Get started
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------- portfolio */

/** The portfolio has loaded and holds something (Make Falcon yours shows then; the connect card does not). */
function useHoldingsCard(): boolean {
  const { portfolio, portfolioLoaded } = useWorkspace();
  return portfolioLoaded && portfolio.length > 0;
}

/* ------------------------------------------------------------ greeting */

/** The hour in the viewer's time zone (New York when the browser gives none), re-read each minute. */
function useGreetingHour(): number {
  const read = () => {
    let zone = "America/New_York";
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone;
    } catch {
      // keep New York
    }
    const h = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date());
    return Number(h) % 24;
  };
  const [hour, setHour] = useState(read);
  useEffect(() => {
    const t = setInterval(() => setHour(read()), 60_000);
    return () => clearInterval(t);
  }, []);
  return hour;
}

function Greeting({ signedIn }: { signedIn: boolean }) {
  const hour = useGreetingHour();
  const user = useAuthUser(signedIn);
  const profile = user ? readProfile(user.user_metadata) : null;
  const name = profile ? greetingName(profile.preferredName, profile.fullName) : null;
  // Wait for the account before greeting by name, so the line does not change under the reader.
  const loading = signedIn && user === undefined;
  return (
    <h2 className={`text-fs-24 font-semibold leading-fs-32 tracking-[-0.01em] text-fore transition-opacity duration-150 ${loading ? "opacity-0" : "opacity-100"}`}>
      Good {dayPart(hour).toLowerCase()}
      {name ? `, ${name}` : ""}
      {/* eslint-disable-next-line @next/next/no-img-element -- a 7 KB static emoji; next/image adds nothing here */}
      <img
        src={WAVE_SRC}
        width={64}
        height={64}
        alt=""
        aria-hidden
        draggable={false}
        className="ml-[0.2em] inline-block h-[1.1em] w-[1.1em] select-none align-[-0.2em]"
      />
    </h2>
  );
}

/* ------------------------------------------------------------ composer */

type Attached = { id: string; file: File; preview: string };

/**
 * Unsent drafts by workspace scope, kept while the app is open: the Today
 * pane remounts when the screen splits or goes back to one pane. Their image
 * previews stay alive with them and go on remove or send.
 */
const drafts = new Map<string, { text: string; files: Attached[] }>();

function Composer() {
  const { userId } = useWorkspace();
  const [text, setText] = useState(() => drafts.get(userId)?.text ?? "");
  const [files, setFiles] = useState<Attached[]>(() => drafts.get(userId)?.files ?? []);
  useEffect(() => {
    if (text || files.length) drafts.set(userId, { text, files });
    else drafts.delete(userId);
  }, [files, text, userId]);
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const noticeId = useId();
  const canSend = !!text.trim() || files.length > 0;

  // Grow with the text, then scroll inside; past one line the pill becomes a rounded box.
  const [multiline, setMultiline] = useState(false);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT)}px`;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    setMultiline(el.scrollHeight > line * 1.5 + 8);
  }, [text]);
  const filesRef = useRef(files);
  filesRef.current = files;

  const addFiles = (list: File[]) => {
    const images = list.filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      if (list.length) setNotice("Only images can be attached for now.");
      return;
    }
    const ok = images.filter((f) => IMAGE_TYPES.includes(f.type));
    const room = MAX_IMAGES - filesRef.current.length;
    const take = ok.slice(0, Math.max(0, room));
    setNotice(ok.length > room ? `Up to ${MAX_IMAGES} images per message.` : ok.length < images.length ? "Only PNG, JPEG, WebP or GIF images can be attached." : "");
    setFiles((f) => [...f, ...take.map((file) => ({ id: `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}`, file, preview: URL.createObjectURL(file) }))]);
    inputRef.current?.focus();
  };

  const remove = (id: string) => {
    setFiles((list) => {
      const f = list.find((x) => x.id === id);
      if (f) URL.revokeObjectURL(f.preview);
      return list.filter((x) => x.id !== id);
    });
    setNotice("");
    inputRef.current?.focus();
  };

  const submit = () => {
    if (!canSend) return;
    askFalconAI(text.trim(), { send: true, files: files.map((f) => f.file) });
    files.forEach((f) => URL.revokeObjectURL(f.preview));
    setFiles([]);
    setText("");
    setNotice("");
  };

  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="mt-6 max-w-[740px]"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div
        className={`${COMPOSER_SURFACE} ${multiline || files.length ? "rounded-[24px]" : "rounded-full"} transition-colors hover:border-line/[0.14] focus-within:border-line/[0.16]`}
        onClick={(e) => {
          if (e.target === e.currentTarget) inputRef.current?.focus();
        }}
      >
        {files.length ? (
          <ul className="flex flex-wrap gap-2 px-4 pt-3.5" aria-label="Attached images">
            {files.map((f, i) => (
              <li key={f.id} className="relative h-14 w-14 shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                <img src={f.preview} alt={`Attached image ${i + 1}`} className="h-14 w-14 rounded-lg border border-line/[0.1] object-cover" />
                <button
                  type="button"
                  aria-label={`Remove image ${i + 1}`}
                  title="Remove"
                  onClick={() => remove(f.id)}
                  className={`absolute -right-1.5 -top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line/[0.12] bg-surface text-fore-3 shadow-sm transition-colors hover:text-fore ${FOCUS}`}
                >
                  <X width={12} height={12} strokeWidth={ICON_STROKE} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-end gap-0.5 py-[5px] pl-5 pr-[5px]">
          <textarea
            ref={inputRef}
            value={text}
            rows={1}
            maxLength={2000}
            aria-label={`Ask ${ASSISTANT_NAME}`}
            aria-describedby={notice ? noticeId : undefined}
            aria-keyshortcuts="Enter Shift+Enter"
            placeholder={`Ask ${ASSISTANT_NAME} anything...`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            onPaste={(e) => {
              const list = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
              if (!list.length) return;
              e.preventDefault();
              addFiles(list);
            }}
            className="mr-1 block min-h-[36px] flex-1 resize-none self-center bg-transparent py-1.5 text-fs-15 leading-fs-24 text-fore outline-none placeholder:text-faint-2"
          />
          <button type="button" aria-label={`${ASSISTANT_NAME} chats`} title="Chat history" onClick={showFalconChats} className={ICON_BTN}>
            <History width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <button type="button" aria-label="Attach images" title="Attach images" disabled={files.length >= MAX_IMAGES} onClick={() => fileRef.current?.click()} className={ICON_BTN}>
            <Paperclip width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="submit"
            aria-label={`Send to ${ASSISTANT_NAME}`}
            title="Send (Enter)"
            disabled={!canSend}
            className={`ml-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default ${
              canSend ? "bg-fore text-surface hover:opacity-85" : "bg-line/[0.08] text-faint"
            } ${FOCUS}`}
          >
            <ArrowUp width={18} height={18} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        </div>
      </div>
      {notice ? (
        <p id={noticeId} role="status" className="mt-2 px-1 text-fs-12.5 text-quiet">
          {notice}
        </p>
      ) : null}
    </form>
  );
}

/* ------------------------------------------------------------- the data */

const WINDOW_DAYS = 6;
const TIMEOUT_MS = 8000;
/** High and mid impact stories asked for at once (about a day of them; counts past it read "at least"). */
const NEWS_LIMIT = 500;

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as T;
}

type NewsResponse = { items: { datetime: string; related: string[]; classification: { impact?: string; affected?: { ticker: string }[] } | null }[] };

/** What the chips and the summary are built from; null for a source that did not answer. */
type TodayData = {
  today: string;
  windowEnd: string;
  nowMs: number;
  events: CalendarItem[] | null;
  news: NewsStory[] | null;
  newsTruncated: boolean;
  portfolio: string[];
};

/** The calendar (earnings and macro, today and the next six days) and high and mid impact news, fetched once for the chips and the summary. */
function useTodayData(): TodayData | null {
  const { portfolio, portfolioLoaded } = useWorkspace();
  const tickers = useMemo(() => portfolio.map((p) => p.ticker), [portfolio]);
  const key = tickers.join(",");
  const [out, setOut] = useState<TodayData | null>(null);

  useEffect(() => {
    if (!portfolioLoaded) return;
    let live = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const nowMs = Date.now();
    const today = nyDate(nowMs);
    const windowEnd = addDays(today, WINDOW_DAYS);
    const list = key ? key.split(",") : [];
    Promise.allSettled([
      getJson<CalendarResponse>(calendarUrl({ from: today, to: windowEnd, types: ["earnings", "macro"], tickers: list }), ctl.signal),
      getJson<NewsResponse>(`/api/news?impact=high,mid&kind=news&limit=${NEWS_LIMIT}`, ctl.signal),
    ]).then(([cal, news]) => {
      clearTimeout(timer);
      if (!live) return;
      const items = news.status === "fulfilled" && Array.isArray(news.value.items) ? news.value.items : null;
      const stories: NewsStory[] | null = items
        ? items.map((n) => ({
            datetime: n.datetime,
            impact: n.classification?.impact === "mid" ? "mid" : "high",
            tickers: n.classification?.affected?.length ? n.classification.affected.map((a) => a.ticker) : n.related ?? [],
          }))
        : null;
      const oldest = items?.[items.length - 1];
      setOut({
        today,
        windowEnd,
        nowMs,
        events: cal.status === "fulfilled" && Array.isArray(cal.value.events) ? cal.value.events : null,
        news: stories,
        newsTruncated: !!items && items.length >= NEWS_LIMIT && !!oldest && Date.parse(oldest.datetime) >= nowMs - 86_400_000,
        portfolio: list,
      });
    });
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [key, portfolioLoaded]);

  return out;
}

/* ---------------------------------------------------------- suggestions */

/** The chips: the summary's portfolio chips first when it has them (only held tickers), then the market and generic ones. */
function Suggestions({ data, chips }: { data: TodayData | null; chips: PortfolioSummary["chips"] | null }) {
  const items = useMemo(() => (data ? buildSuggestions({ ...data, portfolioChips: chips }) : null), [data, chips]);
  const [more, setMore] = useState(false);
  const listId = useId();
  if (!items) {
    // Holds the row's height while the data loads, so nothing jumps.
    return <div className="mt-[18px] h-8" aria-hidden />;
  }
  const shown = more ? items : items.slice(0, VISIBLE);
  const hasMore = items.length > VISIBLE;
  return (
    <div className="mt-[18px] flex flex-wrap gap-2" role="group" aria-label="Suggested questions" id={listId}>
      {shown.map((s) => {
        const I = CHIP_ICON[s.icon];
        return (
          <button key={s.id} type="button" className={CHIP} title={s.prompt} onClick={() => askFalconAI(s.prompt, { send: true })}>
            <I width={14} height={14} strokeWidth={ICON_STROKE} className="shrink-0 text-fore-4" aria-hidden />
            <span className="truncate">{s.label}</span>
          </button>
        );
      })}
      {hasMore ? (
        <button type="button" className={CHIP} aria-expanded={more} aria-controls={listId} onClick={() => setMore((m) => !m)}>
          <Ellipsis width={14} height={14} strokeWidth={ICON_STROKE} className="shrink-0 text-fore-4" aria-hidden />
          {more ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------- daily summary */

/** The last summary read in this tab, by request key, so a return to Today shows it at once (and refreshes behind it). */
const summaryCache = new Map<string, PortfolioSummary>();

/** How long one request for the summary may take, and the waits before trying again after a failure (the last repeats). */
const SUMMARY_TIMEOUT_MS = 60_000;
const SUMMARY_RETRY_MS = [3_000, 10_000, 30_000, 60_000];

type SummaryRequest = { key: string; run: (signal: AbortSignal) => Promise<Response> };

/**
 * The request for the reader's summary: a member's from their stored
 * portfolio (GET with their token); the preview's from the portfolio held in
 * this page (POST of tickers, kinds, values and currencies). `next dev` only:
 * ?summaryUser=<member id> shows that member's summary (read-only) and
 * ?summaryLang=en|tr overrides the language and ?summaryModel=0 skips the
 * model (code templates), for checking.
 */
function useSummaryRequest(signedIn: boolean): SummaryRequest | null {
  const { holdings } = useWorkspace();
  const positions = holdings.data?.positions;
  const shares = useMemo(
    () =>
      (positions ?? [])
        .filter((p) => p.ticker && p.value !== null && ["stock", "etf", "fund", "adr"].includes(p.kind))
        .map((p) => ({ ticker: p.ticker!, kind: p.kind, value: Math.abs(p.value!), currency: p.group, name: p.name || null })),
    [positions],
  );
  // Values move with every quote; the request changes only when the names or their rough weights do.
  const total = shares.reduce((s, h) => s + h.value, 0) || 1;
  const shape = shares.map((h) => `${h.ticker}:${Math.round((h.value / total) * 20)}`).sort().join(",");
  const loaded = !!holdings.data;
  return useMemo(() => {
    const dev = process.env.NODE_ENV === "development" && typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const devUser = dev?.get("summaryUser");
    const lang = dev?.get("summaryLang");
    const q = [lang === "en" || lang === "tr" ? `lang=${lang}` : "", dev?.get("summaryModel") === "0" ? "model=0" : ""].filter(Boolean).join("&");
    if (devUser) {
      const url = `/api/today/summary?user=${encodeURIComponent(devUser)}${q ? `&${q}` : ""}`;
      return { key: url, run: (signal) => fetch(url, { signal, cache: "no-store" }) };
    }
    const url = `/api/today/summary${q ? `?${q}` : ""}`;
    if (signedIn) return { key: `member:${url}:${shape}`, run: async (signal) => fetch(url, { signal, cache: "no-store", headers: await authHeaders() }) };
    if (!loaded) return null;
    return {
      key: `preview:${url}:${shape}`,
      run: (signal) => fetch(url, { method: "POST", signal, cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ holdings: shares }) }),
    };
    // `shares` is read through `shape`: a new quote alone does not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, shape, loaded]);
}

/**
 * The summary, and whether it came from this tab's cache. Null until it
 * arrives. A failed or timed-out request never clears what is shown (a cached
 * summary, or the skeleton): it is tried again quietly, sooner first, then
 * once a minute while the page is open.
 */
function useSummary(signedIn: boolean): { summary: PortfolioSummary | null; cached: boolean } {
  const req = useSummaryRequest(signedIn);
  const [state, setState] = useState<{ key: string | null; summary: PortfolioSummary | null; cached: boolean }>({ key: null, summary: null, cached: false });
  const key = req?.key ?? null;
  if (key && state.key !== key) {
    const hit = summaryCache.get(key);
    // A new request keeps the last summary shown until the new one arrives.
    setState({ key, summary: hit ?? state.summary, cached: !!hit || state.cached });
  }
  useEffect(() => {
    if (!req) return;
    let live = true;
    let ctl: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const load = () => {
      const c = new AbortController();
      ctl = c;
      const timer = setTimeout(() => c.abort(), SUMMARY_TIMEOUT_MS);
      req
        .run(c.signal)
        .then(async (res) => {
          if (!res.ok) throw new Error(`${res.status}`);
          const j = (await res.json()) as { summary?: PortfolioSummary };
          if (!j.summary) throw new Error("no summary in the answer");
          if (!live) return;
          summaryCache.set(req.key, j.summary);
          setState((s) => (s.key === req.key ? { ...s, summary: j.summary! } : s));
        })
        .catch(() => {
          if (!live) return;
          retry = setTimeout(load, SUMMARY_RETRY_MS[Math.min(attempt++, SUMMARY_RETRY_MS.length - 1)]);
        })
        .finally(() => clearTimeout(timer));
    };
    load();
    return () => {
      live = false;
      clearTimeout(retry);
      ctl?.abort();
    };
  }, [req]);
  return { summary: state.summary, cached: state.cached };
}

/**
 * The analysis card a summary line opens (the member's NewsProcessCard, as
 * on the stock page). Its link is relative (`/app?story=news:123`), so a new
 * tab lands on this page on any host; a `?story=` in the address opens the
 * card once on load.
 */
function useStoryCard(summary: PortfolioSummary | null): { target: ProcessTarget | null; open: (storyId: string) => void; close: () => void } {
  const [storyId, setStoryId] = useState<string | null>(null);
  useEffect(() => {
    const id = takeStoryParam();
    if (id) setStoryId(id);
  }, []);
  const target = useMemo((): ProcessTarget | null => {
    const t = storyTarget(storyId);
    if (!t) return null;
    const headline = summary?.lines.find((x) => x.storyId === storyId)?.headline ?? "";
    return { ...t, headline };
  }, [storyId, summary]);
  return { target, open: setStoryId, close: () => setStoryId(null) };
}

/** A line's parts: figures in medium weight, each with its source and time on hover. */
function renderParts(parts: readonly SummaryPart[]) {
  return parts.map((p, i) =>
    p.bold || p.source ? (
      <span key={i} title={p.source} className={p.bold ? "font-medium text-fore" : undefined}>
        {p.text}
      </span>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

/** One gap for both breaks under the chips: chips to the summary and the summary to the cards (56px). */
const SECTION_GAP = "mt-14";

const BRIEF_TEXT = "text-fs-14 leading-fs-22 text-fore-4";
const BRIEF_SUB = "text-fs-13 font-semibold uppercase tracking-[0.04em] text-fore-4";

/**
 * The Daily summary under the chips: the reader's own portfolio
 * (/api/today/summary, lib/today/portfolio-summary.ts): how it did against
 * their benchmark, the holdings that moved or had news, what is coming for
 * them, and the market only when it explains a move. A skeleton of the same
 * size holds the place while it loads; when it arrives the skeleton fades
 * out and the text comes in piece by piece. A summary already read in this
 * tab skips the skeleton and comes in with the page's entrance.
 */
function Summary({ state, slotDelay }: { state: { summary: PortfolioSummary | null; cached: boolean }; slotDelay: number }) {
  const { summary, cached } = state;
  const card = useStoryCard(summary);
  const { openTicker } = useWorkspace();
  const ready = !!summary;
  // The skeleton fades out as the first piece comes in, then goes.
  const [skeleton, setSkeleton] = useState(!cached);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!summary || !skeleton) return;
    const raf = requestAnimationFrame(() => setLeaving(true));
    const timer = setTimeout(() => setSkeleton(false), SKELETON_FADE_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [summary, skeleton]);
  const headingId = useId();
  return (
    <div className={`${SECTION_GAP} grid [&>*]:[grid-area:1/1]`}>
      {skeleton ? <SummarySkeleton hidden={leaving} /> : null}
      {ready ? <SummaryBody summary={summary} headingId={headingId} baseDelay={cached ? slotDelay : 0} openStory={card.open} /> : null}
      <NewsProcessCard member target={card.target} start={false} onClose={card.close} onStatus={() => undefined} openTicker={openTicker} />
    </div>
  );
}

const SKELETON_FADE_MS = 200;
const FADE = "transition-opacity duration-200 ease-out motion-reduce:transition-none [html[data-f-motion=reduced]_&]:transition-none";
/** Time between one summary piece and the next. */
const PIECE_STEP_MS = 70;
/**
 * The skeleton's lines, laid out like a typical summary so the section keeps
 * its height when the text comes in: the portfolio line (two lines), three
 * holdings of two lines each, the coming heading and one line.
 */
const SKELETON_MARKET = ["100%", "58%"];
const SKELETON_STORIES = [
  ["100%", "72%"],
  ["100%", "64%"],
  ["100%", "80%"],
];

/** The summary's place while it loads: its heading and lines at the real sizes, pulsing softly (still under reduced motion). */
function SummarySkeleton({ hidden }: { hidden: boolean }) {
  const pulse = "animate-pulse motion-reduce:animate-none [html[data-f-motion=reduced]_&]:animate-none";
  const line = (w: string, k: number | string) => (
    <div key={k} className="flex h-[22px] items-center">
      <div className={`h-3 rounded bg-line/[0.06] ${pulse}`} style={{ width: w }} />
    </div>
  );
  return (
    <div aria-hidden className={`pointer-events-none ${FADE} ${hidden ? "opacity-0" : "opacity-100"}`}>
      <div className="flex h-[22px] items-center gap-3">
        <div className={`h-4 w-32 rounded bg-line/[0.08] ${pulse}`} />
        <div className={`h-3 w-56 rounded bg-line/[0.05] ${pulse}`} />
      </div>
      <div className="mt-2">{SKELETON_MARKET.map(line)}</div>
      <div className="mt-3 space-y-1">
        {SKELETON_STORIES.map((ws, i) => (
          <div key={i}>{ws.map(line)}</div>
        ))}
      </div>
      <div className="mt-3 flex h-5 items-center">
        <div className={`h-3 w-28 rounded bg-line/[0.05] ${pulse}`} />
      </div>
      <div className="mt-1.5">{line("76%", "next")}</div>
    </div>
  );
}

const updatedLabel = (iso: string, lang: "en" | "tr") => {
  const time = new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  return lang === "tr" ? `Güncellendi ${time}` : `Updated ${time}`;
};

function SummaryBody({ summary, headingId, baseDelay, openStory }: { summary: PortfolioSummary; headingId: string; baseDelay: number; openStory: (storyId: string) => void }) {
  // Each piece fades in and rises (.today-piece in globals.css), one step after the one before.
  let step = 0;
  const piece = () => ({ "--piece-delay": `${baseDelay + PIECE_STEP_MS * step++}ms` }) as CSSProperties;
  const lines = summary.lines;
  const top = lines.filter((l) => l.kind === "perf" || l.kind === "quiet");
  // The holdings' lines, then the one naming those with nothing notable ("Nothing notable in MP and XAR.").
  const held = lines.filter((l) => l.kind === "holding" || l.kind === "rest");
  const context = lines.filter((l) => l.kind === "context");
  const next = lines.filter((l) => l.kind === "next" || l.kind === "next_empty");
  return (
    <section aria-labelledby={headingId} lang={summary.lang}>
      <div className="today-piece" style={piece()}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 id={headingId} className="text-fs-15 font-semibold leading-fs-22 text-fore">
            {summary.heading}
          </h3>
          <span className="flex flex-wrap items-baseline gap-x-3 text-fs-13 text-quiet">
            {summary.periodLabel ? <span>{summary.periodLabel}</span> : null}
            <time dateTime={summary.asOf}>{updatedLabel(summary.asOf, summary.lang)}</time>
          </span>
        </div>
      </div>
      {top.map((l) => (
        <p key={l.key} style={piece()} className={`today-piece mt-2 ${BRIEF_TEXT}`}>
          {renderParts(l.parts)}
        </p>
      ))}
      {held.length ? (
        <ul className="mt-3 space-y-1">
          {held.map((l) => (
            <li key={l.key} style={piece()} className={`today-piece ${BRIEF_TEXT}`}>
              {renderParts(l.parts)}{" "}
              {storyTarget(l.storyId) ? (
                <a
                  href={storyHref(l.storyId!)}
                  onClick={(e) => {
                    // A plain click opens the card here; a modified click opens the link in a new tab.
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    openStory(l.storyId!);
                  }}
                  className={`whitespace-nowrap text-fs-13 font-medium text-fore-3 underline decoration-line/30 underline-offset-2 hover:text-fore ${FOCUS}`}
                >
                  {summary.lang === "tr" ? "Analiz" : "Analysis"}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {context.map((l) => (
        <p key={l.key} style={piece()} className={`today-piece mt-3 ${BRIEF_TEXT}`}>
          {renderParts(l.parts)}
        </p>
      ))}
      {next.length ? (
        <div style={piece()} className="today-piece mt-3">
          <h4 className={BRIEF_SUB}>{summary.nextHeading}</h4>
          <div className="mt-1.5 space-y-1">
            {next.map((l) => (
              <p key={l.key} className={BRIEF_TEXT}>
                {renderParts(l.parts)}
              </p>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------- cards */

/** The cards' surface: the composer's (white, raised in dark, hairline border, soft shadow) at a card radius. */
const CARD = `${COMPOSER_SURFACE} min-h-[112px] rounded-[10px] p-4`;

/** No movement under reduced motion (system or the app's own setting). */
const NO_MOTION = "motion-reduce:transform-none [html[data-f-motion=reduced]_&]:transform-none";

/**
 * Three cards under the summary. The first, the overnight summary, is a
 * button: a darker border and a 1px lift on hover, its arrow nudging right.
 * The other two hold places for later cards and do nothing.
 */
function TodayCards() {
  // TODO: open the overnight summary panel once it exists; until then the card does nothing visible.
  const onOpen = () => {};
  return (
    <div className={`${SECTION_GAP} grid grid-cols-1 gap-3 sm:grid-cols-3`}>
      <button
        type="button"
        onClick={onOpen}
        aria-label="Open overnight summary"
        className={`${CARD} group flex flex-col text-left transition-[border-color,transform] duration-150 ease-out hover:-translate-y-px hover:border-line/[0.16] ${NO_MOTION} outline-none focus-visible:ring-2 focus-visible:ring-line/25 focus-visible:ring-offset-2 focus-visible:ring-offset-page`}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]">
          <MoonStar width={15} height={15} strokeWidth={2} aria-hidden />
        </span>
        <span className="mt-3 block text-fs-14 font-semibold leading-fs-20 text-fore">Overnight summary</span>
        <span className="mt-0.5 block text-fs-13 leading-fs-18 text-quiet">Daily snapshot of the markets while you were away.</span>
        <span className="-mb-1 -mr-1 mt-1 flex h-7 w-7 self-end items-center justify-center rounded-full bg-line/[0.06] text-fore-3 transition-colors duration-150 group-hover:bg-line/[0.1] group-hover:text-fore" aria-hidden>
          <ArrowRight width={16} height={16} strokeWidth={2} className={`transition-transform duration-150 ease-out group-hover:translate-x-0.5 ${NO_MOTION}`} />
        </span>
      </button>
      <div className={CARD} aria-hidden />
      <div className={CARD} aria-hidden />
    </div>
  );
}
