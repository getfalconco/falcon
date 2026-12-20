"use client";

import { useMemo } from "react";
import { WEEK_FIXTURE } from "@/lib/markets/fixture";
import { MARKETS_DEMO } from "@/lib/features";
import type { CalendarResponse } from "@/lib/calendar/client";
import { etToLocal, sessionRows, sortRows, weekRows } from "@/lib/markets/week";

/** "21:00" or "9:00 PM": the viewer's own clock and style. */
const localTime = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
import { Card, CardTitle, DemoTag, FOCUS } from "./parts";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * This week's US earnings and macro releases (GET /api/calendar), NYSE
 * holidays and early closes, the member's earnings marked "Yours". When the
 * calendar store cannot be read (local dev without DATABASE_URL), sample rows
 * stand in with MARKETS_DEMO on, marked Demo; holidays stay real. The page
 * reads the calendar (the alert card uses it too) and passes it in.
 */
export function ThisWeek({ held, days, cal }: { held: ReadonlySet<string>; days: string[]; cal: { data: CalendarResponse | null; failed: boolean } }) {
  const { data, failed } = cal;
  // The store is out of reach when the route says so; its live fallback alone has only a few names.
  const partial = failed || (data !== null && data.notes.some((n) => /DATABASE_URL is not set/.test(n)));
  const demo = partial && MARKETS_DEMO;
  const rows = useMemo(() => {
    if (demo) {
      const inWeek = WEEK_FIXTURE.filter((r) => days.includes(r.date));
      return sortRows([...sessionRows(days), ...(inWeek.length ? inWeek : WEEK_FIXTURE)]);
    }
    if (failed) return sessionRows(days);
    return data ? weekRows(data.events, days, held) : null;
  }, [data, days, demo, failed, held]);

  return (
    <Card label="This week" className="flex-[1_1_300px]">
      <CardTitle right={demo ? <DemoTag title="The calendar store is not reachable here; earnings and releases are samples. Holidays are real." /> : <span>US</span>}>This week</CardTitle>
      {partial && !demo ? <p className="mt-1 text-fs-11 text-quiet">Part of the calendar is unavailable right now.</p> : null}
      {rows === null ? (
        <p className="mt-3 text-fs-13 text-quiet">Loading the calendar…</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-fs-13 text-quiet">Nothing scheduled this week.</p>
      ) : (
        <ul className="mt-2 text-fs-13">
          {rows.map((r, i) => {
            const yours = r.kind === "earnings" && r.tickers.some((t) => held.has(t));
            const dow = DOW[new Date(`${r.date}T12:00:00Z`).getUTCDay()];
            const body = (
              <>
                {r.kind === "earnings" ? (
                  <>
                    {r.text}:{" "}
                    {r.tickers.map((t, n) => (
                      <span key={t}>
                        {n ? ", " : ""}
                        <b className="font-semibold text-fore">{t}</b>
                      </span>
                    ))}
                  </>
                ) : (
                  etToLocal(r.date, r.text, localTime)
                )}
                {r.time ? <span className="text-quiet"> · {etToLocal(r.date, r.time, localTime)}</span> : null}
              </>
            );
            return (
              <li key={r.id} className={`flex gap-3 py-2.5 ${i < rows.length - 1 ? "border-b border-line/[0.06]" : ""}`}>
                <span className="w-10 shrink-0 text-quiet">{dow}</span>
                <span className={`min-w-0 flex-1 ${r.kind === "closed" ? "text-quiet" : "text-fore-4"}`}>
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noreferrer noopener" className={`rounded hover:underline ${FOCUS}`}>
                      {body}
                    </a>
                  ) : (
                    body
                  )}
                </span>
                {yours ? (
                  <span className="shrink-0 text-fs-11 font-semibold text-iris">Yours</span>
                ) : r.high ? (
                  <span className="shrink-0 text-fs-11 font-semibold text-caution">High impact</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
