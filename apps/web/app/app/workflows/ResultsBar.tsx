"use client";

import { useState } from "react";
import { direction, fullDate, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import { Average } from "./BoxCard";
import Method from "./Method";
import { DISCLAIMER, Fact, NO_DATA, SecLink, TOO_FEW, Tinted, dayOf, judged, leftOut, period, plural, verdictOf } from "./Numbers";
import SkippedOne from "../skipped/SkippedOne";
import { useData } from "./data";
import type { BoxCount, Entry, Run, Way } from "./evidence";
import { SinceFacts, SinceNotes, SinceSaid } from "./Following";
import { EVENTS, type ActionBox, type Box, type EventType, type Flow, type Period } from "./model";
import { MANY_TESTED } from "./versions";
import styles from "./workflows.module.css";

const COLUMNS = [
  { name: "Event on", width: 112 },
  { name: "Company", width: 220 },
  { name: "Event", width: 130 },
  { name: "Source", width: 84 },
  { name: "Action", width: 96 },
  { name: "Opened", width: 104 },
  { name: "Closed", width: 104 },
  { name: "After costs", width: 104 },
  { name: "Similar", width: 96 },
  { name: "What happened", width: 330 },
];
const PAGE = 50;

const STATE: Partial<Record<Entry["status"], string>> = { open: "Still open", waiting: "Waits for the next open", done: "Notice only, nothing traded" };

function Row({ entry: e, name, tinted, onReplay }: { entry: Entry; name: string; tinted: boolean; onReplay: () => void }) {
  const { trade } = e;
  const share = (value: number | null | undefined, colored: boolean) => {
    const shown = value === null || value === undefined ? "-" : percent(value, { plus: true });
    return <span className={`${shared.number} ${colored ? shared[direction(shown)] : ""}`}>{shown}</span>;
  };
  const note = STATE[e.status] ?? (e.status === "skipped" ? `Skipped: ${e.note}` : e.status === "unknown" ? `Result not known: ${e.note}` : e.note);
  return (
    <tr className={shared.opens} onClick={onReplay}>
      <th scope="row" className={shared.symbol}>
        <button type="button" aria-label={`Replay ${EVENTS[e.event.type].name} at ${e.company}, ${dayOf(e.event.lockedAt)}`}>
          {dayOf(e.event.lockedAt)}
        </button>
      </th>
      <td className={shared.words} title={e.company}>
        <span className={shared.symbolContent}>
          <span className={`${shared.ticker} ${shared.flat}`}>{e.event.ticker}</span>
          <span className={shared.company}>{e.company}</span>
        </span>
      </td>
      <td className={shared.words}>{EVENTS[e.event.type].short}</td>
      {/* The row itself starts a replay. */}
      <td onClick={(click) => click.stopPropagation()}>{e.event.url ? <SecLink url={e.event.url} name="Filing" /> : "Prices"}</td>
      <td>
        <span className={`${shared.percentChip} ${shared.flat}`}>{name}</span>
      </td>
      <td>{trade ? fullDate(trade.opened) : "-"}</td>
      <td>{trade?.closed ? fullDate(trade.closed) : "-"}</td>
      <td>{share(trade?.result, tinted)}</td>
      <td>{share(trade?.similar, false)}</td>
      <td className={shared.words} title={note}>
        {note}
      </td>
    </tr>
  );
}

/** The newest events that came to an action, the latest first: what was traded, what was skipped and why. */
function TradeList({ run: { entries, listed, reasons }, names, tinted, onReplay }: { run: Run; names: Record<string, string>; tinted: boolean; onReplay: (entry: Entry) => void }) {
  const [shown, setShown] = useState(PAGE);
  const newest = entries.toReversed();
  return (
    <>
      {(reasons.length > 0 || entries.length < listed.trades + listed.others) && (
        <div className={styles.summary}>
          {entries.length < listed.trades + listed.others && <p>The newest of {plural(listed.trades, "trade")} and {plural(listed.others, "other event")}. All of them are counted.</p>}
          {reasons.length > 0 && <p>Skipped trades: {reasons.map(({ note, count }) => `${note.charAt(0).toLowerCase()}${note.slice(1)} (${count.toLocaleString("en-US")})`).join(", ")}.</p>}
        </div>
      )}
      <div className={shared.tableBox} tabIndex={0} role="group" aria-label="Trade list">
        <table className={`${shared.table} ${shared.log}`}>
          <colgroup>
            {COLUMNS.map((c) => (
              <col key={c.name} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {COLUMNS.map(({ name }, i) => (
                <th key={name} scope="col" className={i === 0 ? shared.symbol : undefined}>
                  <span className={shared.columnHead}>{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {newest.slice(0, shown).map((e) => (
              <Row key={e.id} entry={e} name={names[e.box] ?? ""} tinted={tinted} onReplay={() => onReplay(e)} />
            ))}
          </tbody>
        </table>
        {entries.length === 0 && <p className={shared.noRows}>No event has reached an action</p>}
      </div>
      {newest.length > shown && (
        <button type="button" className={`${shared.filter} ${styles.more}`} onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, newest.length - shown)} more of {newest.length}
        </button>
      )}
    </>
  );
}

/** All that came to one action, in words. */
function actionSaid(name: string, act: ActionBox["do"], { arrived, trades, open, unknown, skipped, waiting, done, results }: BoxCount): string {
  const n = (count: number, what: string) => (count > 0 ? [`${count.toLocaleString("en-US")} ${what}`] : []);
  const parts = [
    ...(act === "notify" ? n(done, done === 1 ? "notice" : "notices") : act === "close" ? n(done, "closed") : [...n(trades, "closed"), ...n(open, "still open")]),
    ...n(unknown, "with a result not known"),
    ...n(skipped, "skipped"),
    ...n(waiting, "waiting for the next open"),
  ];
  const compared = act !== "notify" && judged(results) ? `. Average after costs ${percent(results.result!, { plus: true })}${results.against === null ? "" : `, against similar companies ${percent(results.against, { plus: true })}`}` : "";
  return `${name}: ${arrived === 0 ? "no event has come here" : parts.join(", ")}${compared}.`;
}

/** Which of the two parts is shown: what it did since it was turned on, or the test on the days before. */
export type View = "since" | "past";

type Props = { run: Run | null; view: View; /** The last time it was on. */ since?: { period: Period; run: Run | null; flow: Flow }; onView: (view: View) => void; valid: boolean; /** A box has no real data. */ noData: boolean; counting: boolean; /** The numbers will not come. */ uncounted: boolean; tested: number; names: Record<string, string>; /** The past test ends there. */ before?: string; /** The kinds of events it starts from. */ events: EventType[]; flow: Flow; onReplay: (way: Way) => void };

/** At the bottom of the editor: one sentence. Opens into all numbers and the list of trades, over the canvas. */
export default function ResultsBar({ run: past, view, since, onView, valid, noData, counting, uncounted, tested, names, before, events, flow, onReplay }: Props) {
  const [open, setOpen] = useState(false);
  const [explained, setExplained] = useState(false);
  /** Instead of the trades: the signals that led to none. */
  const [without, setWithout] = useState(false);
  const data = useData();
  const shorter = data ? events.flatMap((e) => (data.periods[e] && data.periods[e]!.through < data.last ? [{ name: EVENTS[e].name, through: data.periods[e]!.through }] : [])) : [];
  const following = view === "since" && since !== undefined;
  const run = following ? since.run : past;
  const total = run?.total;
  const enough = total !== undefined && judged(total);
  const count = (n: number) => <span>{n.toLocaleString("en-US")}</span>;
  const pastFacts = (
    <>
      <Fact label="Closed trades">{run && !noData ? count(run.total.trades) : "-"}</Fact>
      {run && run.open > 0 && <Fact label="Still open">{count(run.open)}</Fact>}
      {run && run.unknown > 0 && <Fact label="Result not known">{count(run.unknown)}</Fact>}
      {run && run.skipped > 0 && <Fact label="Skipped">{count(run.skipped)}</Fact>}
      {!valid ? (
        <Fact label="Result" words>
          {noData ? NO_DATA : "Not complete yet"}
        </Fact>
      ) : enough && !uncounted ? (
        <>
          <Fact label="Average after costs">
            <Tinted value={total.result} />
          </Fact>
          <Fact label="Against similar">
            <Tinted value={total.against} />
          </Fact>
          <Fact label="Portfolio return">
            <Tinted value={run!.portfolioReturn} />
          </Fact>
          <Fact label="Max drawdown">{percent(run!.maxDrawdown)}</Fact>
        </>
      ) : (
        <Fact label="Result" words>
          {uncounted ? "Not counted" : run ? TOO_FEW : "Counting"}
        </Fact>
      )}
    </>
  );
  const said = following ? (
    <SinceSaid {...since} data={data} />
  ) : uncounted ? (
    <b>Not counted.</b>
  ) : !valid ? (
    <b>{noData ? `${NO_DATA}.` : "Not complete yet."}</b>
  ) : counting || !run ? (
    <b>Counting.</b>
  ) : (
    <>
      <b>{verdictOf(run.total)}</b> {plural(run.total.trades, "closed trade")}
      {enough && (
        <>
          , <Average value={run.total.result!} /> on average after costs
        </>
      )}
    </>
  );
  /** What each action did, for the boxes themselves have room for the most important of it only. */
  const actions = run && !noData ? flow.boxes.filter((b): b is Box & ActionBox => b.kind === "action" && run.boxes[b.id] !== undefined) : [];
  return (
    <section className={styles.results} aria-label="Results">
      <div className={styles.resultsBar}>
        {since && (
          <div className={styles.views} role="group" aria-label="Which results">
            <button type="button" aria-pressed={following} onClick={() => onView("since")}>
              Since turned on
            </button>
            <button type="button" aria-pressed={!following} onClick={() => onView("past")}>
              Past test
            </button>
          </div>
        )}
        <p role="status">{said}</p>
        <button type="button" className={styles.see} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide the trades" : "See the trades"}
        </button>
      </div>
      {open && (
        <div className={styles.trades} role="region" aria-label="Trades and numbers">
          <div className={styles.metrics} data-counting={uncounted || (counting && !following) || undefined}>
            {following ? <SinceFacts {...since} data={data} /> : pastFacts}
            <Fact label="Versions tested">{count(tested)}</Fact>
          </div>
          <div className={styles.caution}>
            <p>Virtual money. {DISCLAIMER}</p>
            {run && run.left > 0 && !noData && <p className={styles.luck}>{leftOut(run.left, enough)}</p>}
            {following && <SinceNotes period={since.period} data={data} />}
            {tested >= MANY_TESTED && <p className={styles.luck}>The more versions you try, the more likely one looks good by luck.</p>}
            <p>
              {data && !following && `${period(run ?? data)}. `}
              {shorter.map(({ name, through }) => `${name}: data ends on ${fullDate(through)}. `)}
              <button type="button" className={styles.link} aria-haspopup="dialog" onClick={() => setExplained(true)}>
                How this is counted
              </button>
            </p>
            {actions.map((b) => (
              <p key={b.id}>{actionSaid(names[b.id], b.do, run!.boxes[b.id])}</p>
            ))}
          </div>
          {run && valid && !noData && (
            <div className={`${styles.views} ${styles.which}`} role="group" aria-label="What to list">
              <button type="button" aria-pressed={!without} onClick={() => setWithout(false)}>
                Trades
              </button>
              <button type="button" aria-pressed={without} onClick={() => setWithout(true)}>
                Why did it not buy?
              </button>
            </div>
          )}
          {run && valid && !noData && without && <SkippedOne flow={following ? since.flow : flow} which={following ? { since: since.period.since, ...(since.period.until !== undefined && { until: since.period.until }) } : before === undefined ? undefined : { before }} />}
          {run && !(without && valid && !noData) && (
            <TradeList
              run={run}
              names={names}
              tinted={enough}
              onReplay={(e) => {
                // The boxes need the room.
                setOpen(false);
                onReplay(run.ways.find((w) => w.event.id === e.event.id)!);
              }}
            />
          )}
        </div>
      )}
      {explained && <Method onClose={() => setExplained(false)} />}
    </section>
  );
}
