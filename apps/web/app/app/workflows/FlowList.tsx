"use client";

import ArrowDown02Icon from "@hugeicons/core-free-icons/ArrowDown02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, type MutableRefObject, type ReactNode } from "react";
import BoxCard from "./BoxCard";
import type { Controls } from "./Canvas";
import { useEditing } from "./editing";
import { inOrder, isSplit } from "./flow";
import type { Output } from "./model";
import styles from "./workflows.module.css";

/** The flow on a phone: its boxes from the first to the last, with where each one leads. Values can be edited, lines cannot. */
export default function FlowList({ controls, title, tools, version, history, results, children }: { controls: MutableRefObject<Controls | null>; title: ReactNode; tools: ReactNode; version: ReactNode; history: ReactNode; results: ReactNode; children?: ReactNode }) {
  const { flow, names, replay } = useEditing();
  const list = useRef<HTMLDivElement>(null);
  const show = (id: string, block: ScrollLogicalPosition) => {
    const box = list.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    box?.scrollIntoView({ block, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    return box;
  };
  useEffect(() => {
    controls.current = { jump: (id) => show(id, "center")?.focus({ preventScroll: true }), add: () => list.current?.querySelector<HTMLElement>("[data-larger]")?.focus(), fit: () => {} };
    return () => {
      controls.current = null;
    };
  });
  // The replay takes the reader along, to the end of each box, where it says what happened.
  const now = replay?.way.steps[replay.shown - 1]?.box;
  useEffect(() => {
    if (now) show(now, "end");
  }, [now]);

  return (
    <div className={styles.phone}>
      <div className={styles.phoneTop}>
        {title}
        <div className={styles.phoneTools} role="toolbar" aria-label="Workflow tools">
          {version}
          {history}
          <div className={styles.actions}>{tools}</div>
        </div>
      </div>
      {children}
      <div className={styles.list} ref={list}>
        {inOrder(flow).map((box) => {
          const next = (output?: Output) => {
            const to = flow.lines.filter((l) => l.from === box.id && l.output === output).map((l) => names[l.to]);
            return to.length > 0 ? `then ${to.join(" and ")}` : "leads nowhere yet";
          };
          const words = isSplit(box) ? `Yes: ${next("yes")}. No: ${next("no")}` : next().replace(/^./, (c) => c.toUpperCase());
          return (
            <div key={box.id} data-id={box.id} tabIndex={-1} className={styles.listed}>
              <BoxCard box={box}>
                {box.kind !== "action" && box.kind !== "note" && (
                  <p className={styles.next}>
                    <HugeiconsIcon icon={ArrowDown02Icon} size={13} strokeWidth={2} aria-hidden />
                    {words}
                  </p>
                )}
              </BoxCard>
            </div>
          );
        })}
        <p className={styles.larger} data-larger tabIndex={-1}>
          {flow.boxes.length === 0 ? "This workflow is empty. " : ""}Open it on a larger screen to add, connect or remove boxes.
        </p>
      </div>
      {results}
    </div>
  );
}
