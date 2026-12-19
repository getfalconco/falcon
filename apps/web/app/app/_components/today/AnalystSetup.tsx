"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Steps } from "@ark-ui/react/steps";
import { ArrowRight, Check, ChevronDown, Wallet, X } from "lucide-react";
import { useAuthUser } from "@/lib/account/profile-client";
import { requireSupabase } from "@/lib/supabase";
import type { PortfolioAccount } from "@/lib/portfolio-holdings";
import { useWorkspace } from "../context";
import { GEIST, SERIF } from "../parts";
import { Toggle, TextSegmented, type Option } from "../settings/controls";
import { StockSearch } from "../StockSearch";
import { BROKERS, type Broker } from "@/lib/integrations";
import { BrokerTile, FALCON_PAPER } from "../integrations/IntegrationsView";
import { briefFromHoldings } from "@/lib/office-setup/shared";
import { useOfficeRun } from "./office-run";

/**
 * Make Falcon yours: the setup wizard Today's analyst card opens. It takes
 * the Today page's place in its pane (TodayHome.tsx); the rail and the pane
 * stay, and the pane's header reads "Today > Make Falcon yours" with a back
 * arrow (Workspace.tsx). A step list on the left (Ark UI Steps, vertical; a
 * compact row when the pane is narrow), the step's title and fields on the
 * right, and a bar along the pane's bottom with Back and Save and continue.
 * Done steps can be revisited from the list; later ones cannot.
 *
 * The answers stay in memory while the member moves between steps (and if
 * the setup is left and opened again in this visit). Start Falcon saves
 * them as one versioned object, user_metadata.analyst_setup_v1, the way the
 * onboarding keeps its choices (OnboardingSteps.tsx). The preview (no
 * account) keeps it in this page's memory only (usePreviewSetup). Today then
 * hides its card until a new account appears (lib/today/setup-due.ts). Then the
 * member's office starts reading their portfolio in the background
 * (office-run.tsx) and the setup closes with onDone; Today shows a card while
 * the office works.
 */

const STEPS = [
  { title: "Portfolio", subtitle: "The accounts and stocks included in your analysis." },
  { title: "How you invest", subtitle: "Your holding period, the assets you trade and the benchmark for your returns." },
  { title: "What to watch", subtitle: "The topics that appear in your notes." },
  { title: "Notes and alerts", subtitle: "Morning note time, delivery channels, alert level and quiet hours." },
  { title: "Review", subtitle: "A summary of your settings before you start." },
] as const;
const LAST = STEPS.length - 1;

type Holding = "days_weeks" | "months" | "years";
type Instrument = "stocks" | "etfs" | "options";
type Benchmark = "sp500" | "bist100" | "gold" | "try_inflation" | "usd_cash";
type Currency = "USD" | "TRY";
type Topic = "earnings" | "filings" | "macro" | "options" | "supply_chain" | "alt_data";
type Channel = "app" | "email" | "push";
type AlertLevel = "critical" | "important" | "everything";
type Language = "en" | "tr";
type Length = "short" | "detailed";

const HOLDING: Option<Holding>[] = [
  { value: "days_weeks", label: "Days or weeks" },
  { value: "months", label: "Months" },
  { value: "years", label: "Years" },
];
const INSTRUMENTS: Option<Instrument>[] = [
  { value: "stocks", label: "Stocks" },
  { value: "etfs", label: "ETFs" },
  { value: "options", label: "Options" },
];
const BENCHMARKS: Option<Benchmark>[] = [
  { value: "sp500", label: "S&P 500" },
  { value: "bist100", label: "BIST 100" },
  { value: "gold", label: "Gold" },
  { value: "try_inflation", label: "Inflation in TRY" },
  { value: "usd_cash", label: "USD cash" },
];
const CURRENCIES: Option<Currency>[] = [
  { value: "USD", label: "USD" },
  { value: "TRY", label: "TRY" },
];
const TOPICS: Option<Topic>[] = [
  { value: "earnings", label: "Earnings and guidance" },
  { value: "filings", label: "SEC filings and insider trades" },
  { value: "macro", label: "Fed and macro" },
  { value: "options", label: "Options activity" },
  { value: "supply_chain", label: "Suppliers and competitors" },
  { value: "alt_data", label: "Alternative data (shipping, etc.)" },
];
const CHANNELS: Option<Channel>[] = [
  { value: "app", label: "In app" },
  { value: "email", label: "Email" },
  { value: "push", label: "Push" },
];
const ALERTS: (Option<AlertLevel> & { example: string })[] = [
  { value: "critical", label: "Only critical", example: "A stock you hold moves 8% on news." },
  { value: "important", label: "Important", example: "Also an earnings date or guidance change on a holding." },
  { value: "everything", label: "Everything", example: "Every classified story on your names." },
];
const LANGUAGES: Option<Language>[] = [
  { value: "en", label: "English" },
  { value: "tr", label: "Türkçe" },
];
const LENGTHS: Option<Length>[] = [
  { value: "short", label: "Short" },
  { value: "detailed", label: "Detailed" },
];

type Draft = {
  /** Accounts to include; null until the member changes it (every account). */
  accounts: string[] | null;
  watch: string[];
  holding: Holding;
  instruments: Instrument[];
  benchmark: Benchmark;
  /** Null until the member picks one (TRY in Turkey, else USD). */
  currency: Currency | null;
  topics: Topic[];
  explainTerms: boolean;
  morningNote: string;
  channels: Channel[];
  alerts: AlertLevel;
  quietFrom: string;
  quietTo: string;
  language: Language;
  length: Length;
};

/** What Start Falcon saves as user_metadata.analyst_setup_v1. */
export type AnalystSetupV1 = {
  version: 1;
  savedAt: string;
  /**
   * accountIds: the accounts included in the analysis. knownAccountIds: every account there at Start Falcon, included or
   * not; Today shows the setup again when a new one appears (lib/today/setup-due.ts). Missing in setups saved before it.
   */
  portfolio: { accountIds: string[]; knownAccountIds?: string[]; watch: string[] };
  investing: { holding: Holding; instruments: Instrument[]; benchmark: Benchmark; currency: Currency };
  watching: { topics: Topic[]; explainTerms: boolean };
  notes: {
    morningNote: string;
    timeZone: string;
    channels: Channel[];
    alerts: AlertLevel;
    quietHours: { from: string; to: string };
    language: Language;
    length: Length;
  };
};

const ZONE_FALLBACK = "America/New_York";

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ZONE_FALLBACK;
  } catch {
    return ZONE_FALLBACK;
  }
}

/** Wall clock parts of an instant in a time zone. */
function wallParts(t: number, zone: string): { y: number; m: number; d: number; h: number; min: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") % 24, min: get("minute") };
}

/** How far a zone's wall clock is ahead of UTC at an instant, in ms. */
function zoneOffset(t: number, zone: string): number {
  const w = wallParts(t, zone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min) - Math.floor(t / 60_000) * 60_000;
}

/**
 * 08:30 in New York today (an hour before the US open), on the browser's
 * clock as "HH:mm": 16:30 in Istanbul in winter, 15:30 in summer. Both
 * zones' daylight saving come from Intl for today's date.
 */
export function morningNoteDefault(zone = browserZone(), now = Date.now()): string {
  const ny = wallParts(now, "America/New_York");
  const guess = Date.UTC(ny.y, ny.m - 1, ny.d, 8, 30);
  let t = guess - zoneOffset(guess, "America/New_York");
  t = guess - zoneOffset(t, "America/New_York");
  const local = wallParts(t, zone);
  return `${String(local.h).padStart(2, "0")}:${String(local.min).padStart(2, "0")}`;
}

function freshDraft(): Draft {
  return {
    accounts: null,
    watch: [],
    holding: "months",
    instruments: ["stocks", "etfs"],
    benchmark: "sp500",
    currency: null,
    topics: TOPICS.map((t) => t.value),
    explainTerms: false,
    morningNote: morningNoteDefault(),
    channels: ["app"],
    alerts: "important",
    quietFrom: "23:00",
    quietTo: "08:00",
    language: "en",
    length: "short",
  };
}

/**
 * The wizard filled in from a finished setup (user_metadata.analyst_setup_v1), for when it comes back after a new
 * account appears: the saved answers, defaults for anything missing or unknown. Accounts left out last time stay out;
 * every other account, the new one too, is included. Null without a saved setup.
 */
function draftFromSaved(saved: unknown, accountIds: readonly string[]): Draft | null {
  if (!saved || typeof saved !== "object") return null;
  const s = saved as Partial<AnalystSetupV1>;
  const d = freshDraft();
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
  const pick = <T extends string>(v: unknown, options: Option<T>[], fallback: T): T => (options.some((o) => o.value === v) ? (v as T) : fallback);
  const picks = <T extends string>(v: unknown, options: Option<T>[], fallback: T[]): T[] => {
    const list = strings(v);
    return list ? list.filter((x): x is T => options.some((o) => o.value === x)) : fallback;
  };
  const time = (v: unknown, fallback: string) => (typeof v === "string" && /^\d{2}:\d{2}$/.test(v) ? v : fallback);
  const included = strings(s.portfolio?.accountIds) ?? [];
  const excluded = new Set((strings(s.portfolio?.knownAccountIds) ?? []).filter((id) => !included.includes(id)));
  return {
    accounts: excluded.size ? accountIds.filter((id) => !excluded.has(id)) : null,
    watch: strings(s.portfolio?.watch) ?? d.watch,
    holding: pick(s.investing?.holding, HOLDING, d.holding),
    instruments: picks(s.investing?.instruments, INSTRUMENTS, d.instruments),
    benchmark: pick(s.investing?.benchmark, BENCHMARKS, d.benchmark),
    currency: CURRENCIES.some((o) => o.value === s.investing?.currency) ? (s.investing!.currency as Currency) : null,
    topics: picks(s.watching?.topics, TOPICS, d.topics),
    explainTerms: typeof s.watching?.explainTerms === "boolean" ? s.watching.explainTerms : d.explainTerms,
    morningNote: time(s.notes?.morningNote, d.morningNote),
    channels: picks(s.notes?.channels, CHANNELS, d.channels),
    alerts: pick(s.notes?.alerts, ALERTS, d.alerts),
    quietFrom: time(s.notes?.quietHours?.from, d.quietFrom),
    quietTo: time(s.notes?.quietHours?.to, d.quietTo),
    language: pick(s.notes?.language, LANGUAGES, d.language),
    length: pick(s.notes?.length, LENGTHS, d.length),
  };
}

/* The preview (no account) keeps its finished setup in memory for this page visit, so Today follows the same rule. */
let previewSetup: AnalystSetupV1 | null = null;
const previewListeners = new Set<() => void>();

/** The preview's finished setup for this page visit (what a member's analyst_setup_v1 holds), else null. */
export function usePreviewSetup(): AnalystSetupV1 | null {
  return useSyncExternalStore(
    (l) => {
      previewListeners.add(l);
      return () => {
        previewListeners.delete(l);
      };
    },
    () => previewSetup,
    () => null,
  );
}

/** Progress kept for this page visit, so leaving the setup by mistake loses nothing. */
let kept: { draft: Draft; step: number; furthest: number } | null = null;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/25";
/** The page behind the fields: Today's off-white (a lifted dark surface in dark). */
const PAGE_BG = "bg-[#FAFAF9] dark:bg-surface-3";
/** A field's card: the Today cards' surface (CONNECT_SURFACE in TodayHome.tsx): white, raised in dark, a light stroke and a soft drop shadow. */
const CARD =
  "rounded-xl border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_8px_-4px_rgba(0,0,0,0.06)] dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_4px_8px_-4px_rgba(0,0,0,0.45)]";
const PRIMARY = `inline-flex h-9 items-center gap-1.5 rounded-lg bg-solid px-4 text-fs-13.5 font-medium text-solid-ink transition-colors hover:bg-solid-hover disabled:pointer-events-none disabled:opacity-60 ${FOCUS}`;
const TEXT_BTN = `inline-flex h-9 items-center rounded-lg px-3 text-fs-13.5 font-medium text-fore-3 transition-colors hover:bg-line/[0.05] hover:text-fore ${FOCUS}`;
const LINK = `rounded text-fs-13.5 font-medium text-fore underline decoration-line/25 underline-offset-[3px] transition-colors hover:decoration-line/60 ${FOCUS}`;

/** At 720px of pane width and up ([@container(min-width:720px)]) the step list sits beside the fields; below, a compact row above. */
/** `saved`: the finished setup when it comes back after a new account appears; the wizard starts filled in from it. */
export function AnalystSetup({ signedIn, saved, onClose, onDone }: { signedIn: boolean; saved?: unknown; onClose: () => void; onDone: (saved: boolean) => void }) {
  const titleId = useId();
  const { holdings, openIntegrations } = useWorkspace();
  const user = useAuthUser(signedIn);
  const country = typeof user?.user_metadata?.country === "string" ? (user.user_metadata.country as string) : null;
  const accounts = useMemo(() => holdings.data?.accounts ?? [], [holdings.data]);

  // Filled in from a finished setup: every step counts as done, so the list can go straight to any of them.
  const [prefill] = useState(() => (kept ? null : draftFromSaved(saved, accounts.map((a) => a.id))));
  const [draft, setDraft] = useState<Draft>(() => kept?.draft ?? prefill ?? freshDraft());
  const [step, setStep] = useState(() => kept?.step ?? 0);
  // Which way the last move went: the new step's title and cards come in from that side (.setup-step in globals.css).
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  // The furthest step reached: every step before it was saved and continued, so the list can go back to it.
  const [furthest, setFurthest] = useState(() => kept?.furthest ?? (prefill ? LAST : 0));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const office = useOfficeRun();
  useEffect(() => {
    kept = { draft, step, furthest };
  }, [draft, step, furthest]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const currency: Currency = draft.currency ?? (country === "TR" ? "TRY" : "USD");
  const included = draft.accounts ?? accounts.map((a) => a.id);

  const scrollRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const go = (to: number) => {
    if (to < 0 || to > LAST || to > Math.max(furthest, step)) return;
    setError(null);
    setDir(to < step ? "back" : "fwd");
    setStep(to);
  };
  // Each step starts at its top, with focus on its title (read out first).
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  const next = () => {
    const to = Math.min(LAST, step + 1);
    setFurthest((f) => Math.max(f, to));
    setError(null);
    setDir("fwd");
    setStep(to);
  };

  // The office reads the included accounts in the background; the card on Today shows the first one's broker.
  const startOffice = (setup: AnalystSetupV1) => {
    const first = accounts.find((a) => included.includes(a.id));
    office.start({ setup, brief: briefFromHoldings(holdings.data, included), signedIn, broker: first ? brokerOf(first) : null });
  };

  const start = async () => {
    if (saving) return;
    const setup: AnalystSetupV1 = {
      version: 1,
      savedAt: new Date().toISOString(),
      portfolio: { accountIds: included, knownAccountIds: accounts.map((a) => a.id), watch: draft.watch },
      investing: { holding: draft.holding, instruments: draft.instruments, benchmark: draft.benchmark, currency },
      watching: { topics: draft.topics, explainTerms: draft.explainTerms },
      notes: {
        morningNote: draft.morningNote,
        timeZone: browserZone(),
        channels: draft.channels,
        alerts: draft.alerts,
        quietHours: { from: draft.quietFrom, to: draft.quietTo },
        language: draft.language,
        length: draft.length,
      },
    };
    if (!signedIn) {
      console.log("[preview] would save user_metadata.analyst_setup_v1", setup);
      kept = null;
      previewSetup = setup;
      previewListeners.forEach((l) => l());
      startOffice(setup);
      onDone(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: saveError } = await requireSupabase().auth.updateUser({ data: { analyst_setup_v1: setup } });
      if (saveError) throw saveError;
      kept = null;
      startOffice(setup);
      onDone(true);
    } catch {
      setError("Could not save your setup. Please try again.");
      setSaving(false);
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      onClose();
    }
  };

  const connect = () => {
    onClose();
    openIntegrations({ collapseRail: true });
  };

  const { title, subtitle } = STEPS[step]!;
  return (
    <div
      role="region"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className={`falcon-shadcn flex min-h-0 flex-1 flex-col text-fore [container-type:inline-size] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 ${PAGE_BG}`}
      style={{ fontFamily: GEIST }}
    >
      <div className={`shrink-0 px-5 pb-2 pt-1 [@container(min-width:720px)]:hidden`}>
        <CompactSteps step={step} furthest={furthest} onStep={go} />
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto flex max-w-[880px] gap-14 px-5 pb-16 pt-4 [@container(min-width:720px)]:px-8 [@container(min-width:720px)]:pt-8`}>
          <aside aria-label="Setup steps" className={`sticky top-8 hidden w-[220px] shrink-0 self-start [@container(min-width:720px)]:block`}>
            <StepList step={step} furthest={furthest} onStep={go} />
          </aside>
          <main key={step} data-dir={dir} className="setup-step min-w-0 max-w-[560px] flex-1">
            <h1
              id={titleId}
              ref={titleRef}
              tabIndex={-1}
              className={`text-[30px] leading-[1.15] tracking-[-0.01em] text-fore outline-none [@container(min-width:720px)]:text-[40px]`}
              style={{ fontFamily: SERIF }}
            >
              {title}
            </h1>
            <p className="mt-3 text-fs-15 leading-fs-22 text-quiet">{subtitle}</p>
            <div className="setup-cards mt-8 space-y-4">
              {step === 0 ? (
                <PortfolioStep
                  accounts={accounts}
                  loading={holdings.status === "loading" && !holdings.data}
                  included={included}
                  onIncluded={(ids) => set({ accounts: ids })}
                  watch={draft.watch}
                  onWatch={(watch) => set({ watch })}
                  onConnect={connect}
                />
              ) : step === 1 ? (
                <InvestStep draft={draft} currency={currency} set={set} />
              ) : step === 2 ? (
                <WatchStep draft={draft} set={set} />
              ) : step === 3 ? (
                <NotesStep draft={draft} set={set} />
              ) : (
                <ReviewStep draft={draft} currency={currency} accounts={accounts} included={included} onEdit={go} />
              )}
            </div>
          </main>
        </div>
      </div>

      <footer className={`shrink-0 border-t border-line/[0.08] ${PAGE_BG}`}>
        <div className={`mx-auto flex h-16 max-w-[880px] items-center gap-3 px-5 [@container(min-width:720px)]:px-8`}>
          {step > 0 ? (
            <button type="button" onClick={() => go(step - 1)} className={`-ml-3 ${TEXT_BTN}`}>
              Back
            </button>
          ) : null}
          <div className="min-w-0 flex-1 text-right">
            {error ? (
              <p role="alert" className="truncate text-fs-13 text-down">
                {error}
              </p>
            ) : null}
          </div>
          {step < LAST ? (
            <button type="button" onClick={next} className={PRIMARY}>
              Save and continue
              <ArrowRight width={15} height={15} strokeWidth={2} aria-hidden />
            </button>
          ) : (
            <button type="button" onClick={() => void start()} disabled={saving} className={PRIMARY}>
              {saving ? "Saving" : "Start Falcon"}
              <ArrowRight width={15} height={15} strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------ step list */

/** Data attribute for a done step after the current one (the member went back): it keeps its check. */
const doneAttr = (index: number, step: number, furthest: number) => (index > step && index < furthest ? { "data-done": "" } : {});

/**
 * The vertical step list (Ark UI Steps, after components/ui/steps.tsx's
 * vertical pattern): a circle per step (its number, a check once done, the
 * current one outlined in ink) with the name beside it and a hairline between
 * circles. Steps up to the furthest reached are buttons; later ones are not.
 */
function StepList({ step, furthest, onStep }: { step: number; furthest: number; onStep: (to: number) => void }) {
  return (
    <Steps.Root count={STEPS.length} step={step} onStepChange={(d) => onStep(d.step)} orientation="vertical">
      <Steps.List className="flex flex-col">
        {STEPS.map((s, index) => {
          const reachable = index <= Math.max(furthest, step);
          return (
            <Steps.Item key={s.title} index={index} className="relative flex items-start pb-6 last:pb-0">
              <Steps.Trigger
                {...doneAttr(index, step, furthest)}
                disabled={!reachable}
                onClick={(e) => {
                  if (!reachable) e.preventDefault();
                }}
                className={`group -m-1 flex items-center gap-3 rounded-lg p-1 text-left transition-colors [&:not([data-current])]:enabled:hover:bg-line/[0.04] disabled:cursor-default ${FOCUS}`}
              >
                <Steps.Indicator {...doneAttr(index, step, furthest)} className={INDICATOR}>
                  <span className="group-data-[complete]:hidden group-data-[done]:hidden">{index + 1}</span>
                  <Check width={14} height={14} strokeWidth={2.5} className="hidden group-data-[complete]:block group-data-[done]:block chip-pop" aria-hidden />
                </Steps.Indicator>
                <span className="text-fs-14 leading-fs-20 text-quiet transition-colors duration-300 group-data-[complete]:text-fore-3 group-data-[done]:text-fore-3 group-data-[current]:font-medium group-data-[current]:text-fore">
                  {s.title}
                </span>
              </Steps.Trigger>
              <Steps.Separator
                {...(index < furthest ? { "data-done": "" } : {})}
                hidden={index === LAST}
                className="absolute bottom-1 left-[13.5px] top-[34px] w-px bg-line/[0.12] transition-colors duration-500 ease-out data-[complete]:bg-fore data-[done]:bg-fore"
              />
            </Steps.Item>
          );
        })}
      </Steps.List>
    </Steps.Root>
  );
}

/**
 * The circle: done (ink fill and a check), current (ink outline, a soft halo)
 * or still to come (hairline, quiet number). Tailwind 3 here, so the states
 * use data-[...] variants (Ark sets data-complete, data-current, data-incomplete).
 */
const INDICATOR =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-fs-12.5 font-semibold tabular-nums transition-[color,background-color,border-color,box-shadow] duration-300 ease-out " +
  "data-[complete]:border-fore data-[complete]:bg-fore data-[complete]:text-surface " +
  "data-[done]:!border-fore data-[done]:!bg-fore data-[done]:!text-surface " +
  "data-[current]:border-[1.5px] data-[current]:border-fore data-[current]:bg-surface data-[current]:text-fore data-[current]:ring-4 data-[current]:ring-line/[0.07] " +
  "data-[incomplete]:border-line/[0.16] data-[incomplete]:bg-surface data-[incomplete]:text-quiet dark:data-[incomplete]:bg-raised";

/** Narrow screens: the same steps as a row of small circles (the horizontal pattern in components/ui/steps.tsx) and "Step 2 of 5". */
function CompactSteps({ step, furthest, onStep }: { step: number; furthest: number; onStep: (to: number) => void }) {
  return (
    <Steps.Root count={STEPS.length} step={step} onStepChange={(d) => onStep(d.step)} orientation="horizontal">
      <Steps.List className="flex items-center">
        {STEPS.map((s, index) => {
          const reachable = index <= Math.max(furthest, step);
          return (
            <Steps.Item key={s.title} index={index} className="relative flex items-center [&:not(:last-child)]:flex-1">
              <Steps.Trigger
                {...doneAttr(index, step, furthest)}
                aria-label={s.title}
                disabled={!reachable}
                onClick={(e) => {
                  if (!reachable) e.preventDefault();
                }}
                className={`group rounded-full ${FOCUS}`}
              >
                <Steps.Indicator {...doneAttr(index, step, furthest)} className={`${INDICATOR} !h-6 !w-6 text-fs-11`}>
                  <span className="group-data-[complete]:hidden group-data-[done]:hidden">{index + 1}</span>
                  <Check width={12} height={12} strokeWidth={2.5} className="hidden group-data-[complete]:block group-data-[done]:block" aria-hidden />
                </Steps.Indicator>
              </Steps.Trigger>
              <Steps.Separator
                {...(index < furthest ? { "data-done": "" } : {})}
                hidden={index === LAST}
                className="mx-2 h-px flex-1 bg-line/[0.12] data-[complete]:bg-fore data-[done]:bg-fore"
              />
            </Steps.Item>
          );
        })}
      </Steps.List>
      <p className="mt-2 text-fs-12 text-quiet">
        Step {step + 1} of {STEPS.length}
      </p>
    </Steps.Root>
  );
}

/* --------------------------------------------------------------- fields */

/** One field: a card with its label (and a line under it) above the control. */
function Field({ label, hint, labelId, children, flush }: { label: string; hint?: ReactNode; labelId?: string; children: ReactNode; flush?: boolean }) {
  return (
    <section aria-labelledby={labelId} className={`${CARD} ${flush ? "pt-4" : "p-4"}`}>
      <div className={flush ? "px-4" : undefined}>
        <h2 id={labelId} className="text-fs-14 font-medium leading-fs-20 text-fore">
          {label}
        </h2>
        {hint ? <p className="mt-0.5 text-fs-13 leading-fs-19 text-quiet">{hint}</p> : null}
      </div>
      <div className={flush ? "mt-2" : "mt-3"}>{children}</div>
    </section>
  );
}

/** Pill chips: one choice (radio) or several (an array value: each chip a toggle, and the last one on stays on). */
function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: Option<T>[]; value: T | T[]; onChange: (v: T | T[]) => void }) {
  const multi = Array.isArray(value);
  const chosen: T[] = Array.isArray(value) ? value : [value];
  const on = (v: T) => chosen.includes(v);
  return (
    <div role={multi ? "group" : "radiogroup"} aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = on(o.value);
        return (
          <button
            key={o.value}
            type="button"
            role={multi ? "checkbox" : "radio"}
            aria-checked={active}
            onClick={() => {
              if (!multi) return onChange(o.value);
              // At least one stays chosen.
              if (active && chosen.length === 1) return;
              onChange(active ? chosen.filter((v) => v !== o.value) : options.map((x) => x.value).filter((v) => v === o.value || chosen.includes(v)));
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-fs-13 font-medium transition-colors ${FOCUS} ${
              active ? "border-fore bg-fore text-surface" : "border-line/[0.12] bg-surface text-fore-3 hover:border-line/[0.2] hover:text-fore dark:bg-raised"
            }`}
          >
            {active && multi ? <Check width={13} height={13} strokeWidth={2.5} aria-hidden /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Rows with a radio dot, for a choice that needs a line under each option. */
function ChoiceRows<T extends string>({ label, options, value, onChange }: { label: string; options: (Option<T> & { example?: string })[]; value: T; onChange: (v: T) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: ReactKeyboardEvent, i: number) => {
    const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const n = (i + delta + options.length) % options.length;
    onChange(options[n]!.value);
    refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="pb-1.5">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={`flex w-full items-start gap-3 px-4 py-2 text-left transition-colors last:rounded-b-xl hover:bg-line/[0.025] ${FOCUS} focus-visible:ring-inset`}
          >
            <span aria-hidden className={`mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${on ? "border-fore" : "border-line/[0.25]"}`}>
              {on ? <span className="h-2 w-2 rounded-full bg-fore" /> : null}
            </span>
            <span className="min-w-0">
              <span className={`block text-fs-14 leading-fs-20 ${on ? "font-medium text-fore" : "text-fore-3"}`}>{o.label}</span>
              {o.example ? <span className="mt-0.5 block text-fs-13 leading-fs-19 text-quiet">{o.example}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A setting row inside a flush card: label at the left, control at the right. */
function Row({ label, description, labelId, children }: { label: string; description?: string; labelId: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-6 px-4 py-2">
      <div className="min-w-0">
        <div id={labelId} className="text-fs-14 leading-fs-20 text-fore">
          {label}
        </div>
        {description ? <div className="text-fs-13 leading-fs-19 text-quiet">{description}</div> : null}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

/** Every quarter hour of the day, "00:00" to "23:45". */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

/**
 * A 24 hour time picker ("16:30") in the app's field style: a select over the
 * quarter hours (a native time input would show "04:30 PM" in US English
 * browsers), plus the current value when it falls between them.
 */
function TimeInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const times = QUARTERS.includes(value) ? QUARTERS : [...QUARTERS, value].sort();
  return (
    <span className="relative inline-flex">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-9 cursor-pointer appearance-none rounded-lg border border-line/[0.1] bg-surface pl-3 pr-8 text-fs-14 tabular-nums text-fore transition-colors hover:border-line/[0.18] dark:bg-raised ${FOCUS}`}
      >
        {times.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <ChevronDown width={14} height={14} strokeWidth={1.75} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-fore-3" aria-hidden />
    </span>
  );
}

/* ---------------------------------------------------------------- steps */

/** The broker behind an account: Falcon Paper, a listed broker by its institution's name, or none (a screenshot or CSV without one). */
export function brokerOf(a: PortfolioAccount): Broker | null {
  if (a.source === "paper") return FALCON_PAPER;
  const inst = a.institution?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!inst) return null;
  return BROKERS.find((b) => {
    const n = b.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return inst.includes(n) || n.includes(inst);
  }) ?? null;
}

/** A loaded account as a card: the broker's icon (Integrations' tile), its name and detail, and a check that it is in. */
function AccountCard({ account: a }: { account: PortfolioAccount }) {
  const broker = brokerOf(a);
  const name = a.name ?? a.institution ?? "Account";
  const detail = [a.name ? (broker?.name ?? a.institution) : null, a.numberLast4 ? `••${a.numberLast4}` : null].filter(Boolean).join(" ");
  return (
    <div className={`${CARD} flex items-center gap-3 p-3`}>
      {broker ? (
        <BrokerTile broker={broker} />
      ) : (
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-line/[0.08] bg-line/[0.04] text-fore-3">
          <Wallet width={18} height={18} strokeWidth={1.75} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-fs-14 font-medium leading-fs-20 text-fore">{name}</span>
        {detail ? <span className="block truncate text-fs-13 leading-fs-19 text-quiet">{detail}</span> : null}
      </span>
      <span role="img" aria-label="Loaded" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-fore text-surface">
        <Check width={12} height={12} strokeWidth={3} aria-hidden />
      </span>
    </div>
  );
}

function PortfolioStep({
  accounts,
  loading,
  included,
  onIncluded,
  watch,
  onWatch,
  onConnect,
}: {
  accounts: PortfolioAccount[];
  loading: boolean;
  included: string[];
  onIncluded: (ids: string[]) => void;
  watch: string[];
  onWatch: (tickers: string[]) => void;
  onConnect: () => void;
}) {
  const ids = useId();
  return (
    <>
      {accounts.length ? (
        <ul aria-label="Your portfolio" className="space-y-3">
          {accounts.map((a) => (
            <li key={a.id}>
              <AccountCard account={a} />
            </li>
          ))}
        </ul>
      ) : (
        <div className={`${CARD} p-4`}>
          {loading ? (
            <p className="text-fs-13.5 leading-fs-20 text-quiet">Loading your portfolio</p>
          ) : (
            <p className="text-fs-13.5 leading-fs-20 text-quiet">
              No portfolio connected yet.{" "}
              <button type="button" onClick={onConnect} className={LINK}>
                Connect a brokerage
              </button>
            </p>
          )}
        </div>
      )}
      <Field label="Also watch" hint="Stocks you don't own but want to follow. Optional." labelId={`${ids}-watch`}>
        <StockSearch hotkey={false} placeholder="Add a ticker" label="Add a stock to watch" onPick={(r) => onWatch(watch.includes(r.ticker) ? watch : [...watch, r.ticker])} />
        {watch.length ? (
          <ul aria-label="Watching" className="mt-3 flex flex-wrap gap-2">
            {watch.map((t) => (
              <li key={t} className="inline-flex h-7 items-center gap-1 rounded-full bg-line/[0.06] pl-3 pr-1 text-fs-13 font-medium text-fore">
                {t}
                <button
                  type="button"
                  aria-label={`Remove ${t}`}
                  onClick={() => onWatch(watch.filter((x) => x !== t))}
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-quiet transition-colors hover:bg-line/[0.08] hover:text-fore ${FOCUS}`}
                >
                  <X width={12} height={12} strokeWidth={2} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Field>
    </>
  );
}

type SetDraft = (patch: Partial<Draft>) => void;

function InvestStep({ draft, currency, set }: { draft: Draft; currency: Currency; set: SetDraft }) {
  return (
    <>
      <Field label="How long do you usually hold a stock?" flush>
        <ChoiceRows label="How long do you usually hold a stock?" options={HOLDING} value={draft.holding} onChange={(holding) => set({ holding })} />
      </Field>
      <Field label="What do you trade?">
        <Chips label="What do you trade?" options={INSTRUMENTS} value={draft.instruments} onChange={(v) => set({ instruments: v as Instrument[] })} />
      </Field>
      <Field label="Compare my returns to">
        <Chips label="Compare my returns to" options={BENCHMARKS} value={draft.benchmark} onChange={(v) => set({ benchmark: v as Benchmark })} />
      </Field>
      <Field label="Show my returns in">
        <TextSegmented label="Show my returns in" value={currency} options={CURRENCIES} onChange={(c) => set({ currency: c })} />
      </Field>
    </>
  );
}

function WatchStep({ draft, set }: { draft: Draft; set: SetDraft }) {
  const ids = useId();
  return (
    <>
      <Field label="Topics" hint="Stories on these reach you. The rest stay in the feed." flush>
        {TOPICS.map((t) => (
          <Row key={t.value} label={t.label} labelId={`${ids}-${t.value}`}>
            <Toggle
              labelledBy={`${ids}-${t.value}`}
              checked={draft.topics.includes(t.value)}
              onChange={(on) => set({ topics: TOPICS.map((x) => x.value).filter((v) => (v === t.value ? on : draft.topics.includes(v))) })}
            />
          </Row>
        ))}
      </Field>
      <section className={CARD}>
        <div className="flex items-center justify-between gap-6 p-4">
          <div className="min-w-0">
            <h2 id={`${ids}-explain`} className="text-fs-14 font-medium leading-fs-20 text-fore">
              Explain finance terms
            </h2>
            <p className="mt-0.5 text-fs-13 leading-fs-19 text-quiet">A short definition the first time a term like EPS or short interest comes up.</p>
          </div>
          <Toggle labelledBy={`${ids}-explain`} checked={draft.explainTerms} onChange={(explainTerms) => set({ explainTerms })} />
        </div>
      </section>
    </>
  );
}

function NotesStep({ draft, set }: { draft: Draft; set: SetDraft }) {
  const zone = browserZone();
  return (
    <>
      <Field label="Morning note at" hint={`One hour before the US open is ${morningNoteDefault(zone)} in your time zone (${zone.replace(/_/g, " ")}).`}>
        <TimeInput label="Morning note at" value={draft.morningNote} onChange={(morningNote) => set({ morningNote })} />
      </Field>
      <Field label="Send it to">
        <Chips label="Send it to" options={CHANNELS} value={draft.channels} onChange={(v) => set({ channels: v as Channel[] })} />
      </Field>
      <Field label="Alert me" flush>
        <ChoiceRows label="Alert me" options={ALERTS} value={draft.alerts} onChange={(alerts) => set({ alerts })} />
      </Field>
      <Field label="Quiet hours" hint="Critical alerts during quiet hours arrive together in the morning.">
        <div className="flex flex-wrap items-center gap-2 text-fs-14 text-quiet">
          <span>From</span>
          <TimeInput label="Quiet hours from" value={draft.quietFrom} onChange={(quietFrom) => set({ quietFrom })} />
          <span>to</span>
          <TimeInput label="Quiet hours to" value={draft.quietTo} onChange={(quietTo) => set({ quietTo })} />
        </div>
      </Field>
      <Field label="Language and length">
        <div className="flex flex-wrap items-center gap-3">
          <TextSegmented label="Language" value={draft.language} options={LANGUAGES} onChange={(language) => set({ language })} />
          <TextSegmented label="Length" value={draft.length} options={LENGTHS} onChange={(length) => set({ length })} />
        </div>
      </Field>
    </>
  );
}

const labelOf = <T extends string>(options: Option<T>[], v: T) => options.find((o) => o.value === v)?.label ?? v;
const labelsOf = <T extends string>(options: Option<T>[], vs: T[]) => options.filter((o) => vs.includes(o.value)).map((o) => o.label).join(", ");

function ReviewStep({ draft, currency, accounts, included, onEdit }: { draft: Draft; currency: Currency; accounts: PortfolioAccount[]; included: string[]; onEdit: (step: number) => void }) {
  const accountText = !accounts.length
    ? "None connected"
    : included.length === accounts.length
      ? accounts.length === 1
        ? "Your account"
        : `All ${accounts.length} accounts`
      : included.length
        ? accounts
            .filter((a) => included.includes(a.id))
            .map((a) => `${a.name ?? a.institution ?? "Account"}${a.numberLast4 ? ` ••${a.numberLast4}` : ""}`)
            .join(", ")
        : "None";
  const topics = draft.topics.length === TOPICS.length ? "All topics" : draft.topics.length ? labelsOf(TOPICS, draft.topics) : "None";
  const groups: { step: number; rows: [string, string][] }[] = [
    {
      step: 0,
      rows: [
        ["Accounts", accountText],
        ["Also watch", draft.watch.length ? draft.watch.join(", ") : "None"],
      ],
    },
    {
      step: 1,
      rows: [
        ["Hold a stock for", labelOf(HOLDING, draft.holding)],
        ["Trade", labelsOf(INSTRUMENTS, draft.instruments)],
        ["Compare returns to", labelOf(BENCHMARKS, draft.benchmark)],
        ["Show returns in", currency],
      ],
    },
    {
      step: 2,
      rows: [
        ["Topics", topics],
        ["Explain finance terms", draft.explainTerms ? "On" : "Off"],
      ],
    },
    {
      step: 3,
      rows: [
        ["Morning note at", draft.morningNote],
        ["Send it to", labelsOf(CHANNELS, draft.channels)],
        ["Alert me", labelOf(ALERTS, draft.alerts)],
        ["Quiet hours", `${draft.quietFrom} to ${draft.quietTo}`],
        ["Language and length", `${labelOf(LANGUAGES, draft.language)}, ${labelOf(LENGTHS, draft.length)}`],
      ],
    },
  ];
  return (
    <>
      {groups.map((g) => (
        <section key={g.step} aria-label={STEPS[g.step]!.title} className={`${CARD} pt-3`}>
          <h2 className="px-4 pb-2 text-fs-12 font-medium uppercase tracking-[0.04em] text-quiet">{STEPS[g.step]!.title}</h2>
          <dl>
            {g.rows.map(([k, v]) => (
              <div key={k} className="flex items-baseline gap-4 px-4 py-2">
                <dt className="w-[42%] shrink-0 text-fs-13.5 leading-fs-20 text-quiet">{k}</dt>
                <dd className="min-w-0 flex-1 text-fs-14 leading-fs-20 text-fore">{v}</dd>
                <dd className="shrink-0">
                  <button type="button" onClick={() => onEdit(g.step)} aria-label={`Edit ${k.toLowerCase()}`} className={LINK}>
                    Edit
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}
