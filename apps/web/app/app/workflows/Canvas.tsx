"use client";

import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import FlowConnectionIcon from "@hugeicons/core-free-icons/FlowConnectionIcon";
import FitToScreenIcon from "@hugeicons/core-free-icons/FitToScreenIcon";
import MinusSignIcon from "@hugeicons/core-free-icons/MinusSignIcon";
import MoreHorizontalIcon from "@hugeicons/core-free-icons/MoreHorizontalIcon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { Background, BaseEdge, ConnectionLineType, EdgeLabelRenderer, Handle, Position, ReactFlow, ReactFlowProvider, useConnection, useReactFlow, useUpdateNodeInternals, useViewport, type Edge, type EdgeProps, type Node, type NodeProps, type OnConnectEnd } from "@xyflow/react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import BoxCard from "./BoxCard";
import { below, opens, type MenuGroup, type MenuState } from "./Menu";
import { NO_DATA, plural } from "./Numbers";
import ToolButton from "./ToolButton";
import { useData } from "./data";
import { lineLit, useEditing } from "./editing";
import { BOX_WIDTH, NEW_BOXES, PORT, add, arrange, boxOf, cannotConnect, connect, disconnect, duplicate, estimatedHeight, fits, freeSpot, giveRoom, hasRoom, isSplit, lacks, middleOf, move, remove, rounded, route, spread, widthOf, type Heights } from "./flow";
import type { Body, Flow, Kind, Output, Spot } from "./model";
import styles from "./workflows.module.css";

/** What the header and the replay ask of whatever shows the boxes. */
export type Controls = {
  jump: (id: string) => void;
  add: (kind: Kind, from: Element) => void;
  /** Shows all boxes. A replay needs room for its panel and for what it adds to the boxes. */
  fit: (replaying?: boolean) => void;
};

type Props = {
  controls: MutableRefObject<Controls | null>;
  /** Boxes that had no place yet are arranged again once their heights are known. */
  arrangeFirst: boolean;
  onFlow: (flow: Flow, options?: { tag?: string; quiet?: boolean }) => void;
  onMenu: (menu: MenuState) => void;
  /** What floats over the canvas and is not its own: at the top left and right, at the bottom left, and at the bottom in the middle. */
  title: ReactNode;
  tools: ReactNode;
  version: ReactNode;
  history: ReactNode;
  results: ReactNode;
  children?: ReactNode;
};

const NOTHING = {};
/** Clear of what floats over the canvas. In a narrow one the result stands above the tools (workflows.module.css). */
const FIT = { padding: { top: 72, right: 28, bottom: 92, left: 28 }, maxZoom: 1 } as const;
const fitOf = (board: HTMLElement | null) => ((board?.clientWidth ?? Infinity) > 1032 ? FIT : { ...FIT, padding: { top: 72, right: 16, bottom: 130, left: 16 } });
/** A connection point is as wide as this. */
const DOT = 9;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What can be done with one box, or with all selected ones when it is among them. */
type Acts = { menu: (id: string, from: Element) => void; copy: (id: string) => void; drop: (id: string) => void; cut: (edge: string) => void };
const BoxActs = createContext<Acts>({ menu: () => {}, copy: () => {}, drop: () => {}, cut: () => {} });

const OUTPUTS: { output: Output; name: string }[] = [
  { output: "yes", name: "Yes" },
  { output: "no", name: "No" },
];

function BoxNode({ id }: NodeProps) {
  const { flow, names, trail, openFrom } = useEditing();
  const { menu, copy, drop } = useContext(BoxActs);
  const node = useRef<HTMLDivElement>(null);
  // A split's ways can move while the box keeps its height, and the canvas only looks at that.
  const update = useUpdateNodeInternals();
  useEffect(() => {
    const ways = new ResizeObserver(() => update(id));
    for (const part of node.current?.querySelectorAll("[data-way], p") ?? []) ways.observe(part);
    return () => ways.disconnect();
  }, [id, update]);
  // While a line is being drawn, boxes it cannot end at fade.
  const from = useConnection((c) => (c.inProgress ? c.fromNode.id : null));
  const backwards = useConnection((c) => c.inProgress && c.fromHandle.type === "target");
  const box = boxOf(flow, id);
  if (!box) return null;
  const faded = from !== null && from !== id && (backwards ? cannotConnect(flow, id, from) : cannotConnect(flow, from, id)) !== null;
  /** Dark when the event that is followed came along here. */
  const lit = (end: "source" | "target", output?: Output) => flow.lines.some((l) => (end === "source" ? l.from === id && l.output === output : l.to === id) && lineLit(trail, l.from, l.to, l.output));
  const source = (output?: Output) => <Handle id={output} type="source" position={Position.Right} className={styles.handle} style={output ? undefined : { top: PORT }} data-lit={lit("source", output) || undefined} aria-hidden />;
  const name = names[id];
  return (
    <div ref={node} className={styles.node} style={{ width: widthOf(box) }} data-faded={faded || undefined}>
      <BoxCard
        box={box}
        port={source}
        tools={
          <span className={`${styles.boxTools} nodrag nopan`}>
            <button type="button" className={styles.boxMenu} title="Connect, copy or delete" aria-label={`${name}: ${box.kind === "note" ? "copy" : "connect, copy"} or delete`} {...opens(`menu-${id}`, openFrom)} onClick={(e) => menu(id, e.currentTarget)}>
              <HugeiconsIcon icon={MoreHorizontalIcon} size={14} strokeWidth={2} />
            </button>
            <button type="button" title="Duplicate (Ctrl D)" aria-label={`Duplicate ${name}`} onClick={() => copy(id)}>
              <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.6} />
            </button>
            <button type="button" title="Delete (Delete)" aria-label={`Delete ${name}`} onClick={() => drop(id)}>
              <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.6} />
            </button>
          </span>
        }
      />
      {box.kind !== "event" && box.kind !== "note" && <Handle type="target" position={Position.Left} className={styles.handle} style={{ top: PORT }} data-lit={lit("target") || undefined} aria-hidden />}
      {box.kind !== "action" && box.kind !== "note" && !isSplit(box) && source()}
    </div>
  );
}

const NODES = { box: BoxNode };

/** From the middle of one connection point to that of the other, around the boxes in its way, wherever they are moved. Says which way it is, if it leaves a split. */
function LineEdge({ id, selected, sourceX, sourceY, targetX, targetY, sourceHandleId, data }: EdgeProps<Edge<{ boxes: Parameters<typeof route>[2]; lit: boolean; name: string }>>) {
  const { cut } = useContext(BoxActs);
  // The canvas hands over the outer edge of the points.
  const corners = route({ x: sourceX - DOT / 2, y: sourceY }, { x: targetX + DOT / 2, y: targetY }, data?.boxes ?? []);
  const { x, y } = middleOf(corners);
  const way = OUTPUTS.find((o) => o.output === sourceHandleId)?.name;
  return (
    <>
      <BaseEdge path={rounded(corners, 14)} interactionWidth={18} />
      <EdgeLabelRenderer>
        {(way || selected) && (
          <span className={styles.onLine} style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
            {way && (
              <span className={styles.lineName} data-lit={data?.lit || undefined} aria-hidden>
                {way}
              </span>
            )}
            {selected && (
              <button type="button" className={`${styles.cut} nodrag nopan`} title="Remove (Delete)" aria-label={`Remove the connection: ${data?.name}`} onClick={() => cut(id)}>
                <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
              </button>
            )}
          </span>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

const EDGES = { line: LineEdge };

const lineId = (from: string, to: string) => `${from}>${to}`;

const ARIA = {
  "node.a11yDescription.default": "Press Enter to select this box. Move it with the arrow keys, delete it with Delete. Its menu connects it to others.",
  "edge.a11yDescription.default": "Press Enter to select this connection, and Delete to remove it.",
};

function Zoom({ onFit }: { onFit: () => void }) {
  const { zoom } = useViewport();
  const { zoomIn, zoomOut } = useReactFlow();
  return (
    <div className={styles.quietGroup} role="group" aria-label="Zoom">
      <ToolButton name="Zoom out" icon={MinusSignIcon} onClick={() => void zoomOut()} />
      <span className={styles.zoom} aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <ToolButton name="Zoom in" icon={PlusSignIcon} onClick={() => void zoomIn()} />
      <ToolButton name="Fit to screen" icon={FitToScreenIcon} onClick={onFit} />
    </div>
  );
}

function Board({ controls, arrangeFirst, onFlow, onMenu, title, tools, version, history, results, children }: Props) {
  const { flow, names, run, replay, trail, openFrom } = useEditing();
  const { fitView, setCenter, getZoom, screenToFlowPosition } = useReactFlow();
  const board = useRef<HTMLDivElement>(null);
  /** Selected once they are there. */
  const pick = useRef<string[] | null>(null);
  const toNodes = (before: Node[]) =>
    flow.boxes.map((b): Node => {
      const old = before.find((n) => n.id === b.id);
      return { ...old, id: b.id, type: "box", position: b.at!, data: NOTHING, ...(pick.current && { selected: pick.current.includes(b.id) }) };
    });
  const toEdges = (before: Edge[]) =>
    flow.lines.map(({ from, to, output }): Edge => ({ ...before.find((e) => e.id === lineId(from, to)), id: lineId(from, to), source: from, target: to, sourceHandle: output ?? null, type: "line" }));
  const [nodes, setNodes] = useState(() => toNodes([]));
  const [edges, setEdges] = useState(() => toEdges([]));
  useLayoutEffect(() => {
    setNodes(toNodes);
    setEdges(toEdges);
    pick.current = null;
    // Both read nothing but the flow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  const heights: Heights = Object.fromEntries(nodes.flatMap((n) => (n.measured?.height ? [[n.id, n.measured.height]] : [])));
  const chosen = nodes.filter((n) => n.selected && boxOf(flow, n.id)).map((n) => n.id);
  const lines = edges.filter((e) => e.selected);

  // After the new places are drawn.
  const fit = (replaying?: boolean) => setTimeout(() => void fitView({ ...fitOf(board.current), ...(replaying && { padding: { ...FIT.padding, left: 356 } }), duration: calm() ? 0 : 250 }), 30);

  const measured = flow.boxes.length > 0 && flow.boxes.every((b) => heights[b.id]);
  const toArrange = useRef(arrangeFirst);
  useEffect(() => {
    if (!measured) return;
    if (!toArrange.current) {
      // Boxes placed when they were less high or less wide make room.
      const next = giveRoom(spread(flow), flow.boxes.map((b) => b.id), heights);
      if (next !== flow) onFlow(next, { quiet: true });
      return;
    }
    toArrange.current = false;
    onFlow(arrange(flow, heights), { quiet: true });
    setTimeout(() => void fitView(fitOf(board.current)), 30);
    // Once, when the heights are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured]);

  // A box grows with its rules and when its numbers arrive. What a replay adds is gone when it ends, so nothing moves for it.
  const known = useRef<Heights>({});
  const tall = JSON.stringify(heights);
  useEffect(() => {
    if (replay) return;
    const grown = Object.keys(heights).filter((id) => heights[id] > (known.current[id] ?? Infinity));
    known.current = heights;
    const next = giveRoom(flow, grown, heights);
    if (next !== flow) onFlow(next, { quiet: true });
    // Only when a height changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tall, replay === null]);

  const latest = useRef({ flow, heights });
  latest.current = { flow, heights };
  // The first numbers make the boxes taller than they were when the canvas opened. For a moment after those the view follows.
  const opening = useRef<number | null>(null);
  const counted = run !== null;
  useEffect(() => {
    if (!counted || !measured || replay) return;
    opening.current ??= Date.now() + 1500;
    if (Date.now() > opening.current) return;
    const timer = setTimeout(() => {
      if (arrangeFirst) onFlow(arrange(latest.current.flow, latest.current.heights), { quiet: true });
      setTimeout(() => void fitView(fitOf(board.current)), 60);
    }, 60);
    return () => clearTimeout(timer);
    // Only when the numbers or new heights are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted, measured, tall]);

  const put = (body: Body, at: Spot, line?: { from?: string; to?: string; output?: Output }) => {
    const { flow: next, id } = add(flow, body, freeSpot(flow, heights, at, estimatedHeight(body)));
    pick.current = [id];
    onFlow(line?.from ? connect(next, line.from, id, line.output) : line?.to ? connect(next, id, line.to) : next);
    return id;
  };

  const offer = useData()?.offer ?? null;
  const middle = (): Spot => {
    const { left, top, width, height } = board.current!.getBoundingClientRect();
    const { x, y } = screenToFlowPosition({ x: left + width / 2, y: top + height / 2 });
    return { x: x - BOX_WIDTH / 2, y: y - 90 };
  };

  const jump = (id: string) => {
    const box = boxOf(flow, id);
    if (!box?.at) return;
    setNodes((all) => all.map((n) => ({ ...n, selected: n.id === id })));
    void setCenter(box.at.x + BOX_WIDTH / 2, box.at.y + (heights[id] ?? 200) / 2, { zoom: Math.max(getZoom(), 0.8), duration: calm() ? 0 : 250 });
    board.current!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };

  /** Everything, or only what may follow or lead to the kind at the other end of a line. */
  const offered = (kind: (k: Kind) => boolean, act: (body: Body) => void): MenuGroup[] =>
    NEW_BOXES.filter((g) => kind(g.kind)).map(({ label, options }) => ({ label, items: options.map(({ name, body }) => ({ name, ...(lacks(body, offer) && { off: true, more: NO_DATA }), act: () => act(body) })) }));

  const addMenu = (from: Element, kind?: Kind) =>
    onMenu({
      label: "Add a box",
      search: true,
      ...below(from),
      groups: offered(
        (k) => !kind || k === kind,
        (body) => {
          const id = put(body, middle());
          setTimeout(() => board.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }), 60);
        },
      ),
    });

  const copy = (ids: string[]) => {
    if (ids.length === 0) return;
    const done = duplicate(flow, ids, heights);
    pick.current = done.ids;
    onFlow(done.flow);
  };
  const drop = (ids: string[], cut: Edge[] = []) => {
    if (ids.length + cut.length === 0) return;
    onFlow(cut.reduce((f, e) => disconnect(f, e.source, e.target), remove(flow, ids)));
  };

  const boxMenu = (id: string, from: Element) => {
    const box = boxOf(flow, id)!;
    const others = flow.boxes.filter((b) => b.id !== id && fits(box.kind, b.kind));
    const place = below(from);
    /** A split has two such groups, one for each way out. */
    const leading = (label: string, output?: Output): MenuGroup => ({
      label,
      items: [
        ...others.flatMap((b) => {
          const on = flow.lines.some((l) => l.from === id && l.to === b.id && l.output === output);
          if (!on && cannotConnect(flow, id, b.id)) return [];
          return [{ name: names[b.id], on, act: () => onFlow(on ? disconnect(flow, id, b.id) : connect(flow, id, b.id, output)) }];
        }),
        {
          name: "A new box",
          act: () =>
            onMenu({
              label: "Connect to a new box",
              search: true,
              ...place,
              groups: offered(
                (k) => fits(box.kind, k),
                (body) => put(body, { x: box.at!.x + BOX_WIDTH + 90, y: box.at!.y }, { from: id, output }),
              ),
            }),
        },
      ],
    });
    onMenu({
      label: `${names[id]}: ${box.kind === "note" ? "copy" : "connect, copy"} or delete`,
      ...place,
      groups: [
        ...(box.kind === "action" || box.kind === "note" ? [] : isSplit(box) ? OUTPUTS.map(({ output, name }) => leading(`${name}: connect to`, output)) : [leading("Connect to")]),
        {
          label: "This box",
          items: [
            { name: "Duplicate", act: () => copy([id]) },
            { name: "Delete", act: () => drop([id]) },
          ],
        },
      ],
    });
  };

  const onConnectEnd: OnConnectEnd = (event, { isValid, fromNode, fromHandle, to }) => {
    if (isValid || !fromNode || !to) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    const backwards = fromHandle?.type === "target";
    const output = backwards ? undefined : ((fromHandle?.id ?? undefined) as Output | undefined);
    const under = document.elementFromPoint(point.clientX, point.clientY);
    // Anywhere on a box is as good as on its dot.
    const target = under?.closest(".react-flow__node")?.getAttribute("data-id");
    if (target) return target === fromNode.id ? undefined : onFlow(backwards ? connect(flow, target, fromNode.id) : connect(flow, fromNode.id, target, output));
    if (!under?.closest(".react-flow__pane")) return;
    if (backwards && !hasRoom(flow, fromNode.id)) return;
    const { kind } = boxOf(flow, fromNode.id)!;
    onMenu({
      label: "Add a connected box",
      search: true,
      at: { x: point.clientX, y: point.clientY },
      groups: offered(
        (k) => (backwards ? fits(k, kind) : fits(kind, k)),
        (body) => put(body, { x: backwards ? to.x - BOX_WIDTH : to.x, y: to.y - 60 }, backwards ? { to: fromNode.id } : { from: fromNode.id, output }),
      ),
    });
  };

  useEffect(() => {
    controls.current = { jump, add: (kind, from) => addMenu(from, kind), fit };
    return () => {
      controls.current = null;
    };
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const on = e.target as Element;
      if (on.closest("input, select, textarea, dialog, [role=menu]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && !on.closest("button, a")) drop(chosen, lines);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && chosen.length > 0) copy(chosen);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const shownNodes = useMemo(
    () =>
      nodes.map((n): Node => {
        const count = run?.boxes[n.id];
        const kind = boxOf(flow, n.id)?.kind;
        const said = !count ? "" : kind === "event" ? `, happened ${plural(count.arrived, "time")}` : kind === "logic" ? `, ${count.passed} of ${count.arrived} went on` : kind === "condition" ? `, ${count.passed} of ${count.arrived} passed` : `, ${plural(count.arrived, "event")}`;
        return { ...n, ariaLabel: `${names[n.id]}${said}` };
      }),
    [nodes, run, flow, names],
  );
  const areas = nodes.flatMap((n) => {
    const box = boxOf(flow, n.id);
    return box ? [{ ...n.position, width: widthOf(box), height: heights[n.id] ?? 0 }] : [];
  });
  const shownEdges = edges.map((e): Edge => {
    const lit = lineLit(trail, e.source, e.target, e.sourceHandle);
    const name = `${names[e.source]}${e.sourceHandle ? `, ${e.sourceHandle},` : ""} leads to ${names[e.target]}`;
    return { ...e, data: { boxes: areas, lit, name }, ariaLabel: name, className: `${lit ? styles.lit : styles.unlit} ${replay ? styles.drawn : ""}` };
  });
  const those = (id: string) => (chosen.includes(id) ? chosen : [id]);
  const acts: Acts = {
    menu: boxMenu,
    copy: (id) => copy(those(id)),
    drop: (id) => drop(those(id)),
    cut: (id) => drop([], edges.filter((e) => e.id === id)),
  };

  return (
    <BoxActs.Provider value={acts}>
      <div className={styles.board} ref={board}>
        <div className={styles.top}>
          {title}
          <div className={styles.actions}>
            <button type="button" className={styles.button} {...opens("menu-add", openFrom)} onClick={(e) => addMenu(e.currentTarget)}>
              Add box
            </button>
            {tools}
          </div>
        </div>
        <ReactFlow
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={NODES}
          edgeTypes={EDGES}
          connectionLineType={ConnectionLineType.SmoothStep}
          onNodesChange={(changes) => {
            setNodes((now) => changes.applyTo(now));
            // While a box is dragged only the canvas knows; where it is let go is a change to the flow.
            const ids = changes.getByType("position").filter((c) => !c.dragging).map((c) => c.id);
            if (ids.length === 0) return;
            const next = changes.applyTo(nodes);
            const places = Object.fromEntries(next.filter((n) => ids.includes(n.id)).map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
            if (Object.entries(places).some(([id, { x, y }]) => boxOf(flow, id)?.at?.x !== x || boxOf(flow, id)?.at?.y !== y)) onFlow(move(flow, places), { tag: `move ${ids.join()}` });
          }}
          onEdgesChange={(changes) => setEdges((now) => changes.applyTo(now))}
          onConnect={({ source, target, sourceHandle }) => onFlow(connect(flow, source, target, (sourceHandle ?? undefined) as Output | undefined))}
          onConnectEnd={onConnectEnd}
          isValidConnection={({ source, target }) => cannotConnect(flow, source, target) === null}
          connectionRadius={36}
          deleteKeyCode={null}
          connectOnClick={false}
          zoomOnDoubleClick={false}
          nodeDragThreshold={3}
          paneDragThreshold={3}
          minZoom={0.25}
          maxZoom={1.5}
          fitView
          fitViewOptions={FIT}
          forceColorMode="light"
          ariaLabelConfig={ARIA}
        >
          <Background gap={16} size={2} color="#E0E0DB" />
        </ReactFlow>
        {flow.boxes.length === 0 && (
          <div className={styles.start}>
            <p>Start with an event, then say what should happen after it.</p>
            <button type="button" className={styles.button} {...opens("menu-start", openFrom)} onClick={(e) => addMenu(e.currentTarget, "event")}>
              Add an event
            </button>
          </div>
        )}
        {children}
        <div className={styles.dock}>
          <div className={styles.quiet} role="toolbar" aria-label="Workflow tools">
            {version}
            <div className={styles.quietGroup}>
              <ToolButton
                name="Arrange"
                icon={FlowConnectionIcon}
                off={flow.boxes.length === 0}
                onClick={() => {
                  onFlow(arrange(flow, heights));
                  fit();
                }}
              />
            </div>
            {history}
            <Zoom onFit={() => fit()} />
          </div>
          {results}
        </div>
      </div>
    </BoxActs.Provider>
  );
}

/** The flow as boxes and lines to move around. The only part of the app that loads React Flow. */
export default function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Board {...props} />
    </ReactFlowProvider>
  );
}
