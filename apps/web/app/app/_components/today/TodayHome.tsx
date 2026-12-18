"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { ArrowRight, ArrowUp, Briefcase, CalendarClock, CalendarDays, ChartLine, Ellipsis, FlaskConical, History, Landmark, MoonStar, Newspaper, Paperclip, X } from "lucide-react";
import { OrbBloop } from "@/components/ui/orb-bloop";
import { BLOOP_PALETTES, BloopPaletteName } from "@/components/ui/orb-bloop-utils/palettes";
import { BloopState } from "@/components/ui/orb-bloop-utils/types";
import { readProfile } from "@/lib/account/profile";
import { useAuthUser } from "@/lib/account/profile-client";
import { calendarUrl, type CalendarResponse } from "@/lib/calendar/client";
import { dayPart, greetingName } from "@/lib/workspace/greeting";
import { nextFor, storiesFor, type Brief, type Part } from "@/lib/today/brief";
import { portfolioLine } from "@/lib/today/brief-portfolio";
import { SHARE_KINDS, lastSession, personalSection, type PersonalStory, type Seg } from "@/lib/today/personal";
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
import { TodayGlobe } from "./TodayGlobe";

/**
 * The top of the Today page: a greeting by the member's local time, a
 * composer that opens a new Falcon AI chat and sends what was typed (with any
 * images), suggestion chips built from the market calendar, the portfolio
 * and high impact news (lib/workspace/today-suggestions.ts), and the Daily
 * summary: the shared brief (/api/today/brief, lib/today/brief.ts) with the
 * reader's own portfolio line built here (lib/today/brief-portfolio.ts).
 * Above them all, the connect card for a member with no portfolio, or the
 * holdings section (lib/today/personal.ts) for one with a portfolio.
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

export function TodayHome({ signedIn }: { signedIn: boolean }) {
  const data = useTodayData();
  const showConnect = useConnectCard();
  const showHoldings = useHoldingsCard();
  const top = useTopCards(showConnect, showHoldings);
  // The connect card (or the holdings section in its place), when shown on arrival, is the first step and the rest
  // come one step later. Fixed at mount: a delay changed under a running entrance would restart it.
  const [first] = useState(() => (showConnect || showHoldings ? 1 : 0));
  const pageRef = useRef<HTMLDivElement>(null);
  const card = useHedgeFundCard();
  const corner = useCornerCard(pageRef);
  // Proportions of the Today reference: the block 11.5% of the page's width in from the left, 3.5% of the window
  // down (24 to 48px; the globe is placed from the frame, not from this padding), text up to 760px with a narrower composer; above any decoration on the page. The page is a
  // warm off-white (a lifted dark surface in dark) so the white composer stands out. On each mount the blocks come in
  // one after another and the globe fades in (.today-in / .today-page in globals.css).
  return (
    <>
    <div
      ref={pageRef}
      className={`today-page min-h-0 flex-1 overflow-y-auto ${TODAY_BG} pb-10 pr-8 pt-[clamp(24px,3.5vh,48px)]`}
      // Room under the last line for the hedge fund card, so the page always scrolls clear of it.
      style={card.show && corner ? { paddingBottom: corner.height + CORNER_EDGE * 2 } : undefined}
    >
      <TodayGlobe />
      <div className="relative z-10 ml-[11.5%] max-w-[760px]">
        <TopSlot cards={top.cards} onDismiss={top.dismiss} holdings={showHoldings ? <HoldingsCard data={data} /> : null} />
        <div className="today-in" style={entranceDelay(first)}>
          <Greeting signedIn={signedIn} />
          <p className="mt-1.5 text-fs-15 leading-fs-22 text-quiet">Your markets, summarized and ready to explore.</p>
        </div>
        <div className="today-in" style={entranceDelay(first + 1)}>
          <Composer />
        </div>
        <div className="today-in" style={entranceDelay(first + 2)}>
          <Suggestions data={data} />
        </div>
        <div className="today-in" style={entranceDelay(first + 3)}>
          <Summary data={data} slotDelay={(first + 3) * ENTRANCE_STEP_MS} />
        </div>
        {SHOW_TODAY_CARDS ? (
          <div className="today-in" style={entranceDelay(first + 4)}>
            <TodayCards />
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

/* ------------------------------------------------------ top card stack */

type TopCard = "connect" | "analyst";

/**
 * The cards stacked at the top of the page, top card first: the connect card
 * (while there is no portfolio) and then Meet your analyst, less the ones the
 * member closed. With a portfolio only Meet your analyst can show (above the
 * holdings section). Closes are kept in memory only, on purpose for now: a
 * reload brings the cards back.
 */
function useTopCards(showConnect: boolean, showHoldings: boolean): { cards: TopCard[]; dismiss: (card: TopCard) => void } {
  const [closed, setClosed] = useState<ReadonlySet<TopCard>>(() => new Set());
  const dismiss = (card: TopCard) => setClosed((c) => new Set([...c, card]));
  const cards: TopCard[] = [];
  if (showConnect && !closed.has("connect")) cards.push("connect");
  if ((showConnect || showHoldings) && !closed.has("analyst")) cards.push("analyst");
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
function TopSlot({ cards, onDismiss, holdings }: { cards: TopCard[]; onDismiss: (card: TopCard) => void; holdings: React.ReactNode }) {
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
  const filled = cards.length > 0 || !!holdings;
  return (
    <div ref={outerRef} className="today-in">
      <div ref={innerRef} className={filled ? "space-y-4 pb-8" : undefined}>
        <TopCardStack cards={cards} onDismiss={dismiss} calm={calm} />
        {holdings}
      </div>
    </div>
  );
}

/**
 * The top card with the edge of the next one showing below it, like a deck:
 * the back card slightly narrower, 8px lower and paler. Closing the top card
 * fades it up and away over the next card, which comes forward from the back
 * card's place; the edge below folds away when nothing is left behind. The
 * closed card keeps its place in the tree while it leaves (so the orb's
 * canvas is not remade). Instant under reduced motion.
 */
function TopCardStack({ cards, onDismiss, calm }: { cards: TopCard[]; onDismiss: (card: TopCard) => void; calm: boolean }) {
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
          {c === "connect" ? <ConnectBrokerageCard onDismiss={() => close(c)} /> : <AnalystCard onDismiss={() => close(c)} />}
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

/** A top card's Get started button. */
const START_BTN = `mt-4 inline-flex h-8 items-center rounded-md border border-line/[0.12] bg-white px-3 text-fs-13 font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#F7F7F6] dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-surface-hover ${FOCUS}`;

/** The Falcon AI orb's colors: the original OrbBloop (components/ui/orb-bloop.tsx, WebGPU) in its blue palette. */
const ANALYST_ORB = BLOOP_PALETTES[BloopPaletteName.blue];
/** The canvas's size; the bloop circle fills about 80% of it. */
const ORB_SIZE = 160;
const ORB_DELAY_MS = STACK_GLIDE_MS + 150;

/**
 * Meet your analyst: under the connect card in the stack (or the only top
 * card once a portfolio is connected). Get started opens a new Falcon AI
 * chat, the way the page's composer does (askFalconAI). On wide screens the
 * Falcon AI orb sits on its right.
 */
function AnalystCard({ onDismiss }: { onDismiss: () => void }) {
  // The orb starts a moment after the card: its WebGPU setup holds the main thread briefly, which would stutter the
  // stack's glide when this card comes forward.
  const [orb, setOrb] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOrb(true), ORB_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <section aria-labelledby="today-analyst-title" className={`${CONNECT_SURFACE} relative overflow-hidden rounded-xl p-5 [container-type:inline-size]`}>
      <DismissButton onClick={onDismiss} />
      {/* By the card's own width (it can sit in a narrow split pane), so the orb never runs under the text. */}
      <div aria-hidden className="pointer-events-none absolute right-12 top-1/2 hidden -translate-y-1/2 [@container(min-width:600px)]:block">
        {orb ? (
          <OrbBloop
            size={ORB_SIZE}
            state={BloopState.listen}
            audioMode="ambient"
            bloopColorMain={ANALYST_ORB.main}
            bloopColorLow={ANALYST_ORB.low}
            bloopColorMid={ANALYST_ORB.mid}
            bloopColorHigh={ANALYST_ORB.high}
            watercolorStrength={0.5}
            watercolorAnimated={false}
          />
        ) : null}
      </div>
      <div className="relative max-w-[420px] pr-8">
        <h2 id="today-analyst-title" className="text-fs-16 font-semibold leading-fs-22 text-fore">
          Meet your analyst
        </h2>
        <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">Falcon has your portfolio. Tell it how you invest.</p>
        <button type="button" onClick={() => askFalconAI("")} className={START_BTN}>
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
const BROKER_CELLS = BROKER_ROWS.flatMap((row, r) => row.flatMap((t, c) => (t ? [{ t, row: r + 1, col: c + 1 }] : [])));

/** Fades the cluster out on all four sides, screen-aligned (on the flat container, not the tilted plane): only the
 * middle icons are fully visible. */
const CLUSTER_FADE =
  "linear-gradient(to right, transparent, #000 55%, #000 62%, transparent), linear-gradient(to bottom, transparent, rgba(0,0,0,0.3) 25%, #000 55%, #000 60%, transparent)";
/** Lets a little more through at the two bottom corner tiles (added on top of the fade, in the 300x176 cluster), so
 * their top edges show faintly; the middle tiles are outside both and keep their opacity. */
const CLUSTER_CORNERS = "radial-gradient(38px 30px at 106px 172px, rgba(0,0,0,0.28), transparent), radial-gradient(40px 40px at 276px 146px, rgba(0,0,0,0.3), transparent)";
const CLUSTER_MASK: CSSProperties = {
  maskImage: `${CLUSTER_CORNERS}, ${CLUSTER_FADE}`,
  maskComposite: "add, add, intersect",
  WebkitMaskImage: `${CLUSTER_CORNERS}, ${CLUSTER_FADE}`,
  WebkitMaskComposite: "source-over, source-over, source-in",
  perspective: 1000,
};
/** One plane for every tile, laid back and turned so every tile shares the same angle. */
const CLUSTER_PLANE: CSSProperties = {
  transform: "translate(-50%, -50%) rotateX(35deg) rotateZ(-40deg)",
  transformStyle: "flat",
  backfaceVisibility: "hidden",
};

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
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-[300px] xl:block" style={CLUSTER_MASK}>
        <div className="absolute left-[43%] top-[31%] grid h-[277px] grid-cols-[repeat(4,58px)] auto-rows-[58px] gap-[15px]" style={CLUSTER_PLANE}>
          {BROKER_CELLS.map(({ t, row, col }) => {
            const src = t.icon ?? (t.ticker ? `/api/logo/${t.ticker}?style=color` : null);
            return (
              // Flat app icons: no shadow, only a faint edge so white icons (Public, Webull) keep their shape.
              // Every cell placed by row and column: empty cells stay empty, and the plane keeps its four-row size (so its
              // angle and place stay put) with the fifth row past it.
              <div
                key={t.name}
                className="flex h-[58px] w-[58px] items-center justify-center overflow-hidden rounded-[22%] border border-black/[0.06] bg-white dark:border-white/[0.06]"
                style={{ gridRow: row, gridColumn: col, ...(t.bg ? { background: t.bg } : null) }}
              >
                {src ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here.
                  <img src={src} alt="" width={58} height={58} decoding="async" className={t.icon && !t.inset ? "h-full w-full object-cover" : "h-9 w-9 object-contain"} style={t.zoom ? { transform: `scale(${t.zoom})` } : undefined} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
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

/* ------------------------------------------------------- holdings card */

/** The holdings section takes the connect card's place: shown once the portfolio has loaded and holds something. */
function useHoldingsCard(): boolean {
  const { portfolio, portfolioLoaded } = useWorkspace();
  return portfolioLoaded && portfolio.length > 0;
}

/** Stories read for the holdings' movers: the newest high and mid impact ones up to the session's close. */
const HOLDING_NEWS_LIMIT = 100;
/** GET /api/news takes at most this many symbols. */
const HOLDING_NEWS_SYMBOLS = 50;

type HoldingsExtras = { spxChangePct: number | null; stories: PersonalStory[] };

/**
 * The S&P 500's session move (GET /api/market, the same Yahoo quote request
 * as the market strip) and the classified high and mid impact stories tagged
 * with the reader's tickers up to the last session's close (GET /api/news
 * with `symbols`, so only those rows are read), kept when the story's primary
 * company is one of them. Null until both have answered or failed.
 */
function useHoldingsExtras(tickers: readonly string[], toMs: number | null): HoldingsExtras | null {
  const key = [...tickers].sort().slice(0, HOLDING_NEWS_SYMBOLS).join(",");
  const [out, setOut] = useState<{ key: string; value: HoldingsExtras } | null>(null);
  useEffect(() => {
    if (toMs === null) return;
    let live = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const mine = new Set(key ? key.split(",") : []);
    const newsUrl = `/api/news?symbols=${encodeURIComponent(key)}&impact=high,mid&kind=news&limit=${HOLDING_NEWS_LIMIT}&before=${encodeURIComponent(new Date(toMs + 1000).toISOString())}`;
    Promise.allSettled([
      getJson<{ spx?: { changePct: number | null } | null }>("/api/market", ctl.signal),
      key ? getJson<HoldingNewsResponse>(newsUrl, ctl.signal) : Promise.resolve({ items: [] } as HoldingNewsResponse),
    ]).then(([market, news]) => {
      clearTimeout(timer);
      if (!live) return;
      const pct = market.status === "fulfilled" ? market.value.spx?.changePct : null;
      const items = news.status === "fulfilled" && Array.isArray(news.value.items) ? news.value.items : [];
      const stories: PersonalStory[] = items.flatMap((n) => {
        const c = n.classification;
        const primary = c?.affected?.find((a) => a.role === "primary")?.ticker;
        const atMs = Date.parse(n.datetime);
        if (!c || (c.impact !== "high" && c.impact !== "mid") || !primary || !mine.has(primary) || !Number.isFinite(atMs)) return [];
        return [{ ticker: primary, impact: c.impact, eventType: c.eventType ?? "other", headline: n.headline, atMs }];
      });
      setOut({ key: `${key}|${toMs}`, value: { spxChangePct: typeof pct === "number" && Number.isFinite(pct) ? pct : null, stories } });
    });
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [key, toMs]);
  return out && out.key === `${key}|${toMs}` ? out.value : null;
}

type HoldingNewsResponse = { items: { datetime: string; headline: string; classification: { impact?: string; eventType?: string; affected?: { ticker: string; role: string }[] } | null }[] };

/** The tickers the section speaks of: the list, and every held company (shares, and options by their underlying). */
function holdingTickers(list: readonly string[], positions: readonly { ticker: string | null; kind: string }[]): string[] {
  const out = new Set(list);
  for (const p of positions) if (p.ticker && (SHARE_KINDS.has(p.kind) || p.kind === "option")) out.add(p.ticker);
  return [...out];
}

function toneClass(tone: Seg["tone"]): string {
  return tone === "up" ? "font-medium text-up" : tone === "down" ? "font-medium text-down" : "";
}

function renderSegs(parts: readonly Seg[]) {
  return parts.map((p, i) => (
    <span key={i} title={p.title} className={p.bold ? "font-medium text-fore" : toneClass(p.tone) || undefined}>
      {p.text}
    </span>
  ));
}

/**
 * The reader's own day at the top of the page, in the connect card's place
 * (lib/today/personal.ts): the portfolio's move in the last session beside
 * the S&P 500, the holdings that moved most (with a classified story's reason
 * when there is one) and the earnings ahead in dollars on their position.
 * Code only. A skeleton holds its place while the sources answer.
 */
function HoldingsCard({ data }: { data: TodayData | null }) {
  const { portfolio, holdings } = useWorkspace();
  const positions = useMemo(() => holdings.data?.positions ?? [], [holdings.data]);
  const list = useMemo(() => portfolio.map((p) => p.ticker), [portfolio]);
  const tickers = useMemo(() => holdingTickers(list, positions), [list, positions]);
  const toMs = data ? lastSession(data.nowMs).toMs : null;
  const extras = useHoldingsExtras(tickers, toMs);
  const headingId = useId();
  const ready = !!data && holdings.status !== "loading" && !!extras;
  const section = useMemo(() => {
    if (!ready || !data || !extras) return null;
    const hd = holdings.data;
    const currency = hd?.weightCurrency ?? hd?.totals[0]?.currency ?? "USD";
    const cash = (hd?.accounts ?? []).reduce((s, a) => s + (a.currency === currency && typeof a.cash === "number" && Number.isFinite(a.cash) ? a.cash : 0), 0);
    return personalSection({
      nowMs: data.nowMs,
      currency,
      positions: positions.map((p) => ({ ticker: p.ticker, kind: p.kind, value: p.value, dayChange: p.dayChange, dayChangePct: p.dayChangePct, currency: p.group })),
      cash,
      tickers: list,
      quotes: hd?.quotes ?? {},
      spxChangePct: extras.spxChangePct,
      stories: extras.stories,
      events: data.events ? data.events.map((e) => ({ type: e.type, ticker: e.ticker ?? null, date: e.date, details: (e.details ?? {}) as Record<string, unknown> })) : null,
    });
  }, [ready, data, extras, holdings.data, positions, list]);
  return (
    <section aria-labelledby={headingId} aria-busy={!section} className={`${CONNECT_SURFACE} rounded-xl px-5 py-4`}>
      <h2 id={headingId} className="text-fs-15 font-semibold leading-fs-22 text-fore">
        Your holdings
      </h2>
      {section ? (
        <div className="mt-1.5 space-y-1">
          {section.rows.map((r) => (
            <p key={r.id} className={BRIEF_TEXT}>
              {renderSegs(r.parts)}
            </p>
          ))}
        </div>
      ) : (
        <div aria-hidden className="mt-1.5 space-y-1">
          {["88%", "72%", "80%"].map((w) => (
            <div key={w} className="flex h-[22px] items-center">
              <div className="h-3 animate-pulse rounded bg-line/[0.06] motion-reduce:animate-none [html[data-f-motion=reduced]_&]:animate-none" style={{ width: w }} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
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

function Suggestions({ data }: { data: TodayData | null }) {
  const items = useMemo(() => (data ? buildSuggestions(data) : null), [data]);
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

/** The shared brief, fetched once per visit (the CDN keeps it a minute; the job rewrites it only on a change). */
/** The last brief read in this tab, by request URL, so a return to Today shows it at once (and refreshes behind it). */
const briefCache = new Map<string, Brief>();

function briefUrl(): string {
  // A local server can replay a past instant (?briefAt=ISO on the page; the route ignores it in production).
  const at = process.env.NODE_ENV === "development" ? new URLSearchParams(window.location.search).get("briefAt") : null;
  return at ? `/api/today/brief?at=${encodeURIComponent(at)}` : "/api/today/brief";
}

/** How long one request for the brief may take, and the waits before trying again after a failure (the last repeats). */
const BRIEF_TIMEOUT_MS = 30_000;
const BRIEF_RETRY_MS = [3_000, 10_000, 30_000, 60_000];

/**
 * The brief, and whether it came from this tab's cache on mount (then there
 * is no skeleton). Null until it arrives. A failed or timed-out request never
 * clears what is shown (a cached brief, or the skeleton): it is tried again
 * quietly, sooner first, then once a minute while the page is open. A request
 * cancelled because the component went away (or React's development double
 * mount) is not a failure and changes nothing.
 */
function useBrief(): { brief: Brief | null; cached: boolean } {
  const [state] = useState(() => {
    const hit = typeof window === "undefined" ? undefined : briefCache.get(briefUrl());
    return { initial: hit ?? null, cached: !!hit };
  });
  const [brief, setBrief] = useState<Brief | null>(state.initial);
  useEffect(() => {
    const url = briefUrl();
    let live = true;
    let ctl: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const load = () => {
      const c = new AbortController();
      ctl = c;
      const timer = setTimeout(() => c.abort(), BRIEF_TIMEOUT_MS);
      getJson<{ brief?: Brief }>(url, c.signal)
        .then((r) => {
          if (!r.brief) throw new Error("no brief in the answer");
          if (!live) return;
          briefCache.set(url, r.brief);
          setBrief(r.brief);
        })
        .catch(() => {
          if (!live) return;
          retry = setTimeout(load, BRIEF_RETRY_MS[Math.min(attempt++, BRIEF_RETRY_MS.length - 1)]);
        })
        .finally(() => clearTimeout(timer));
    };
    load();
    return () => {
      live = false;
      clearTimeout(retry);
      ctl?.abort();
    };
  }, []);
  return { brief, cached: state.cached };
}

/**
 * The analysis card a summary story opens (the member's NewsProcessCard, as
 * on the stock page). Its link is relative (`/app?story=news:123`), so a new
 * tab lands on this page on any host; a `?story=` in the address opens the
 * card once on load.
 */
function useStoryCard(brief: Brief | null): { target: ProcessTarget | null; open: (storyId: string) => void; close: () => void } {
  const [storyId, setStoryId] = useState<string | null>(null);
  useEffect(() => {
    const id = takeStoryParam();
    if (id) setStoryId(id);
  }, []);
  const target = useMemo((): ProcessTarget | null => {
    const t = storyTarget(storyId);
    if (!t) return null;
    const headline = brief?.tickerStories.find((x) => x.storyId === storyId)?.headline ?? "";
    return { ...t, headline };
  }, [storyId, brief]);
  return { target, open: setStoryId, close: () => setStoryId(null) };
}

function renderParts(parts: readonly Part[]) {
  return parts.map((p, i) =>
    p.bold ? (
      <span key={i} className="font-medium text-fore">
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
 * The Daily summary under the chips: the market line, the top stories (the
 * reader's holdings and watchlist first), the next session's calendar, and a
 * line on the reader's own portfolio (code only, built here from their list).
 * A skeleton of the same size holds the place while the brief loads; when it
 * arrives the skeleton fades out and the text comes in piece by piece. A
 * brief already read in this tab skips the skeleton and comes in with the
 * page's entrance. Nothing when the brief cannot be read.
 */
function Summary({ data, slotDelay }: { data: TodayData | null; slotDelay: number }) {
  const { brief, cached } = useBrief();
  const card = useStoryCard(brief);
  const { openTicker } = useWorkspace();
  const ready = !!brief;
  // The skeleton fades out as the first piece comes in, then goes.
  const [skeleton, setSkeleton] = useState(!cached);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!brief || !skeleton) return;
    const raf = requestAnimationFrame(() => setLeaving(true));
    const timer = setTimeout(() => setSkeleton(false), SKELETON_FADE_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [brief, skeleton]);
  const { holdings } = useWorkspace();
  const headingId = useId();
  const mine = useMemo(() => new Set(data?.portfolio ?? []), [data]);
  const stories = useMemo(() => (brief ? storiesFor(brief.stories, mine) : []), [brief, mine]);
  const portfolio = useMemo(() => {
    if (!data || !brief || !data.portfolio.length) return null;
    return portfolioLine({
      today: data.today,
      tickers: data.portfolio,
      positions: (holdings.data?.positions ?? []).map((p) => ({ ticker: p.ticker, kind: p.kind, value: p.value, currency: p.currency })),
      events: (data.events ?? []).map((e) => ({ type: e.type, ticker: e.ticker ?? null, date: e.date, details: (e.details ?? {}) as Record<string, unknown> })),
      tickerStories: brief.tickerStories,
    });
  }, [data, brief, holdings.data]);
  return (
    <div className={`${SECTION_GAP} grid [&>*]:[grid-area:1/1]`}>
      {skeleton ? <SummarySkeleton hidden={leaving} /> : null}
      {ready ? <SummaryBody brief={brief} stories={stories} next={nextFor(brief, mine)} portfolio={portfolio} headingId={headingId} baseDelay={cached ? slotDelay : 0} openStory={card.open} /> : null}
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
 * its height when the text comes in: the market line (two lines), three
 * stories of two lines each, the calendar heading and one calendar line.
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

function SummaryBody({
  brief,
  stories,
  portfolio,
  headingId,
  baseDelay,
  openStory,
  next,
}: {
  brief: Brief;
  stories: ReturnType<typeof storiesFor>;
  /** The calendar section with the reader's held lock-ups. */
  next: Part[][];
  portfolio: Part[] | null;
  headingId: string;
  baseDelay: number;
  openStory: (storyId: string) => void;
}) {
  // Each piece fades in and rises (.today-piece in globals.css), one step after the one before.
  let step = 0;
  const piece = () => ({ "--piece-delay": `${baseDelay + PIECE_STEP_MS * step++}ms` }) as CSSProperties;
  const quiet = brief.quiet || !stories.length;
  return (
    <section aria-labelledby={headingId}>
      <div className="today-piece" style={piece()}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 id={headingId} className="text-fs-15 font-semibold leading-fs-22 text-fore">
            Daily summary
          </h3>
          <span className="flex flex-wrap items-baseline gap-x-3 text-fs-13 text-quiet">
            <span>{brief.editionLabel}</span>
            <time dateTime={brief.generatedAt}>{brief.updatedLabel}</time>
          </span>
        </div>
      </div>
      {brief.market ? (
        <p style={piece()} className={`today-piece mt-2 ${BRIEF_TEXT}`}>
          {renderParts(brief.market)}
        </p>
      ) : null}
      {quiet ? (
        <p style={piece()} className={`today-piece mt-3 ${BRIEF_TEXT}`}>
          {brief.quietText}
        </p>
      ) : (
        <ul className="mt-3 space-y-1">
          {stories.map((s) => (
            <li key={s.storyId} style={piece()} className={`today-piece ${BRIEF_TEXT}`}>
              {renderParts(s.parts)}{" "}
              {storyTarget(s.storyId) ? (
                <a
                  href={storyHref(s.storyId)}
                  onClick={(e) => {
                    // A plain click opens the card here; a modified click opens the link in a new tab.
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    openStory(s.storyId);
                  }}
                  className={`whitespace-nowrap text-fs-13 font-medium text-fore-3 underline decoration-line/30 underline-offset-2 hover:text-fore ${FOCUS}`}
                >
                  Analysis
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div style={piece()} className="today-piece mt-3">
        <h4 className={BRIEF_SUB}>{brief.nextHeading}</h4>
        <div className="mt-1.5 space-y-1">
          {next.map((line, i) => (
            <p key={i} className={BRIEF_TEXT}>
              {renderParts(line)}
            </p>
          ))}
        </div>
      </div>
      {portfolio ? (
        <div style={piece()} className="today-piece mt-3">
          <h4 className={BRIEF_SUB}>Your portfolio</h4>
          <p className={`mt-1.5 ${BRIEF_TEXT}`}>{renderParts(portfolio)}</p>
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
