"use client";

import type { FundView } from "@/lib/fund/server";
import { Card, Empty, Label, Section, Tag } from "./ui";
import { MONO, dayLabel, nyDateTime, nyTime } from "./format";

const STATUS: Record<string, { text: string; tone: "neutral" | "good" | "bad" | "warn" | "accent" }> = {
  done: { text: "Done", tone: "good" },
  running: { text: "Running", tone: "accent" },
  failed: { text: "Failed", tone: "bad" },
  skipped: { text: "Skipped", tone: "warn" },
  due: { text: "Due", tone: "warn" },
  upcoming: { text: "Later", tone: "neutral" },
};

const DEPT_NAME: Record<string, string> = { data: "Data", macro: "Macro", research: "Research", quant: "Quant", pm: "PM", risk: "Risk", compliance: "Compliance", trading: "Trading", operations: "Operations", committee: "Committee", ir: "Investor Relations" };

/** Who the daily cap stopped, with the recorded reason ("Daily cap $15 reached: 09:15 PM, Risk and Compliance skipped ..."). */
function CapSkips({ view, skips }: { view: FundView; skips: FundView["schedule"]["slots"][number]["capSkipped"] }) {
  if (!skips.length) return null;
  const reason = skips[0]!.note.split(":")[0] || `Daily cap ${view.method.capLabel} reached`;
  return (
    <p className="mt-1 text-[12px] text-[#8a6a00]">
      {reason}, skipped: {skips.map((x) => view.agents.find((a) => a.id === x.agentId)?.name ?? x.agentId).join(", ")}
    </p>
  );
}

/** Stories in sectors whose analyst starts later, by sector. */
function NotCovered({ items }: { items: { sector: string; tickers: string[] }[] | undefined }) {
  if (!items?.length) return null;
  return <p className="mt-1 text-[12px] text-[#8a8a8a]">Not covered yet (analyst starts later): {items.map((n) => `${n.sector} ${n.tickers.join(", ")}`).join("; ")}</p>;
}

export default function Today({ view, now, onAgent }: { view: FundView; now: number; onAgent: (id: string, runId?: string) => void }) {
  const { slots, day } = view.schedule;
  const wakes = [...view.wakes].reverse().slice(0, 8);
  const sessionDay = slots.length > 0;
  return (
    <Section
      id="today"
      label={`Today, ${dayLabel(day)}`}
      title="The daily schedule"
      intro={
        <p>
          The office follows a New York schedule on trading days. Between the steps everyone rests, unless a high impact story arrives: then the analyst and the portfolio manager wake up, and Risk, Compliance and Trading follow if a trade is proposed.
        </p>
      }
    >
      {sessionDay ? (
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {slots.map((s) => {
            const st = STATUS[s.status] ?? STATUS.upcoming!;
            const runs = view.runs.filter((r) => s.runIds.includes(r.id));
            const isNext = s.status === "upcoming" && view.next.slot === s.id && view.next.day === day;
            const planned = s.atMs ? nyTime(s.atMs) : null;
            return (
              <li key={s.id}>
                <Card className={`h-full p-4 ${isNext ? "ring-1 ring-[#e8692c]/50" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#111]" style={{ fontFamily: MONO }}>
                      {s.ranAt ? nyTime(s.ranAt) : planned ?? s.id}
                    </span>
                    <Tag tone={st.tone}>{isNext ? "Next" : st.text}</Tag>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                    {s.ranAt
                      ? `planned ${planned ?? "after the close"}${s.lateMinutes ? `, ran ${s.lateMinutes} min late` : ", on time"}${s.manual ? ", started by hand" : ""}`
                      : s.status === "skipped"
                        ? `planned ${planned}, not run`
                        : "not run yet"}
                  </p>
                  <p className="mt-2 text-[14px] leading-snug text-[#333]">{s.label}</p>
                  <p className="mt-2 text-[12px] text-[#8a8a8a]">{s.departments.map((d) => DEPT_NAME[d] ?? d).join(", ")}</p>
                  {s.outcome ? <p className="mt-2 text-[12px] text-[#555]">{s.outcome}</p> : null}
                  {s.status === "skipped" && s.record?.note ? <p className="mt-2 text-[12px] text-[#555]">{s.record.note}</p> : null}
                  {s.record?.skippedAgents?.some((x) => x.reason === "no input today") ? (
                    <p className="mt-1 text-[12px] text-[#8a8a8a]">
                      No input today, did not run: {s.record.skippedAgents.filter((x) => x.reason === "no input today").map((x) => view.agents.find((a) => a.id === x.agentId)?.coverage?.[0] ?? x.agentId).join(", ")}
                    </p>
                  ) : null}
                  {s.record?.skippedAgents?.some((x) => x.reason === "starts later") ? (
                    <p className="mt-1 text-[12px] text-[#8a8a8a]">
                      {s.record.skippedAgents.filter((x) => x.reason === "starts later").length} analysts start later: {s.record.skippedAgents.filter((x) => x.reason === "starts later").map((x) => view.agents.find((a) => a.id === x.agentId)?.coverage?.[0] ?? x.agentId).join(", ")}
                    </p>
                  ) : null}
                  <NotCovered items={s.record?.notCovered} />
                  {s.record?.uncovered?.length ? <p className="mt-1 text-[12px] text-[#8a8a8a]">No sector known, not covered: {s.record.uncovered.join(", ")}</p> : null}
                  <CapSkips view={view} skips={s.capSkipped} />
                  {s.retries.length ? (
                    <p className="mt-1 text-[12px] text-[#555]">
                      Deferred orders offered again at {s.retries.map((r) => nyTime(r.at)).join(", ")}
                    </p>
                  ) : null}
                  {runs.length ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {runs.map((r) => {
                        const a = view.agents.find((x) => x.id === r.agentId);
                        return (
                          <button key={r.id} type="button" onClick={() => onAgent(r.agentId, r.id)} className="rounded-full border border-[#ececec] px-2 py-0.5 text-[11px] text-[#555] transition-colors hover:border-[#bbb] hover:text-[#111]">
                            {a?.name ?? r.agentId}, {nyTime(r.startedAt)}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty>The market is closed today. The next step is {view.next.label.toLowerCase()} on {dayLabel(view.next.day)} at {nyTime(view.next.atMs)} New York.</Empty>
      )}

      <div className="mt-10">
        <Label>News wake-ups</Label>
        {wakes.length ? (
          <ul className="mt-4 space-y-3">
            {wakes.map((w) => {
              const notCoveredOnly = w.status === "skipped" && !w.routedTo.length && Boolean(w.notCovered?.length);
              return (
              <li key={w.id}>
                <Card className="p-4">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8a8a8a]">
                    <span style={{ fontFamily: MONO }}>{nyDateTime(w.at)}</span>
                    <Tag tone={w.status === "done" ? "good" : w.status === "skipped" ? "warn" : "neutral"}>{w.status === "done" ? "Handled" : notCoveredOnly ? "Not covered yet" : w.status === "skipped" ? "Left for the morning" : "Queued"}</Tag>
                    {w.simulated ? <Tag tone="accent">Replayed story</Tag> : null}
                    {notCoveredOnly ? null : <span>
                      Woke:{" "}
                      {w.routedTo
                        .map((d) => (d === "research" && w.analysts?.length ? w.analysts.map((id) => view.agents.find((a) => a.id === id)?.name ?? id).join(", ") : DEPT_NAME[d] ?? d))
                        .join(", ")}
                    </span>}
                  </div>
                  <ul className="mt-2 space-y-1 text-[14px] text-[#333]">
                    {w.stories.slice(0, 5).map((s) => (
                      <li key={s.id}>
                        <span className="text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                          {s.id.split(":")[0]}{" "}
                        </span>
                        {s.label}
                      </li>
                    ))}
                    {w.stories.length > 5 ? <li className="text-[12px] text-[#8a8a8a]">and {w.stories.length - 5} more</li> : null}
                  </ul>
                  <p className="mt-2 text-[12px] text-[#8a8a8a]">{w.reason}</p>
                  <NotCovered items={w.notCovered} />
                  <CapSkips view={view} skips={w.capSkipped} />
                </Card>
              </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-[14px] text-[#8a8a8a]">No wake-ups yet. High impact stories during the session will show here with what they set in motion.</p>
        )}
      </div>
      <p className="sr-only">Updated {nyTime(now)} New York.</p>
    </Section>
  );
}
