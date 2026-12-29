"use client";

import { fullDate, fullTime } from "../portfolio";
import { Average } from "./BoxCard";
import { Fact, TOO_FEW, Tinted, corrected, dayOf, judged, plural, signalsOf, verdictOf } from "./Numbers";
import type { DataState } from "./data";
import type { Run } from "./evidence";
import { firstNewDay } from "./follow";
import type { ActionBox, Flow, Period } from "./model";
import { timeNow } from "./runs";
import styles from "./workflows.module.css";

/** When the data of the first new day should be here, where that is known. */
const expected = (since: string, data: DataState | null) => (data?.next && data.next.day === firstNewDay(since) ? data.next.by : null);

type Props = { period: Period; run: Run | null; flow: Flow; data: DataState | null };

const waitingOf = (run: Run, flow: Flow) => flow.boxes.reduce((n, b) => n + (b.kind === "action" ? (run.boxes[b.id]?.waiting ?? 0) : 0), 0);

/** The same in one sentence, for the bar over the canvas. */
export function SinceSaid({ period: { since, seen }, run, flow, data }: Props) {
  if (!run) return <b>Counting.</b>;
  const waiting = waitingOf(run, flow);
  if (!seen) {
    const day = firstNewDay(since);
    const by = expected(since, data);
    return (
      <>
        <b>No new day yet.</b> The first one is {day ? fullDate(day) : "the next trading day"}
        {by !== null && Date.parse(timeNow()) > by && ", its data is late"}
        {waiting > 0 && `, ${waiting.toLocaleString("en-US")} waiting for it`}
      </>
    );
  }
  const enough = judged(run.total);
  return (
    <>
      <b>{verdictOf(run.total)}</b> {signalsOf(seen).toLocaleString("en-US")} reached an action
      {waiting > 0 && `, ${waiting.toLocaleString("en-US")} waiting`}, {run.open.toLocaleString("en-US")} still open, {plural(run.total.trades, "closed trade")}
      {enough && (
        <>
          , <Average value={run.total.result!} /> on average after costs
        </>
      )}
    </>
  );
}

/** The numbers since it was turned on. */
export function SinceFacts({ period: { since, seen }, run, flow, data }: Props) {
  const count = (n: number) => <span>{n.toLocaleString("en-US")}</span>;
  if (!run) {
    return (
      <Fact label="Since turned on" words>
        Counting
      </Fact>
    );
  }
  const actions = flow.boxes.filter((b): b is typeof b & ActionBox => b.kind === "action");
  const sum = (key: "waiting" | "done", of = actions) => of.reduce((n, b) => n + (run.boxes[b.id]?.[key] ?? 0), 0);
  const notices = actions.filter((b) => b.do === "notify");
  const waiting = sum("waiting");
  const day = firstNewDay(since);
  const by = expected(since, data);
  return (
    <>
      {!seen && (
        <Fact label="First new day" words>
          {day ? fullDate(day) : "The next trading day"}
          {by !== null && Date.parse(timeNow()) > by && ", its data is late"}
        </Fact>
      )}
      {seen && <Fact label="Reached an action">{count(signalsOf(seen))}</Fact>}
      {waiting > 0 && <Fact label="Waiting">{count(waiting)}</Fact>}
      {notices.length > 0 && <Fact label="Notices">{count(sum("done", notices))}</Fact>}
      {seen && (
        <>
          <Fact label="Still open">{count(run.open)}</Fact>
          <Fact label="Closed trades">{count(run.total.trades)}</Fact>
          {run.unknown > 0 && <Fact label="Result not known">{count(run.unknown)}</Fact>}
          {run.skipped > 0 && <Fact label="Skipped">{count(run.skipped)}</Fact>}
          {judged(run.total) ? (
            <>
              <Fact label="Average after costs">
                <Tinted value={run.total.result} />
              </Fact>
              <Fact label="Against similar">
                <Tinted value={run.total.against} />
              </Fact>
              <Fact label="Portfolio return">
                <Tinted value={run.portfolioReturn} />
              </Fact>
            </>
          ) : (
            <Fact label="Result" words>
              {TOO_FEW}
            </Fact>
          )}
        </>
      )}
    </>
  );
}

/** The words beside them: from when to when, and what was corrected. */
export function SinceNotes({ period: { since, until, seen, done, corrected: all }, data }: Pick<Props, "period" | "data">) {
  const by = seen || until !== undefined ? null : expected(since, data);
  return (
    <>
      {all && all.length > 0 && <p className={styles.luck}>{corrected(all.at(-1)!, 2)}</p>}
      <p>
        {until === undefined ? `On since ${fullTime(since)} New York.` : `On from ${dayOf(since)} to ${dayOf(until)}.`}
        {seen && ` Counted up to ${fullDate(seen.through)}.`}
        {by !== null && Date.parse(timeNow()) <= by && ` Data expected by ${fullTime(new Date(by).toISOString())} New York.`}
        {until !== undefined && !done && " Nothing new is opened. Open trades run to their own end."}
      </p>
    </>
  );
}
