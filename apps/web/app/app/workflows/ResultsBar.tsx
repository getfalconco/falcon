"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import ArrowUp01Icon from "@hugeicons/core-free-icons/ArrowUp01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { direction, fullDate, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import Method from "./Method";
import { DISCLAIMER, Fact, NO_DATA, SecLink, TOO_FEW, Tinted, dayOf, judged, leftOut, period, plural } from "./Numbers";
import { useData } from "./data";
import type { Entry, Run, Way } from "./evidence";
import { SinceFacts, SinceNotes } from "./Following";
import { EVENTS, type EventType, type Flow, type Period } from "./model";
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
    <div className={styles.trades}>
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
    </div>
  );
}

/** Which of the two parts is shown: what it did since it was turned on, or the test on the days before. */
export type View = "since" | "past";

type Props = { run: Run | null; view: View; /** The last time it was on. */ since?: { period: Period; run: Run | null; flow: Flow }; onView: (view: View) => void; valid: boolean; /** A box has no real data. */ noData: boolean; counting: boolean; /** The numbers will not come. */ uncounted: boolean; tested: number; names: Record<string, string>; /** The kinds of events it starts from. */ events: EventType[]; onReplay: (way: Way) => void; onResize: () => void };

/** Always at the bottom of the editor. Opens into the list of trades. */
export default function ResultsBar({ run: past, view, since, onView, valid, noData, counting, uncounted, tested, names, events, onReplay, onResize }: Props) {
  const [open, setOpen] = useState(false);
  const [explained, setExplained] = useState(false);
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
  return (
    <section className={styles.results} aria-label="Results">
      <div className={styles.resultsBar} data-counting={uncounted || (counting && !following) || undefined}>
        {since && (
          <div className={shared.joined} role="group" aria-label="Which results">
            <button type="button" aria-pressed={following} onClick={() => onView("since")}>
              Since turned on
            </button>
            <button type="button" aria-pressed={!following} onClick={() => onView("past")}>
              Past test
            </button>
          </div>
        )}
        <button
          type="button"
          className={shared.filter}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            onResize();
          }}
        >
          Trade list
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} size={11} strokeWidth={2} style={{ transform: "none" }} />
        </button>
        <div className={styles.metrics}>
          {following ? <SinceFacts {...since} data={data} /> : pastFacts}
          <Fact label="Versions tested">{count(tested)}</Fact>
        </div>
        <div className={styles.caution}>
          <p>{DISCLAIMER}</p>
          {run && run.left > 0 && !noData && <p className={styles.luck}>{leftOut(run.left, enough)}</p>}
          {following && <SinceNotes period={since.period} data={data} />}
          {tested >= MANY_TESTED && <p className={styles.luck}>The more versions you try, the more likely one looks good by luck.</p>}
          <p>
            {data && !following && <span className={styles.period}>{period(run ?? data)}. </span>}
            {shorter.map(({ name, through }) => (
              <span key={name} className={styles.period}>
                {name}: data ends on {fullDate(through)}.{" "}
              </span>
            ))}
            <button type="button" className={styles.link} aria-haspopup="dialog" onClick={() => setExplained(true)}>
              How this is counted
            </button>
          </p>
        </div>
      </div>
      {open && run && (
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
      {explained && <Method onClose={() => setExplained(false)} />}
    </section>
  );
}
