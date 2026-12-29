"use client";

import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Notes } from "../StatsStrip";
import shared from "../portfolio.module.css";
import { track } from "../usage/track";
import Dialog from "./Dialog";
import { DISCLAIMER, Fact, NO_DATA, TOO_FEW, Tinted, judged, period, plural, sinceOf } from "./Numbers";
import Notice from "./Notice";
import { useData } from "./data";
import type { Run } from "./evidence";
import { EXAMPLES } from "./examples";
import { BOX_WIDTH, estimatedHeight, missing, placed, withoutData } from "./flow";
import { pastOf, questionOf, runningOf, withShown } from "./follow";
import { NAME_LENGTH, newWorkflow, type Flow, type Kind, type Workflow } from "./model";
import { PROBLEMS, problemOf, runOf, timeNow, type Problem } from "./runs";
import { TROUBLES, browserStorage, load, save, type Entry, type Trouble } from "./store";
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

function Row({ workflow: w, run, onCopy, onDelete }: { workflow: Workflow; /** Null: it will not come. */ run?: Run | null; onCopy: () => void; onDelete: () => void }) {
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
          <Link href={`?id=${encodeURIComponent(w.id)}`}>{w.name}</Link>
        </h2>
        <p>
          {contents.length === 0 ? "Empty" : contents.join(", ")}. Version {w.version}
        </p>
        {since && <p className={styles.since}>{since}</p>}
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

/** Sorts after every one made before. */
const nextId = () => `w-${Date.now().toString(36)}`;

export default function List({ entries, trouble, onChange }: { entries: Entry[]; trouble: Trouble | null; onChange: () => void }) {
  const router = useRouter();
  const data = useData();
  const built = data?.built;
  const last = data?.last;
  const offer = data?.offer ?? null;
  const [runs, setRuns] = useState<Record<string, Run | null>>({});
  /** Workflows that are followed, with what they have done up to now. */
  const [followed, setFollowed] = useState<Record<string, Workflow>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [failed, setFailed] = useState<Trouble | null>(trouble);

  useEffect(() => {
    if (built === undefined || last === undefined) return;
    let here = true;
    setFollowed({});
    /** Another tab may have changed it meanwhile, so it is read again before anything is added. */
    const update = (key: string, change: (w: Workflow) => Workflow) => {
      const storage = browserStorage();
      const entry = here && storage ? load(storage, key) : null;
      if (!entry || !("workflow" in entry)) return;
      const next = change(entry.workflow);
      if (next !== entry.workflow) save(storage, next);
      setFollowed((all) => ({ ...all, [key]: next }));
    };
    const asked = entries.flatMap((entry) => {
      if (!("workflow" in entry)) return [];
      const { workflow: w } = entry;
      const { run, leave } = runOf(w.flow, built, pastOf(w, last));
      const set = (run: Run | null) => here && setRuns((all) => ({ ...all, [entry.key]: run }));
      run.then(set, (e) => {
        if (!here) return;
        set(null);
        setProblem(problemOf(e));
      });
      if (missing(w.flow, offer).length > 0) return [leave];
      // One that was on before anything was followed starts now.
      if (w.on && !runningOf(w)) run.then(({ total }) => update(entry.key, (w) => (w.on && !runningOf(w) ? withResults(w, total, timeNow()) : w)), () => {});
      const now = w.followed?.at(-1);
      if (!now || now.done) return [leave];
      const since = runOf(w.flow, built, questionOf(now));
      since.run.then(
        (run) => update(entry.key, (w) => withShown(w, now.since, run, timeNow())),
        (e) => here && setProblem(problemOf(e)),
      );
      return [leave, since.leave];
    });
    return () => {
      here = false;
      for (const leave of asked) leave();
    };
  }, [entries, built, last, offer]);

  const make = (w: Workflow, open: boolean) => {
    const problem = save(browserStorage(), w);
    setFailed(problem);
    if (problem) return;
    track("workflow-created");
    if (open) router.push(`?id=${w.id}`);
    else onChange();
  };
  const none = entries.length === 0;
  const start = (
    <button type="button" className={shared.filter} onClick={() => make(newWorkflow(nextId()), true)}>
      <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={2} />
      New workflow
    </button>
  );
  const nameOf = (e: Entry) => ("workflow" in e ? e.workflow.name : e.key);

  return (
    <div className={styles.page}>
      <header className={shared.head}>
        <h1>Workflows</h1>
        {!none && <div className={shared.headControls}>{start}</div>}
      </header>
      <div className={`${shared.body} ${styles.listBody}`}>
        {failed && (
          <p role="alert" className={styles.trouble}>
            {failed === "full" && !trouble ? "This browser has no room left, so nothing new can be saved. Delete a workflow first." : TROUBLES[failed]}
          </p>
        )}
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
                  key={entry.key}
                  workflow={followed[entry.key] ?? entry.workflow}
                  run={data ? runs[entry.key] : null}
                  onCopy={() => make(newWorkflow(nextId(), `Copy of ${entry.workflow.name}`.slice(0, NAME_LENGTH), entry.workflow.flow), false)}
                  onDelete={() => setDeleting(entry)}
                />
              ) : (
                <li key={entry.key} className={`${styles.item} ${styles.broken}`}>
                  <div className={styles.itemName}>
                    <h2>{entry.newer ? "A workflow from a newer version" : "A workflow that cannot be read"}</h2>
                    <p>
                      {entry.problem}. It is kept in this browser as it is, under {entry.key}.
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
        {none && (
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
                    <button type="button" className={shared.filter} aria-label={`Open a copy: ${name}`} onClick={() => make(newWorkflow(nextId(), name, flow), true)}>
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
        <Dialog title="Delete this workflow?" onClose={() => setDeleting(null)}>
          <div className={shared.detailText}>
            <p>{nameOf(deleting)} will be deleted from this browser with all its versions. This cannot be undone.</p>
          </div>
          <div className={styles.answers}>
            <button type="button" className={shared.filter} onClick={() => setDeleting(null)}>
              Keep it
            </button>
            <button
              type="button"
              className={`${shared.filter} ${styles.strong}`}
              onClick={() => {
                browserStorage()?.removeItem(deleting.key);
                setDeleting(null);
                onChange();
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
