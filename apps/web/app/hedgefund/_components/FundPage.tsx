"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FundView } from "@/lib/fund/server";
import AgentDrawer from "./AgentDrawer";
import Experiment from "./Experiment";
import Feed from "./Feed";
import FlowDiagram from "./FlowDiagram";
import Hero from "./Hero";
import Library from "./Library";
import Method from "./Method";
import Office from "./Office";
import Portfolio from "./Portfolio";
import Today from "./Today";
import { MONO } from "./format";
import { DocTitles } from "./ui";

const POLL_MS = 30_000;

const NAV = [
  ["today", "Today"],
  ["office", "The office"],
  ["flow", "How work flows"],
  ["activity", "Activity"],
  ["portfolio", "Portfolio"],
  ["research", "Notes and letters"],
  ["experiment", "The experiment"],
  ["method", "Rules"],
] as const;

export default function FundPage({ initial }: { initial: FundView }) {
  const [view, setView] = useState(initial);
  const [now, setNow] = useState(() => Date.parse(initial.generatedAt));
  const [agentId, setAgentId] = useState<string | null>(null);
  const [focusRun, setFocusRun] = useState<string | null>(null);
  const version = useRef(initial.version);

  const refresh = useCallback(async () => {
    try {
      const v = (await (await fetch("/api/hedgefund?v=1", { cache: "no-store" })).json()) as { version: string };
      if (v.version === version.current) return;
      const next = (await (await fetch("/api/hedgefund", { cache: "no-store" })).json()) as FundView;
      version.current = next.version;
      setView(next);
    } catch {
      // Offline or a deploy in progress: keep what is shown and try again later.
    }
  }, []);

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => {
      setNow(Date.now());
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    const onVis = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);

  const openAgent = useCallback((id: string, runId?: string) => {
    setAgentId(id);
    setFocusRun(runId ?? null);
  }, []);

  const titles = useMemo(() => new Map(view.docs.map((d) => [d.id, d.title])), [view.docs]);

  return (
    <DocTitles.Provider value={titles}>
    <main className="mx-auto max-w-7xl px-5 pb-24 pt-28 sm:px-10 sm:pt-32">
      <Hero view={view} now={now} />
      <nav aria-label="Sections" className="sticky top-12 z-20 sm:top-14 -mx-5 mt-12 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-y border-[#ececec] bg-[#fdfdfd]/90 px-5 backdrop-blur sm:-mx-10 sm:px-10">
        <ul className="flex gap-6 whitespace-nowrap py-3 text-[12px] uppercase tracking-[0.08em] text-[#8a8a8a]" style={{ fontFamily: MONO }}>
          {NAV.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="transition-colors hover:text-[#111] focus-visible:text-[#111] focus-visible:outline-none">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <Today view={view} now={now} onAgent={openAgent} />
      <Office view={view} now={now} onAgent={openAgent} />
      <FlowDiagram view={view} now={now} onAgent={openAgent} />
      <Feed view={view} now={now} onAgent={openAgent} />
      <Portfolio view={view} />
      <Library view={view} onAgent={openAgent} />
      <Experiment view={view} />
      <Method view={view} />
      <AgentDrawer view={view} agentId={agentId} focusRun={focusRun} now={now} onClose={() => setAgentId(null)} onAgent={openAgent} />
    </main>
    </DocTitles.Provider>
  );
}
