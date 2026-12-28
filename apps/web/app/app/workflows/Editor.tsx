"use client";

import AlertCircleIcon from "@hugeicons/core-free-icons/AlertCircleIcon";
import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import ArrowLeft02Icon from "@hugeicons/core-free-icons/ArrowLeft02Icon";
import PlayIcon from "@hugeicons/core-free-icons/PlayIcon";
import Redo02Icon from "@hugeicons/core-free-icons/Redo02Icon";
import Undo02Icon from "@hugeicons/core-free-icons/Undo02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { fullDate, percent } from "../portfolio";
import shared from "../portfolio.module.css";
import type { Controls } from "./Canvas";
import FlowList from "./FlowList";
import Menu, { below, opens, type MenuState } from "./Menu";
import { TOO_FEW, judged, plural, saidOf } from "./Numbers";
import ReplayBar, { useReplay } from "./ReplayBar";
import ResultsBar, { type View } from "./ResultsBar";
import ToolButton from "./ToolButton";
import { useData } from "./data";
import { EditingProvider, type Editing } from "./editing";
import type { Run } from "./evidence";
import { pastOf, questionOf, unfinished, withShown } from "./follow";
import { markOf, missing, namesOf, placed, setBody, withoutData } from "./flow";
import { NAME_LENGTH, type Flow, type Results, type Workflow } from "./model";
import Notice from "./Notice";
import { PROBLEMS, problemOf, runOf, timeNow, type Problem } from "./runs";
import { TROUBLES, browserStorage, keyOf, load, save, type Trouble } from "./store";
import { invented, turnOff, turnOn, withFlow, withResults } from "./versions";
import styles from "./workflows.module.css";

const Canvas = dynamic(() => import("./Canvas"), { ssr: false, loading: () => <div className={styles.board} /> });

/** Nothing touched for so long: the change is asked about, and a little later kept. */
const ASK_AFTER = 200;
const KEEP_AFTER = 800;

type History = { past: Flow[]; flow: Flow; future: Flow[]; tag?: string; at: number };
type Step = { do: "set"; flow: Flow; tag?: string; quiet?: boolean; at: number } | { do: "undo" } | { do: "redo" };

function step(h: History, s: Step): History {
  if (s.do === "undo") return h.past.length === 0 ? h : { past: h.past.slice(0, -1), flow: h.past.at(-1)!, future: [h.flow, ...h.future], at: 0 };
  if (s.do === "redo") return h.future.length === 0 ? h : { past: [...h.past, h.flow], flow: h.future[0], future: h.future.slice(1), at: 0 };
  if (s.flow === h.flow) return h;
  if (s.quiet) return { ...h, flow: s.flow };
  // Digits typed one after the other into one field are taken back together.
  const more = s.tag !== undefined && s.tag === h.tag && s.at - h.at < 1500;
  return { past: more ? h.past : [...h.past.slice(-99), h.flow], flow: s.flow, future: [], tag: s.tag, at: s.at };
}

const NARROW = "(max-width: 640px)";
const useNarrow = () =>
  useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );

const said = (r: Results) => {
  const what = r.trades === 0 ? "No trades" : `${plural(r.trades, "trade")}, ${judged(r) ? `${percent(r.result!, { plus: true })} average after costs` : TOO_FEW.toLowerCase()}`;
  return invented(r) ? `${what}. From invented prices` : what;
};

export default function Editor({ start }: { start: Workflow }) {
  const [workflow, setWorkflow] = useState(start);
  const [{ flow, past, future }, dispatch] = useReducer(step, start, (w): History => ({ past: [], flow: placed(w.flow), future: [], at: 0 }));
  const [counted, setCounted] = useState<{ mark: string; before?: string; run: Run } | null>(null);
  /** What it did each time it was on, by the moment it was turned on. */
  const [since, setSince] = useState<Record<string, Run>>({});
  /** Which part somebody chose to see, for this time on. */
  const [chosen, setChosen] = useState<{ since: string; view: View } | null>(null);
  const [failed, setFailed] = useState<{ mark: string; problem: Problem } | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const controls = useRef<Controls | null>(null);
  const narrow = useNarrow();
  const data = useData();
  const offer = data?.offer ?? null;
  const built = data?.built;
  const { id, version, history, tested } = workflow;

  const mark = useMemo(() => markOf(flow), [flow]);
  const names = useMemo(() => namesOf(flow), [flow]);
  const gaps = useMemo(() => missing(flow, offer), [flow, offer]);
  const without = useMemo(() => withoutData(flow, offer), [flow, offer]);
  /** While a box has no data it is not on, whatever was saved: the data may come back. */
  const on = workflow.on && gaps.length === 0;
  const run = counted?.run ?? null;
  const same = useMemo(() => markOf(workflow.flow) === mark, [workflow.flow, mark]);
  const before = data && same ? pastOf(workflow, data.last)?.before : undefined;
  /** The last time this very flow was on. */
  const period = same ? workflow.followed?.at(-1) : undefined;
  const problem = !data ? "no-data" : failed?.mark === mark ? failed.problem : null;
  /** What is shown is not of this flow: its numbers are on their way, or will not come. */
  const counting = counted?.mark !== mark || counted.before !== before;
  // Whoever is changing it wants to see the past test, as long as no new day has come.
  const viewed: View = !period ? "past" : chosen?.since === period.since ? chosen.view : period.seen || past.length === 0 ? "since" : "past";
  const sinceRun = period ? (since[period.since] ?? null) : null;
  const viewedRun = viewed === "since" ? sinceRun : counting ? null : run;
  const { replay, play, start: startReplay, stop, possible } = useReplay(viewedRun);

  /** What the page shows now, for things that happen later or while leaving. */
  const latest = useRef({ workflow, flow });
  useEffect(() => {
    latest.current = { workflow, flow };
  });

  useEffect(() => {
    if (built === undefined) return;
    let asked: ReturnType<typeof runOf> | undefined;
    let current = true;
    const timer = setTimeout(() => {
      asked = runOf(latest.current.flow, built, before === undefined ? undefined : { before });
      asked.run.then(
        (run) => current && setCounted({ mark, before, run }),
        (e) => current && setFailed({ mark, problem: problemOf(e) }),
      );
    }, ASK_AFTER);
    // Another flow by now: the server need not go on with this one.
    return () => {
      current = false;
      clearTimeout(timer);
      asked?.leave();
    };
  }, [mark, before, built]);

  // Every time on that can still change, also those of earlier versions: their open trades run on.
  const asks = useMemo(() => unfinished(workflow).filter(({ flow }) => missing(flow, offer).length === 0), [workflow, offer]);
  const askedFor = asks.map(({ period: { since, until = "" } }) => `${since} ${until}`).join();
  const latestAsks = useRef(asks);
  useEffect(() => {
    latestAsks.current = asks;
  });
  useEffect(() => {
    if (built === undefined || askedFor === "") return;
    let current = true;
    const asked = latestAsks.current.map(({ flow, period }) => {
      const { run, leave } = runOf(flow, built, questionOf(period));
      run.then(
        (run) => {
          if (!current) return;
          setSince((all) => ({ ...all, [period.since]: run }));
          const now = timeNow();
          setWorkflow((w) => withShown(w, period.since, run, now));
        },
        (e) => current && setFailed({ mark: markOf(flow), problem: problemOf(e) }),
      );
      return leave;
    });
    return () => {
      current = false;
      for (const leave of asked) leave();
    };
  }, [askedFor, built]);

  const keep = useCallback(() => {
    const now = timeNow();
    const { flow } = latest.current;
    setWorkflow((w) => (w.flow === flow ? w : withFlow(w, flow, now)));
  }, []);
  useEffect(() => {
    const timer = setTimeout(keep, KEEP_AFTER);
    return () => clearTimeout(timer);
  }, [flow, keep]);

  useEffect(() => {
    if (!counted || markOf(workflow.flow) !== counted.mark || missing(workflow.flow, offer).length > 0) return;
    const now = timeNow();
    setWorkflow((w) => (markOf(w.flow) === counted.mark ? withResults(w, counted.run.total, now) : w));
  }, [workflow.flow, counted, offer]);

  useEffect(() => {
    if (workflow !== start) setTrouble(save(browserStorage(), workflow));
  }, [workflow, start]);

  // Whoever leaves right after a change keeps it.
  useEffect(() => {
    const leave = () => {
      const { workflow, flow } = latest.current;
      if (workflow.flow !== flow && JSON.stringify(workflow.flow) !== JSON.stringify(flow)) save(browserStorage(), withFlow(workflow, flow, timeNow()));
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  // The same workflow changed in another tab: the later change counts.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      const storage = browserStorage();
      const entry = e.key === keyOf(id) && storage ? load(storage, e.key) : null;
      if (!entry || !("workflow" in entry)) return;
      const { workflow } = entry;
      // The list saves what it showed of a workflow that is on, and that is no change to the boxes.
      const other = JSON.stringify(workflow.flow) !== JSON.stringify(latest.current.workflow.flow);
      setWorkflow(workflow);
      if (other) dispatch({ do: "set", flow: placed(workflow.flow), at: Date.now() });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [id]);

  const setFlow = useCallback((flow: Flow, { tag, quiet }: { tag?: string; quiet?: boolean } = {}) => dispatch({ do: "set", flow, tag, quiet, at: Date.now() }), []);
  const undo = () => dispatch({ do: "undo" });
  const redo = () => dispatch({ do: "redo" });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || (key !== "z" && key !== "y")) return;
      // Text fields and dialogs have an undo of their own.
      if ((e.target as Element).closest("input, textarea, dialog")) return;
      e.preventDefault();
      dispatch({ do: key === "y" || e.shiftKey ? "redo" : "undo" });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const openMenu = useCallback((next: MenuState) => setMenu((now) => (now?.from && now.from === next.from && now.label === next.label ? null : next)), []);

  const showMissing = (from: Element) =>
    openMenu({
      label: "What is missing",
      ...below(from),
      groups: [
        {
          label: "Before it can be turned on",
          items: gaps.map(({ text, box, add }) => ({ name: text, act: () => (box ? controls.current?.jump(box) : controls.current?.add(add!, from)) })),
        },
      ],
    });

  const toggle = (from: Element) => {
    const now = timeNow();
    if (on) return setWorkflow((w) => turnOff(w, now));
    if (gaps.length > 0) return showMissing(from);
    if (counting) return;
    const { total } = counted!.run;
    const next = turnOn(withFlow(latest.current.workflow, flow, now), total, now);
    setWorkflow(next);
    setChosen({ since: next.followed!.at(-1)!.since, view: "since" });
  };

  const showVersions = (from: Element) => {
    const present = gaps.length > 0 ? "Not complete yet" : counting ? "Not counted yet" : said(run!.total);
    const past = (words: string) => `Past test: ${words.charAt(0).toLowerCase()}${words.slice(1)}.`;
    openMenu({
      label: "Versions",
      ...below(from),
      groups: [
        { label: `Version ${version}, now`, items: [], note: [past(present), ...(workflow.followed ?? []).map(saidOf)].join("\n") },
        ...history.toReversed().map((h) => ({ label: `Version ${h.version}, until ${fullDate(h.until)}`, items: [], note: [past(said(h.results)), ...(h.followed ?? []).map(saidOf)].join("\n") })),
        { label: "What makes a version", items: [], note: "A change to a workflow that was on starts the next version. The old one keeps its results, and its open trades run to their own end." },
      ],
    });
  };

  const editing: Editing = {
    flow,
    names,
    run,
    counting,
    without,
    replay,
    openFrom: menu?.from,
    onBody: (id, body, field) => setFlow(setBody(flow, id, body), { tag: `${id} ${field}` }),
  };

  const replayAll = () => {
    startReplay();
    controls.current?.fit(true);
  };
  const tools = (
    <button type="button" className={shared.filter} aria-disabled={!possible || undefined} onClick={() => possible && replayAll()}>
      <HugeiconsIcon icon={PlayIcon} size={13} strokeWidth={1.75} />
      Replay
    </button>
  );
  const undoRedo = (
    <div className={`${shared.joined} ${styles.tools}`} role="group" aria-label="History">
      <ToolButton name="Undo" keys="Ctrl Z" icon={Undo02Icon} off={past.length === 0} onClick={undo} />
      <ToolButton name="Redo" keys="Ctrl Shift Z" icon={Redo02Icon} off={future.length === 0} onClick={redo} />
    </div>
  );
  const bar = replay && <ReplayBar run={viewedRun!} replay={replay} names={names} onPlay={play} onStop={stop} />;

  return (
    <EditingProvider value={editing}>
      <div className={styles.page}>
        <header className={`${shared.head} ${styles.head}`}>
          <div className={styles.title}>
            <Link href="?" className={shared.square} aria-label="All workflows" title="All workflows">
              <HugeiconsIcon icon={ArrowLeft02Icon} size={15} strokeWidth={1.75} />
            </Link>
            <h1>
              <input
                aria-label="Workflow name"
                value={workflow.name}
                maxLength={NAME_LENGTH}
                spellCheck={false}
                autoComplete="off"
                onFocus={(e) => e.target.value === "New workflow" && e.target.select()}
                onChange={(e) => setWorkflow((w) => ({ ...w, name: e.target.value }))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={() => setWorkflow((w) => (w.name.trim() ? w : { ...w, name: "New workflow" }))}
              />
            </h1>
            <button type="button" className={`${shared.note} ${styles.version}`} {...opens("menu-versions", menu?.from)} onClick={(e) => showVersions(e.currentTarget)}>
              Version {version}
              <HugeiconsIcon icon={ArrowDown01Icon} size={10} strokeWidth={2} aria-hidden />
            </button>
          </div>
          <div className={styles.switching}>
            {gaps.length > 0 && (
              <button type="button" className={shared.filter} {...opens("menu-missing", menu?.from)} onClick={(e) => showMissing(e.currentTarget)}>
                <HugeiconsIcon icon={AlertCircleIcon} size={13} strokeWidth={1.75} style={{ transform: "none" }} />
                {plural(gaps.length, "thing")} missing
              </button>
            )}
            <button type="button" id="menu-switch" role="switch" aria-checked={on} aria-label="On" className={styles.switch} aria-disabled={(!on && (gaps.length > 0 || counting)) || undefined} title={on ? undefined : gaps.length > 0 ? "Something is still missing" : counting ? "Its results have to be counted first" : undefined} onClick={(e) => toggle(e.currentTarget)}>
              <span aria-hidden>{on ? "On" : "Off"}</span>
              <span className={styles.track} aria-hidden />
            </button>
          </div>
        </header>
        {trouble && (
          <p role="alert" className={styles.trouble}>
            {TROUBLES[trouble]}
          </p>
        )}
        <Notice problem={problem && PROBLEMS[problem]} />
        {narrow ? (
          <FlowList controls={controls} tools={tools} history={undoRedo}>
            {bar}
          </FlowList>
        ) : (
          <Canvas controls={controls} arrangeFirst={start.flow.boxes.some((b) => !b.at)} onFlow={setFlow} onMenu={openMenu} tools={tools} history={undoRedo}>
            {bar}
          </Canvas>
        )}
        <ResultsBar
          run={run}
          valid={gaps.length === 0}
          noData={without.size > 0}
          counting={counting && !problem}
          uncounted={problem !== null}
          tested={tested.length}
          events={[...new Set(flow.boxes.flatMap((b) => (b.kind === "event" ? [b.event] : [])))]}
          names={names}
          view={viewed}
          since={period && { period, run: sinceRun, flow }}
          onView={(view) => period && setChosen({ since: period.since, view })}
          onReplay={(way) => {
            if (!viewedRun) return;
            play(way);
            // The trade list closes with it.
            controls.current?.refit(true);
          }}
          onResize={() => controls.current?.refit(replay !== null)}
        />
        {menu && <Menu key={`${menu.label} ${menu.at.x} ${menu.at.y}`} menu={menu} onClose={() => setMenu(null)} />}
      </div>
    </EditingProvider>
  );
}
