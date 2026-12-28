"use client";

import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import FlowConnectionIcon from "@hugeicons/core-free-icons/FlowConnectionIcon";
import FitToScreenIcon from "@hugeicons/core-free-icons/FitToScreenIcon";
import MinusSignIcon from "@hugeicons/core-free-icons/MinusSignIcon";
import MoreHorizontalIcon from "@hugeicons/core-free-icons/MoreHorizontalIcon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { Background, BaseEdge, ConnectionLineType, Handle, Position, ReactFlow, ReactFlowProvider, useConnection, useReactFlow, useViewport, useViewportStore, type Edge, type EdgeProps, type Node, type NodeProps, type OnConnectEnd } from "@xyflow/react";
import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import shared from "../portfolio.module.css";
import BoxCard from "./BoxCard";
import { below, opens, type MenuGroup, type MenuState } from "./Menu";
import { NO_DATA, plural } from "./Numbers";
import ToolButton from "./ToolButton";
import { useData } from "./data";
import { lineLit, useEditing } from "./editing";
import { BOX_WIDTH, NEW_BOXES, add, arrange, boxOf, cannotConnect, connect, disconnect, duplicate, estimatedHeight, fits, freeSpot, giveRoom, hasRoom, isSplit, lacks, move, remove, rounded, route, type Heights } from "./flow";
import type { Body, Flow, Kind, Output, Spot } from "./model";
import styles from "./workflows.module.css";

/** What the header and the replay ask of whatever shows the boxes. */
export type Controls = {
  jump: (id: string) => void;
  add: (kind: Kind, from: Element) => void;
  /** Shows all boxes. A replay needs room for its panel and for what it adds to the boxes. */
  fit: (replaying?: boolean) => void;
  /** The same, once the canvas has the new size it is about to get. */
  refit: (replaying: boolean) => void;
};

type Props = {
  controls: MutableRefObject<Controls | null>;
  /** Boxes that had no place yet are arranged again once their heights are known. */
  arrangeFirst: boolean;
  onFlow: (flow: Flow, options?: { tag?: string; quiet?: boolean }) => void;
  onMenu: (menu: MenuState) => void;
  /** Buttons at the start and the end of the toolbar that do not belong to the canvas. */
  tools: ReactNode;
  history: ReactNode;
  children?: ReactNode;
};

const NOTHING = {};
const FIT = { padding: "40px", maxZoom: 1 } as const;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Opens the menu of one box, from the button in it. */
const BoxMenu = createContext<(id: string, from: Element) => void>(() => {});

const OUTPUTS: { output: Output; name: string; top: string }[] = [
  { output: "yes", name: "Yes", top: "34%" },
  { output: "no", name: "No", top: "66%" },
];

function BoxNode({ id }: NodeProps) {
  const { flow, names, openFrom } = useEditing();
  const openMenu = useContext(BoxMenu);
  // While a line is being drawn, boxes it cannot end at fade.
  const from = useConnection((c) => (c.inProgress ? c.fromNode.id : null));
  const backwards = useConnection((c) => c.inProgress && c.fromHandle.type === "target");
  const box = boxOf(flow, id);
  if (!box) return null;
  const faded = from !== null && from !== id && (backwards ? cannotConnect(flow, id, from) : cannotConnect(flow, from, id)) !== null;
  return (
    <div className={styles.node} data-faded={faded || undefined}>
      {box.kind !== "event" && box.kind !== "note" && <Handle type="target" position={Position.Left} className={styles.handle} aria-hidden />}
      <BoxCard
        box={box}
        menu={
          <button type="button" className={`${shared.small} nodrag nopan`} aria-label={`${names[id]}: ${box.kind === "note" ? "copy" : "connect, copy"} or delete`} {...opens(`menu-${id}`, openFrom)} onClick={(e) => openMenu(id, e.currentTarget)}>
            <HugeiconsIcon icon={MoreHorizontalIcon} size={16} strokeWidth={2} />
          </button>
        }
      />
      {isSplit(box)
        ? OUTPUTS.map(({ output, name, top }) => (
            <Fragment key={output}>
              <Handle id={output} type="source" position={Position.Right} className={styles.handle} style={{ top }} aria-hidden />
              <span className={styles.output} style={{ top }} aria-hidden>
                {name}
              </span>
            </Fragment>
          ))
        : box.kind !== "action" && box.kind !== "note" && <Handle type="source" position={Position.Right} className={styles.handle} aria-hidden />}
    </div>
  );
}

const NODES = { box: BoxNode };

/** Runs around the boxes in its way, wherever they are moved. */
function LineEdge({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<{ boxes: Parameters<typeof route>[2] }>>) {
  return <BaseEdge path={rounded(route({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, data?.boxes ?? []), 16)} interactionWidth={18} />;
}

const EDGES = { line: LineEdge };

const lineId = (from: string, to: string) => `${from}>${to}`;

const ARIA = {
  "node.a11yDescription.default": "Press Enter to select this box. Move it with the arrow keys, delete it with Delete. Its menu connects it to others.",
  "edge.a11yDescription.default": "Press Enter to select this connection, and Delete to remove it.",
};

const Icon = ({ icon }: { icon: typeof PlusSignIcon }) => <HugeiconsIcon icon={icon} size={14} strokeWidth={1.75} />;

function Zoom({ onFit }: { onFit: () => void }) {
  const { zoom } = useViewport();
  const { zoomIn, zoomOut } = useReactFlow();
  return (
    <div className={`${shared.joined} ${styles.tools}`} role="group" aria-label="Zoom">
      <ToolButton name="Zoom out" icon={MinusSignIcon} onClick={() => void zoomOut()} />
      <span className={styles.zoom} aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <ToolButton name="Zoom in" icon={PlusSignIcon} onClick={() => void zoomIn()} />
      <ToolButton name="Fit to screen" icon={FitToScreenIcon} onClick={onFit} />
    </div>
  );
}

function Board({ controls, arrangeFirst, onFlow, onMenu, tools, history, children }: Props) {
  const { flow, names, run, replay, openFrom } = useEditing();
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
  const fit = (replaying?: boolean) => setTimeout(() => void fitView({ ...FIT, ...(replaying && { padding: { top: 24, right: 24, bottom: 110, left: 344 } }), duration: calm() ? 0 : 250 }), 30);

  const measured = flow.boxes.length > 0 && flow.boxes.every((b) => heights[b.id]);
  const toArrange = useRef(arrangeFirst);
  useEffect(() => {
    if (!measured || !toArrange.current) return;
    toArrange.current = false;
    onFlow(arrange(flow, heights), { quiet: true });
    setTimeout(() => void fitView(FIT), 30);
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

  // The first numbers make the boxes taller than they were when the canvas opened.
  const shown = useRef(false);
  useEffect(() => {
    if (!run || shown.current) return;
    shown.current = true;
    if (!replay) setTimeout(() => void fitView(FIT), 80);
    // Once, when they are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const room = useViewportStore((s) => s.height);
  const awaiting = useRef<{ replaying: boolean } | null>(null);
  useEffect(() => {
    if (!awaiting.current) return;
    fit(awaiting.current.replaying);
    awaiting.current = null;
    // Only when the canvas changes its size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);
  const refit = (replaying: boolean) => {
    awaiting.current = { replaying };
  };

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
    controls.current = { jump, add: (kind, from) => addMenu(from, kind), fit, refit };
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
  const areas = nodes.map((n) => ({ ...n.position, width: BOX_WIDTH, height: heights[n.id] ?? 0 }));
  const shownEdges = edges.map((e): Edge => ({ ...e, data: { boxes: areas }, ariaLabel: `${names[e.source]}${e.sourceHandle ? `, ${e.sourceHandle},` : ""} leads to ${names[e.target]}`, className: lineLit(replay, e.source, e.target, e.sourceHandle) ? styles.lit : replay ? styles.unlit : undefined }));

  return (
    <BoxMenu.Provider value={boxMenu}>
      <div className={styles.toolbar} role="toolbar" aria-label="Workflow tools">
        <div className={styles.toolGroup}>
          <button type="button" className={shared.filter} {...opens("menu-add", openFrom)} onClick={(e) => addMenu(e.currentTarget)}>
            <Icon icon={PlusSignIcon} />
            Add box
          </button>
          <button
            type="button"
            className={shared.filter}
            aria-disabled={flow.boxes.length === 0 || undefined}
            onClick={() => {
              if (flow.boxes.length === 0) return;
              onFlow(arrange(flow, heights));
              fit();
            }}
          >
            <Icon icon={FlowConnectionIcon} />
            Arrange
          </button>
          {tools}
        </div>
        <div className={styles.toolGroup}>
          {history}
          <div className={`${shared.joined} ${styles.tools}`} role="group" aria-label="Selected">
            <ToolButton name="Duplicate" keys="Ctrl D" icon={Copy01Icon} off={chosen.length === 0} onClick={() => copy(chosen)} />
            <ToolButton name="Delete" keys="Delete" icon={Delete02Icon} off={chosen.length + lines.length === 0} onClick={() => drop(chosen, lines)} />
          </div>
          <Zoom onFit={() => fit()} />
        </div>
      </div>
      <div className={styles.board} ref={board}>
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
          <Background gap={22} size={1.4} color="#d3d3cf" />
        </ReactFlow>
        {flow.boxes.length === 0 && (
          <div className={styles.start}>
            <p>Start with an event, then say what should happen after it.</p>
            <button type="button" className={shared.filter} {...opens("menu-start", openFrom)} onClick={(e) => addMenu(e.currentTarget, "event")}>
              <Icon icon={PlusSignIcon} />
              Add an event
            </button>
          </div>
        )}
        {children}
      </div>
    </BoxMenu.Provider>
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
