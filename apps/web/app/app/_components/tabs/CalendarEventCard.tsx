"use client";

import { Popover } from "@base-ui/react/popover";
import { ArrowUpRight, X } from "lucide-react";
import { getEventSwatchClasses } from "@/components/ui/shadcn-studio-event-calendar-01";
import type { MarketEvent } from "@/lib/calendar/client";
import { CALENDAR_LAYERS } from "./calendar-layers";
import { STATUS_TEXT, detailLines, expectedMove, localTimeText } from "./calendar-format";

/** Something the card sits next to: the clicked event, kept by its last place if the grid redraws it away. */
export type CardAnchor = { getBoundingClientRect: () => DOMRect };

const LAYER = new Map(CALENDAR_LAYERS.map((l) => [l.type, l]));

const DATE = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Tue, Dec 1, 2026" for a New York date. */
function dateText(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  return DATE.format(new Date(Date.UTC(y, m - 1, d)));
}

function timeText(e: MarketEvent): string | null {
  const when = typeof e.details.when === "string" ? e.details.when : null;
  if (e.type === "earnings" && e.timeLabel && when) return `${e.timeLabel}, ${when}`;
  const local = localTimeText(e);
  return e.timeLabel && local ? `${e.timeLabel} (${local} your time)` : e.timeLabel;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line/[0.08] py-2">
      <span className="text-fs-12.5 text-quiet">{label}</span>
      <span className="min-w-0 text-right text-fs-13 font-medium tabular-nums text-fore">{children}</span>
    </div>
  );
}

/**
 * The detail card of a calendar event: what it is, when, how sure the date
 * is, describeEvent's details, the expected move for earnings, and the
 * source. The ticker opens its ticker page.
 */
export function CalendarEventCard({
  event,
  anchor,
  onClose,
  onOpenTicker,
}: {
  event: MarketEvent | null;
  anchor: CardAnchor | null;
  onClose: () => void;
  onOpenTicker: (ticker: string) => void;
}) {
  const layer = event ? LAYER.get(event.type) : undefined;
  const em = event ? expectedMove(event) : null;
  const lines = event ? detailLines(event) : [];
  const time = event ? timeText(event) : null;
  const safeUrl = event?.sourceUrl && /^https?:\/\//.test(event.sourceUrl) ? event.sourceUrl : null;

  return (
    <Popover.Root open={!!event && !!anchor} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="right" align="start" sideOffset={8} collisionPadding={12} className="isolate z-50">
          <Popover.Popup
            aria-label={event?.title ?? "Event"}
            className="w-[300px] max-w-[calc(100vw-24px)] rounded-2xl border border-line/[0.08] bg-raised px-4 pb-3 pt-3.5 text-fore shadow-[0_1px_2px_rgba(0,0,0,0.05),0_8px_24px_-6px_rgba(0,0,0,0.10)] outline-none"
          >
            {event ? (
              <>
                <div className="flex items-start justify-between gap-3 pb-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-fs-12 text-quiet">
                      <span className={`size-2.5 shrink-0 rounded-[3px] border ${getEventSwatchClasses(layer?.color)}`} aria-hidden />
                      {layer?.label ?? event.type}
                    </p>
                    <Popover.Title className="mt-1 text-fs-14 font-semibold leading-fs-20 text-fore">{event.title}</Popover.Title>
                    {event.ticker ? (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenTicker(event.ticker!);
                          onClose();
                        }}
                        className="mt-1.5 inline-flex h-6 items-center rounded-md border border-line/[0.12] px-2 text-fs-12 font-medium tabular-nums text-fore outline-none transition-colors hover:bg-line/[0.06] focus-visible:ring-2 focus-visible:ring-line/25"
                        aria-label={`Open ${event.ticker}`}
                      >
                        {event.ticker}
                      </button>
                    ) : null}
                  </div>
                  <Popover.Close
                    aria-label="Close"
                    className="-mr-1.5 -mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-quiet outline-none transition-colors hover:bg-line/[0.06] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/25"
                  >
                    <X width={14} height={14} strokeWidth={1.9} aria-hidden />
                  </Popover.Close>
                </div>
                <Row label="Date">{dateText(event.date)}</Row>
                {time ? <Row label="Time">{time}</Row> : null}
                <Row label="Status">{STATUS_TEXT[event.status] ?? event.status}</Row>
                {em ? (
                  <>
                    <div className="flex items-baseline justify-between gap-4 border-t border-line/[0.08] py-2">
                      <span className="text-fs-12.5 text-quiet">Expected move</span>
                      <span className="text-fs-19 font-semibold leading-fs-24 tracking-[-0.01em] tabular-nums text-fore">{em.expected}</span>
                    </div>
                    {em.likely ? <Row label="Likely range">{em.likely}</Row> : null}
                    {em.market ? <Row label="Market expects">{em.market}</Row> : null}
                  </>
                ) : null}
                {lines.length ? (
                  <ul className="flex flex-col gap-1 border-t border-line/[0.08] py-2.5 text-fs-12.5 leading-fs-18 text-fore-2">
                    {lines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                ) : null}
                {em ? (
                  <p className="pb-1 text-fs-10.5 leading-fs-15 text-faint">
                    A statistical estimate of the move&apos;s size, not its direction.{em.asOf ? ` ${em.asOf}.` : ""}
                  </p>
                ) : null}
                <div className="border-t border-line/[0.08] pt-2.5 text-fs-11.5 leading-fs-16 text-faint">
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-start gap-1 rounded text-quiet underline decoration-line/30 underline-offset-2 outline-none hover:text-fore hover:decoration-line/60 focus-visible:ring-2 focus-visible:ring-line/25"
                    >
                      <span>{event.source}</span>
                      <ArrowUpRight width={12} height={12} strokeWidth={1.75} className="mt-[2px] shrink-0" aria-hidden />
                    </a>
                  ) : (
                    <span>{event.source}</span>
                  )}
                </div>
              </>
            ) : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
