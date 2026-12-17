"use client";

import { useContext, useMemo, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import {
  SIGNAL_LABEL,
  STRENGTH,
  cardExplain,
  cardOptions,
  cardPricedIn,
  cardStrength,
  relationPhrase as plainRelation,
  shortCompany,
  type CardExplain,
  type CardStrength,
  type Direction,
  type RippleCard,
  type RippleHit,
} from "@falcon/ripple";
import { touchesPortfolio } from "@/lib/workspace/feed";
import { OptionsChip } from "./OptionsBlock";
import { WorkspaceContext, useWorkspace } from "./context";
import { DOWN, ExternalAnchor, MONO, NEUTRAL, PricedInTag, SERIF, UP, formatDate, timeAgo } from "./parts";

/*
 * How a Sighting reads, in plain words. Every surface (list cards, the
 * detail tab, the phone layout, the guide) takes its copy from
 * @falcon/ripple `cardExplain` so the same card says the same thing
 * everywhere.
 */

/** The card in plain words, memoized per card. */
export function useExplain(card: RippleCard): CardExplain {
  return useMemo(() => cardExplain(card), [card]);
}

/* ---------------------------------------------------------------- badges */

const STRENGTH_CLASS: Record<CardStrength["level"], string> = {
  measured: "border-fore bg-fore text-paper",
  research: "border-transparent bg-line/[0.07] text-fore",
  watching: "border-line/[0.14] bg-transparent text-quiet-2",
};

/** "Backed by research" and friends; its title says what the level means. */
export function StrengthBadge({ strength, className = "" }: { strength: CardStrength; className?: string }) {
  return (
    <span
      className={`inline-flex h-[20px] shrink-0 items-center whitespace-nowrap rounded-full border px-2 text-fs-11 leading-none ${STRENGTH_CLASS[strength.level]} ${className}`}
      title={strength.detail}
    >
      {strength.label}
    </span>
  );
}

/** Up / down / unclear as a plain word for one company. */
export const DIRECTION_WORD: Record<Direction, string> = { up: "Positive", down: "Risk", unclear: "Unclear" };

const DIRECTION_SIGNAL: Record<Direction, string> = {
  up: SIGNAL_LABEL.positive,
  down: SIGNAL_LABEL.negative,
  unclear: SIGNAL_LABEL.unclear,
};

function directionTone(direction: Direction): { color: string; tint: string } {
  if (direction === "up") return { color: UP, tint: "rgb(var(--f-up) / var(--f-tint))" };
  if (direction === "down") return { color: DOWN, tint: "rgb(var(--f-down) / var(--f-tint))" };
  return { color: NEUTRAL, tint: "rgb(var(--f-line) / 0.045)" };
}

function DirectionIcon({ direction, size = 13 }: { direction: Direction; size?: number }) {
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;
  return <Icon width={size} height={size} strokeWidth={2} aria-hidden className="shrink-0" />;
}

/** "Positive" in green with its arrow; "Risk" in red; "Unclear" in grey. */
export function DirectionWord({ direction }: { direction: Direction }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-fs-12.5" style={{ color: directionTone(direction).color }}>
      <DirectionIcon direction={direction} />
      {DIRECTION_WORD[direction]}
    </span>
  );
}

/** Whether every hit is the event company itself (an own-company event). */
export function isSelfOnly(card: RippleCard): boolean {
  return card.hits.length > 0 && card.hits.every((h) => h.relation === "self" || h.ticker === card.event.ticker);
}

/** Opens a ticker's tab when the workspace is interactive; a plain span on the phone layout. */
function TickerAction({
  ticker,
  interactive,
  className,
  style,
  title,
  children,
}: {
  ticker: string;
  interactive: boolean;
  className: string;
  style?: React.CSSProperties;
  title?: string;
  children: ReactNode;
}) {
  // Optional: the guide renders example pills outside any card.
  const openTicker = useContext(WorkspaceContext)?.openTicker;
  if (!interactive || !openTicker) {
    return (
      <span className={className} style={style} title={title}>
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openTicker(ticker);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className={`${className} outline-none focus-visible:ring-2 focus-visible:ring-line/20`}
      style={style}
      title={title}
    >
      {children}
    </button>
  );
}

/** "↑ Positive signal for KGS": the one pill an own-company card shows. */
export function SignalPill({ hit, interactive = true }: { hit: Pick<RippleHit, "ticker" | "direction" | "companyName">; interactive?: boolean }) {
  const tone = directionTone(hit.direction);
  return (
    <TickerAction
      ticker={hit.ticker}
      interactive={interactive}
      className="inline-flex h-[26px] max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-fs-12.5 leading-none"
      style={{ color: tone.color, background: tone.tint }}
      title={`${DIRECTION_SIGNAL[hit.direction]} for ${shortCompany(hit.companyName)}`}
    >
      <DirectionIcon direction={hit.direction} />
      <span>
        {DIRECTION_SIGNAL[hit.direction]} for{" "}
        <span style={{ fontFamily: MONO }} className="text-fs-12">
          {hit.ticker}
        </span>
      </span>
    </TickerAction>
  );
}

/** A linked company as a small chip: ticker and the way the news points for it. */
export function HitChip({ hit, interactive = true, mine = false }: { hit: RippleHit; interactive?: boolean; mine?: boolean }) {
  const tone = directionTone(hit.direction);
  return (
    <TickerAction
      ticker={hit.ticker}
      interactive={interactive}
      className={`inline-flex h-[24px] items-center gap-1 rounded-md border px-1.5 text-fs-11.5 leading-none text-fore transition-colors ${
        mine ? "border-line/25 bg-line/[0.04]" : "border-line/10 hover:border-line/30"
      }`}
      title={`${shortCompany(hit.companyName)}: ${DIRECTION_WORD[hit.direction].toLowerCase()}${mine ? ", in your portfolio" : ""}`}
    >
      <span style={{ fontFamily: MONO }}>{hit.ticker}</span>
      <span style={{ color: tone.color }}>
        <DirectionIcon direction={hit.direction} size={12} />
      </span>
      <span className="sr-only">{DIRECTION_WORD[hit.direction]}</span>
    </TickerAction>
  );
}

/** The companies a card reaches: one pill for an own-company card, else chips. */
export function AffectedCompanies({
  card,
  highlight,
  maxHits = 4,
  interactive = true,
}: {
  card: RippleCard;
  highlight?: Set<string>;
  maxHits?: number;
  interactive?: boolean;
}) {
  if (!card.hits.length) return null;
  if (isSelfOnly(card)) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {card.hits.map((h) => (
          <SignalPill key={h.ticker} hit={h} interactive={interactive} />
        ))}
      </div>
    );
  }
  const hits = highlight ? [...card.hits].sort((a, b) => Number(highlight.has(b.ticker)) - Number(highlight.has(a.ticker))) : card.hits;
  const shown = hits.slice(0, maxHits);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-0.5 text-fs-12 text-faint">Affects</span>
      {shown.map((h) => (
        <HitChip key={h.ticker} hit={h} interactive={interactive} mine={highlight?.has(h.ticker)} />
      ))}
      {hits.length > shown.length ? <span className="text-fs-12 text-faint">+{hits.length - shown.length} more</span> : null}
    </div>
  );
}

/** "Insider buying   FUN   3d ago": kicker, ticker and age, spaced apart. */
export function CardKicker({ card, ex, className = "" }: { card: RippleCard; ex: CardExplain; className?: string }) {
  return (
    <span className={`flex min-w-0 items-center gap-2.5 text-fs-11 text-fore/50 ${className}`} style={{ fontFamily: MONO }}>
      <span className="truncate uppercase tracking-[0.12em]">{ex.kicker}</span>
      <span className="shrink-0 whitespace-nowrap text-fs-11.5 text-fore">{card.event.ticker}</span>
      <span className="whitespace-nowrap">{timeAgo(card.event.occurredAt)}</span>
    </span>
  );
}

/* ------------------------------------------------------------- list card */

/** The inside of a list card; shared by the workspace card and the phone layout. */
export function SightingCardBody({
  card,
  highlight,
  maxHits = 4,
  interactive = true,
  footer,
}: {
  card: RippleCard;
  highlight?: Set<string>;
  maxHits?: number;
  interactive?: boolean;
  footer?: ReactNode;
}) {
  const ex = useExplain(card);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <CardKicker card={card} ex={ex} />
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {cardPricedIn(card) ? <PricedInTag since={card.hits.find((h) => h.pricedIn)?.sinceEvent} /> : null}
          <OptionsChip options={cardOptions(card)} />
          <StrengthBadge strength={ex.strength} />
        </span>
      </div>
      <h3 className="mt-2 text-fs-15.5 leading-fs-23 text-fore" style={{ fontFamily: SERIF }}>
        {ex.title}
      </h3>
      <p className="mt-1 text-fs-13 leading-fs-19 text-quiet">{ex.whyShort}</p>
      <MergedNote card={card} />
      <div className="mt-3">
        <AffectedCompanies card={card} highlight={highlight} maxHits={maxHits} interactive={interactive} />
      </div>
      {ex.pastShort || footer ? (
        <div className="mt-2.5 flex items-end gap-3">
          {ex.pastShort ? <p className="min-w-0 flex-1 text-fs-12 leading-fs-17 text-faint">{ex.pastShort}</p> : <span className="flex-1" />}
          {footer}
        </div>
      ) : null}
    </>
  );
}

/** Other readings of the same filing folded into this card (@falcon/ripple mergeEventCards), in one plain line. */
export function MergedNote({ card, className = "mt-1" }: { card: RippleCard; className?: string }) {
  const events = card.merged?.events ?? [];
  if (!events.length) return null;
  return (
    <span className={`${className} block text-fs-12 leading-fs-17 text-faint`} title={events.map((e) => e.headline).join("\n")}>
      Same filing, also: {events.map((e) => e.label).join(", ")}
    </span>
  );
}

/** A Sightings list card in plain words. Opens its tab on click. */
export function SightingCard({ card, highlight, maxHits = 4 }: { card: RippleCard; highlight?: Set<string>; maxHits?: number }) {
  const { openSighting } = useWorkspace();
  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => openSighting(card.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openSighting(card.id);
        }
      }}
      className="group cursor-pointer rounded-lg border border-line/[0.08] bg-surface px-4 py-3.5 outline-none transition-colors hover:border-line/20 focus-visible:border-line/40"
    >
      <SightingCardBody
        card={card}
        highlight={highlight}
        maxHits={maxHits}
      />
    </article>
  );
}

/* ------------------------------------------------------- the four answers */

export const ANSWER_HEADINGS = ["What happened", "Why it matters", "After similar events", "Keep in mind"] as const;

/** The four answers every card gives, each under a plain heading. */
export function ExplainSections({ ex, columns = 1 }: { ex: CardExplain; columns?: 1 | 2 }) {
  const bodies = [ex.what, ex.why, ex.past, ex.caution];
  return (
    <div className={`grid grid-cols-1 gap-x-8 gap-y-5 ${columns === 2 ? "xl:grid-cols-2" : ""}`}>
      {ANSWER_HEADINGS.map((heading, i) => (
        <section key={heading}>
          <h2 className="text-fs-13 font-medium text-fore">{heading}</h2>
          <p className="mt-1.5 text-fs-14 leading-fs-22 text-fore-4">{bodies[i]}</p>
        </section>
      ))}
    </div>
  );
}

/** The filing behind the event, other filings it uses, and the paper for research-backed cards. */
export function SightingSources({ card, ex }: { card: RippleCard; ex: CardExplain }) {
  const { event } = card;
  const filings = [event.source, ...(event.sources ?? [])].filter((s, i, all) => s.url && all.findIndex((x) => x.url === s.url) === i);
  const doc = ex.strength.level === "watching" ? undefined : card.hits.find((h) => h.documentedBy)?.documentedBy;
  if (!filings.length && !doc) return null;
  return (
    <ul className="flex flex-col gap-2 text-fs-13 leading-fs-19">
      {filings.slice(0, 6).map((s, i) => (
        <li key={s.url} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="w-[86px] shrink-0 text-fs-12 text-faint">{i === 0 ? (s.publisher === "SEC EDGAR" ? "SEC filing" : "Source") : "Also used"}</span>
          <ExternalAnchor href={s.url}>{s.title || "Filing"}</ExternalAnchor>
          {s.publishedAt ? <span className="text-fs-12 text-faint">{formatDate(s.publishedAt)}</span> : null}
        </li>
      ))}
      {filings.length > 6 ? <li className="pl-[94px] text-fs-12 text-faint">{filings.length - 6} more filings</li> : null}
      {doc?.citation ? (
        <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="w-[86px] shrink-0 text-fs-12 text-faint">Research</span>
          <ExternalAnchor href={doc.url}>{doc.citation}</ExternalAnchor>
          {doc.period ? <span className="text-fs-12 text-faint">data from {doc.period}</span> : null}
        </li>
      ) : null}
    </ul>
  );
}

/** How a hit is linked, in plain words: "a customer of TSMC", or nothing for the company itself. */
export function hitLinkText(hit: RippleHit, card: RippleCard): string | null {
  if (hit.relation === "self" || hit.ticker === card.event.ticker) return null;
  const from = hit.degree === 2 && hit.via ? hit.via : shortCompany(card.event.companyName);
  const phrase = plainRelation(hit.relation, from);
  return hit.degree === 2 && hit.via ? `${phrase}, which is linked to ${shortCompany(card.event.companyName)}` : phrase;
}

/* --------------------------------------------------------- Today sentence */

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * "15 new Sightings today. 0 touch your portfolio, 15 are backed by research."
 * Counts by evidence level (cardStrength) and by portfolio membership.
 */
export function todaySentence(cards: readonly RippleCard[], portfolio: Set<string>): string {
  if (!cards.length) return "No new Sightings today.";
  let measured = 0;
  let research = 0;
  let mine = 0;
  for (const c of cards) {
    const level = cardStrength(c).level;
    if (level === "measured") measured++;
    else if (level === "research") research++;
    if (touchesPortfolio(c, portfolio)) mine++;
  }
  const verb = (n: number) => (n === 1 ? "is" : "are");
  let evidence: string;
  if (measured && research) evidence = `${measured} ${verb(measured)} measured by Falcon and ${research} ${verb(research)} backed by research`;
  else if (measured) evidence = `${measured} ${verb(measured)} measured by Falcon`;
  else if (research) evidence = `${research} ${verb(research)} backed by research`;
  else evidence = "none has evidence behind it yet";
  const first = `${count(cards.length, "new Sighting", "new Sightings")} today.`;
  if (!portfolio.size) {
    return `${first} ${evidence.charAt(0).toUpperCase()}${evidence.slice(1)}. Bring your portfolio to see which touch your holdings.`;
  }
  return `${first} ${mine} ${mine === 1 ? "touches" : "touch"} your portfolio, ${evidence}.`;
}
