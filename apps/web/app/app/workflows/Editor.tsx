"use client";

import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import ArrowLeft02Icon from "@hugeicons/core-free-icons/ArrowLeft02Icon";
import Redo02Icon from "@hugeicons/core-free-icons/Redo02Icon";
import Undo02Icon from "@hugeicons/core-free-icons/Undo02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { fullDate, percent } from "../portfolio";
import { track } from "../usage/track";
import type { Controls } from "./Canvas";
import FlowList from "./FlowList";
import Menu, { below, opens, type MenuState } from "./Menu";
import { TOO_FEW, judged, plural, saidOf } from "./Numbers";
import ReplayBar, { useReplay } from "./ReplayBar";
import ResultsBar, { type View } from "./ResultsBar";
import ToolButton from "./ToolButton";
import Unsaved from "./Unsaved";
import { ViewLink } from "./View";
import { useData } from "./data";
import { EditingProvider, type Editing } from "./editing";
import type { Run } from "./evidence";
import { pastOf, questionOf, unfinished } from "./follow";
import { markOf, missing, namesOf, placed, setBody, withoutData } from "./flow";
import type { Keeper, View as Kept } from "./keeper";
import { NAME_LENGTH, type Flow, type Results, type Workflow } from "./model";
import Notice from "./Notice";
import { PROBLEMS, problemOf, runOf, timeNow, type Problem } from "./runs";
import { confirmed } from "./saving";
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

const NARROW = "(max-width: 640px), (max-height: 500px) and (pointer: coarse)";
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

/** An emptied name is one that is being typed anew. */
const NAMELESS = "New workflow";
const withName = (w: Workflow): Workflow => (w.name.trim() ? w : { ...w, name: NAMELESS });

const said = (r: Results) => {
  const what = r.trades === 0 ? "No trades" : `${plural(r.trades, "trade")}, ${judged(r) ? `${percent(r.result!, { plus: true })} average after costs` : TOO_FEW.toLowerCase()}`;
  return invented(r) ? `${what}. From invented prices` : what;
};

/** `view`: what the page has of this workflow, and what the account has of it. */
export default function Editor({ view, keeper }: { view: Kept; keeper: Keeper }) {
  const [start] = useState(view.workflow);
  /** As it is changed here. When it was turned on it does not know: that is the account's to say. */
  const [own, setWorkflow] = useState(start);
  const workflow = useMemo(() => confirmed(own, view.saved), [own, view.saved]);
  const [{ flow, past, future }, dispatch] = useReducer(step, start, (w): History => ({ past: [], flow: placed(w.flow), future: [], at: 0 }));
  const [counted, setCounted] = useState<{ mark: string; before?: string; run: Run } | null>(null);
  /** What it did each time it was on, by the moment it was turned on. */
  const [since, setSince] = useState<Record<string, Run>>({});
  /** Which part somebody chose to see, for this time on, or for the one that begins with the next save. */
  const [chosen, setChosen] = useState<{ version: number; since: string | null; view: View } | null>(null);
  const [failed, setFailed] = useState<{ mark: string; problem: Problem } | null>(null);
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
  const viewed: View = !period ? "past" : chosen?.version === version && (chosen.since === null || chosen.since === period.since) ? chosen.view : period.seen || past.length === 0 ? "since" : "past";
  const sinceRun = period ? (since[period.since] ?? null) : null;
  const viewedRun = viewed === "since" ? sinceRun : counting ? null : run;
  const { replay, play, start: startReplay, stop, possible } = useReplay(viewedRun);

  /** What the page shows now, for things that happen later or while leaving. */
  const latest = useRef({ workflow: own, flow });
  useEffect(() => {
    latest.current = { workflow: own, flow };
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
          keeper.showed(id, period.since, run);
        },
        (e) => current && setFailed({ mark: markOf(flow), problem: problemOf(e) }),
      );
      return leave;
    });
    return () => {
      current = false;
      for (const leave of asked) leave();
    };
  }, [askedFor, built, id, keeper]);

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
    if (own !== start) keeper.change(withName(own));
  }, [own, start, keeper]);
  useEffect(() => keeper.hold(id, own.flow !== flow && JSON.stringify(own.flow) !== JSON.stringify(flow)), [keeper, id, own, flow]);

  /** Hands over what was changed a moment ago. */
  const settle = useCallback(() => {
    const { workflow, flow } = latest.current;
    if (workflow.flow !== flow && JSON.stringify(workflow.flow) !== JSON.stringify(flow) && keeper.of(id)) keeper.change(withFlow(withName(workflow), flow, timeNow()));
  }, [keeper, id]);
  // Whoever leaves right after a change keeps it.
  useEffect(() => {
    const leave = () => {
      settle();
      keeper.leave();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [settle, keeper]);

  // The same workflow changed in another tab or on another device: the later change counts.
  const { outside } = view;
  const taken = useRef(outside);
  useEffect(() => {
    if (taken.current === outside) return;
    taken.current = outside;
    const now = keeper.of(id);
    if (!now || !("workflow" in now)) return;
    const other = JSON.stringify(now.workflow.flow) !== JSON.stringify(latest.current.flow);
    setWorkflow(now.workflow);
    if (other) dispatch({ do: "set", flow: placed(now.workflow.flow), at: Date.now() });
  }, [outside, keeper, id]);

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
    if (on) return track("workflow-off"), setWorkflow((w) => turnOff(w, now));
    if (gaps.length > 0) return showMissing(from);
    if (counting) return;
    track("workflow-on");
    const { total } = counted!.run;
    const next = turnOn(withFlow(latest.current.workflow, flow, now), total, now);
    setWorkflow(next);
    setChosen({ version: next.version, since: null, view: "since" });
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

  // The way of the newest event in what the boxes show, while nothing is replayed.
  const newest = replay || counting ? undefined : run?.ways.at(-1);
  const trail = replay ?? (newest ? { way: newest, shown: newest.steps.length } : null);

  const editing: Editing = {
    flow,
    names,
    run,
    counting,
    without,
    replay,
    trail,
    openFrom: menu?.from,
    onBody: (id, body, field) => setFlow(setBody(flow, id, body), { tag: `${id} ${field}` }),
  };

  const replayAll = () => {
    startReplay();
    controls.current?.fit(true);
  };
  const canSwitch = on || (gaps.length === 0 && !counting);
  const title = (
    <div className={styles.title}>
      <ViewLink to={null} className={`${styles.button} ${styles.back}`} aria-label="All workflows" title="All workflows">
        <HugeiconsIcon icon={ArrowLeft02Icon} size={17} strokeWidth={1.75} />
      </ViewLink>
      <h1>
        <input
          aria-label="Workflow name"
          value={workflow.name}
          maxLength={NAME_LENGTH}
          spellCheck={false}
          autoComplete="off"
          onFocus={(e) => e.target.value === NAMELESS && e.target.select()}
          onChange={(e) => setWorkflow((w) => ({ ...w, name: e.target.value }))}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={() => setWorkflow(withName)}
        />
      </h1>
      {gaps.length > 0 && (
        <button type="button" className={styles.missing} {...opens("menu-missing", menu?.from)} onClick={(e) => showMissing(e.currentTarget)}>
          {plural(gaps.length, "thing")} missing
        </button>
      )}
    </div>
  );
  const tools = (
    <>
      <button type="button" className={styles.button} aria-disabled={!possible || undefined} onClick={() => possible && replayAll()}>
        Replay
      </button>
      <button
        type="button"
        id="menu-switch"
        className={`${styles.button} ${styles.dark}`}
        aria-label={on ? "On. Turn off" : undefined}
        aria-disabled={!canSwitch || undefined}
        title={on ? "Turn off" : gaps.length > 0 ? "Something is still missing" : counting ? "Its results have to be counted first" : undefined}
        onClick={(e) => toggle(e.currentTarget)}
      >
        {on ? "On" : "Turn on"}
      </button>
    </>
  );
  const versions = (
    <button type="button" className={styles.version} {...opens("menu-versions", menu?.from)} onClick={(e) => showVersions(e.currentTarget)}>
      Version {version}
      <HugeiconsIcon icon={ArrowDown01Icon} size={10} strokeWidth={2} aria-hidden />
    </button>
  );
  const undoRedo = (
    <div className={styles.quietGroup} role="group" aria-label="History">
      <ToolButton name="Undo" keys="Ctrl Z" icon={Undo02Icon} off={past.length === 0} onClick={undo} />
      <ToolButton name="Redo" keys="Ctrl Shift Z" icon={Redo02Icon} off={future.length === 0} onClick={redo} />
    </div>
  );
  const bar = replay && <ReplayBar run={viewedRun!} replay={replay} names={names} onPlay={play} onStop={stop} />;
  const results = (
    <ResultsBar
      run={run}
      valid={gaps.length === 0}
      noData={without.size > 0}
      counting={counting && !problem}
      uncounted={problem !== null}
      tested={tested.length}
      events={[...new Set(flow.boxes.flatMap((b) => (b.kind === "event" ? [b.event] : [])))]}
      names={names}
      before={before}
      flow={flow}
      view={viewed}
      since={period && { period, run: sinceRun, flow }}
      onView={(view) => period && setChosen({ version, since: period.since, view })}
      onReplay={(way) => {
        if (!viewedRun) return;
        play(way);
        controls.current?.fit(true);
      }}
    />
  );
  const parts = { controls, title, tools, version: versions, history: undoRedo, results };

  return (
    <EditingProvider value={editing}>
      <div className={`${styles.page} ${styles.editor}`}>
        <Unsaved view={view} keeper={keeper} settle={settle} />
        <Notice problem={problem && PROBLEMS[problem]} />
        {narrow ? (
          <FlowList {...parts}>{bar}</FlowList>
        ) : (
          <Canvas {...parts} arrangeFirst={start.flow.boxes.some((b) => !b.at)} onFlow={setFlow} onMenu={openMenu}>
            {bar}
          </Canvas>
        )}
        {menu && <Menu key={`${menu.label} ${menu.at.x} ${menu.at.y}`} menu={menu} onClose={() => setMenu(null)} />}
      </div>
    </EditingProvider>
  );
}
