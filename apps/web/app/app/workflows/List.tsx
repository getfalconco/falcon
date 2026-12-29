"use client";

import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState } from "react";
import { Notes } from "../StatsStrip";
import shared from "../portfolio.module.css";
import { track } from "../usage/track";
import Dialog from "./Dialog";
import { DISCLAIMER, Fact, NO_DATA, TOO_FEW, Tinted, judged, period, plural, sinceOf } from "./Numbers";
import Move from "./Move";
import Notice from "./Notice";
import { unsavedSaid } from "./Unsaved";
import { ViewLink, openView } from "./View";
import { useData } from "./data";
import type { Run } from "./evidence";
import { EXAMPLES } from "./examples";
import { BOX_WIDTH, estimatedHeight, markOf, missing, placed, withoutData } from "./flow";
import { pastOf, questionOf, runningOf } from "./follow";
import type { Keeper, Shown, View } from "./keeper";
import { NAME_LENGTH, newWorkflow, type Flow, type Kind, type Workflow } from "./model";
import { PROBLEMS, problemOf, runOf, timeNow, type Problem } from "./runs";
import { ROOM } from "./saving";
import { withResults } from "./versions";
import styles from "./workflows.module.css";

/** The boxes and lines in small. */
function Preview({ flow }: { flow: Flow }) {
  const drawn = placed(flow);
  const boxes = drawn.boxes.map((b) => ({ id: b.id, kind: b.kind, ...b.at!, height: estimatedHeight(b) }));
  if (boxes.length === 0) return <span className={styles.preview} aria-hidden />;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + BOX_WIDTH)) - left;
  const height = Math.max(...boxes.map((b) => b.y + b.height)) - top;
  const end = (id: string) => boxes.find((b) => b.id === id)!;
  return (
    <span className={styles.preview} aria-hidden>
      <svg viewBox={`${left - 20} ${top - 20} ${width + 40} ${height + 40}`}>
        {drawn.lines.map(({ from, to }) => {
          const [a, b] = [end(from), end(to)];
          const [x1, y1, x2, y2] = [a.x + BOX_WIDTH, a.y + a.height / 2, b.x, b.y + b.height / 2];
          const bend = (x1 + x2) / 2;
          return <path key={`${from} ${to}`} d={`M${x1} ${y1}C${bend} ${y1} ${bend} ${y2} ${x2} ${y2}`} />;
        })}
        {boxes.map((b) => (
          <rect key={b.id} data-kind={b.kind} x={b.x} y={b.y} width={BOX_WIDTH} height={b.height} rx={36} />
        ))}
      </svg>
    </span>
  );
}

function Row({ view, run, onCopy, onDelete }: { view: View; /** Null: it will not come. */ run?: Run | null; onCopy: () => void; onDelete: () => void }) {
  const w = view.workflow;
  const unsaved = unsavedSaid(view);
  const offer = useData()?.offer ?? null;
  const valid = missing(w.flow, offer).length === 0;
  const without = withoutData(w.flow, offer).size > 0;
  const on = w.on && valid;
  const since = valid ? sinceOf(w) : null;
  const count = (kind: Kind) => w.flow.boxes.filter((b) => b.kind === kind).length;
  const contents = (["event", "condition", "logic", "action"] as const).filter((kind) => count(kind) > 0).map((kind) => (kind === "logic" ? `${count(kind)} logic` : plural(count(kind), kind)));
  return (
    <li className={styles.item}>
      <Preview flow={w.flow} />
      <div className={styles.itemName}>
        <h2>
          <ViewLink to={w.id}>{w.name}</ViewLink>
        </h2>
        <p>
          {contents.length === 0 ? "Empty" : contents.join(", ")}. Version {w.version}
        </p>
        {since && <p className={styles.since}>{since}</p>}
        {unsaved && <p className={styles.unsaved}>{unsaved}</p>}
        {valid && run && run.left > 0 && <p className={styles.since}>Loss of {plural(run.left, "trade")} not known and not counted</p>}
      </div>
      <Fact label="State" words>
        <span className={styles.state} data-on={on || undefined}>
          {on ? "On" : "Off"}
        </span>
      </Fact>
      <Fact label="Closed trades">{run && !without ? run.total.trades.toLocaleString("en-US") : "-"}</Fact>
      <div className={styles.itemResult}>
        {!valid || !run || !judged(run.total) ? (
          <Fact label="Result" words>
            {without ? NO_DATA : !valid ? "Not complete yet" : run ? TOO_FEW : run === null ? "Not counted" : "Counting"}
          </Fact>
        ) : (
          <>
            <Fact label="Average after costs">
              <Tinted value={run.total.result} />
            </Fact>
            <Fact label="Against similar">
              <Tinted value={run.total.against} />
            </Fact>
          </>
        )}
      </div>
      <div className={styles.itemTools}>
        <button type="button" className={shared.small} aria-label={`Duplicate ${w.name}`} title="Duplicate" onClick={onCopy}>
          <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={shared.small} aria-label={`Delete ${w.name}`} title="Delete" aria-haspopup="dialog" onClick={onDelete}>
          <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.75} />
        </button>
      </div>
    </li>
  );
}

/** What has to be counted for a row: its boxes, and the times it was on. */
const countedBy = (e: Shown) => ("workflow" in e ? [e.id, markOf(e.workflow.flow), e.workflow.on, e.workflow.followed?.[0]?.since, e.workflow.followed?.at(-1)?.since, e.workflow.followed?.at(-1)?.until].join(" ") : e.id);

export default function List({ keeper }: { keeper: Keeper }) {
  const entries = keeper.all();
  const data = useData();
  const built = data?.built;
  const last = data?.last;
  const offer = data?.offer ?? null;
  const [runs, setRuns] = useState<Record<string, Run | null>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState<Shown | null>(null);
  const [undeleted, setUndeleted] = useState(false);

  const latest = useRef(entries);
  useEffect(() => {
    latest.current = entries;
  });
  const counted = entries.map(countedBy).join("\n");
  useEffect(() => {
    if (built === undefined || last === undefined) return;
    let here = true;
    const asked = latest.current.flatMap((entry) => {
      if (!("workflow" in entry)) return [];
      const { id, workflow: w } = entry;
      const { run, leave } = runOf(w.flow, built, pastOf(w, last));
      const set = (run: Run | null) => here && setRuns((all) => ({ ...all, [id]: run }));
      run.then(set, (e) => {
        if (!here) return;
        set(null);
        setProblem(problemOf(e));
      });
      if (missing(w.flow, offer).length > 0) return [leave];
      // One that was on before anything was followed starts now.
      const start = (run: Run) => {
        const now = keeper.of(id);
        if (here && now && "workflow" in now && now.workflow.on && !runningOf(now.workflow) && markOf(now.workflow.flow) === markOf(w.flow)) keeper.change(withResults(now.workflow, run.total, timeNow()));
      };
      if (w.on && !runningOf(w)) run.then(start, () => {});
      const now = w.followed?.at(-1);
      if (!now || now.done) return [leave];
      const since = runOf(w.flow, built, questionOf(now));
      since.run.then(
        (run) => here && keeper.showed(id, now.since, run),
        (e) => here && setProblem(problemOf(e)),
      );
      return [leave, since.leave];
    });
    return () => {
      here = false;
      for (const leave of asked) leave();
    };
  }, [counted, keeper, built, last, offer]);

  const make = (w: Workflow, open: boolean) => {
    keeper.change(w);
    track("workflow-created");
    if (open) openView(w.id);
  };
  const none = entries.length === 0;
  const full = entries.length >= ROOM;
  const start = (
    <button type="button" className={shared.filter} disabled={full} onClick={() => make(newWorkflow(keeper.newId()), true)}>
      <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={2} />
      New workflow
    </button>
  );
  const nameOf = (e: Shown) => ("workflow" in e ? e.workflow.name : e.id);

  return (
    <div className={styles.page}>
      <header className={shared.head}>
        <h1>Workflows</h1>
        {!none && <div className={shared.headControls}>{start}</div>}
      </header>
      <div className={`${shared.body} ${styles.listBody}`}>
        {keeper.failed && (
          <p role="alert" className={styles.trouble}>
            Your workflows could not be loaded. Reload the page to try again.
          </p>
        )}
        {full && <p className={styles.trouble}>Your account has room for {ROOM} workflows. Delete one to make a new one.</p>}
        <Move keeper={keeper} />
        <Notice problem={problem && PROBLEMS[problem]} />
        {!none && (
          <div className={styles.about}>
            <span className={shared.label}>
              <Notes texts={["Virtual money"]} />
            </span>
            <p>
              {DISCLAIMER} {data && `${period(data)}, for ${data.companies.toLocaleString("en-US")} US companies.`}
            </p>
          </div>
        )}
        {!none && (
          <ul className={styles.items}>
            {entries.map((entry) =>
              "workflow" in entry ? (
                <Row
                  key={entry.id}
                  view={entry}
                  run={data ? runs[entry.id] : null}
                  onCopy={() => !full && make(newWorkflow(keeper.newId(), `Copy of ${entry.workflow.name}`.slice(0, NAME_LENGTH), entry.workflow.flow), false)}
                  onDelete={() => setDeleting(entry)}
                />
              ) : (
                <li key={entry.id} className={`${styles.item} ${styles.broken}`}>
                  <div className={styles.itemName}>
                    <h2>{entry.newer ? "A workflow from a newer version" : "A workflow that cannot be read"}</h2>
                    <p>
                      {entry.problem}. It is kept in your account as it is, under {entry.id}.
                    </p>
                  </div>
                  <div className={styles.itemTools}>
                    <button type="button" className={shared.small} aria-label="Delete this file" title="Delete" aria-haspopup="dialog" onClick={() => setDeleting(entry)}>
                      <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
        {none && !keeper.failed && (
          <>
            <div className={styles.empty}>
              <p>No workflows yet.</p>
              {start}
            </div>
            <section className={styles.examples} aria-labelledby="examples">
              <h2 id="examples">Or open a copy of one of these</h2>
              <p>An example to learn from, not a recommendation.</p>
              <ul className={styles.items}>
                {EXAMPLES.map(({ name, about, flow }) => (
                  <li key={name} className={`${styles.item} ${styles.example}`}>
                    <Preview flow={flow} />
                    <div className={styles.itemName}>
                      <h3>{name}</h3>
                      <p>{about}</p>
                    </div>
                    <button type="button" className={shared.filter} aria-label={`Open a copy: ${name}`} onClick={() => make(newWorkflow(keeper.newId(), name, flow), true)}>
                      Open a copy
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
      {deleting && (
        <Dialog title="Delete this workflow?" onClose={() => (setDeleting(null), setUndeleted(false))}>
          <div className={shared.detailText}>
            <p>{nameOf(deleting)} will be deleted from your account with all its versions, on every device. This cannot be undone.</p>
            {"workflow" in deleting && [deleting.workflow, ...deleting.workflow.history].some((v) => v.followed?.length) && <p>Trades it made stay in your portfolio, and those still open run to their planned end.</p>}
            {undeleted && <p role="alert">Falcon could not be reached, so it is not deleted. Try again in a moment.</p>}
          </div>
          <div className={styles.answers}>
            <button type="button" className={shared.filter} onClick={() => setDeleting(null)}>
              Keep it
            </button>
            <button
              type="button"
              className={`${shared.filter} ${styles.strong}`}
              onClick={() => {
                setUndeleted(false);
                keeper.remove(deleting.id).then(
                  () => setDeleting(null),
                  () => setUndeleted(true),
                );
              }}
            >
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
