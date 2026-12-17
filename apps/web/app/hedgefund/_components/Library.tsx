"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { FundView } from "@/lib/fund/server";
import type { FundDoc } from "../../../../../packages/engine/src/fund/types.ts";
import { byGeneralist } from "../../../../../packages/engine/src/fund/roster.ts";
import AgentAvatar from "./AgentAvatar";
import { Card, Empty, Label, Prose, Section, Tag } from "./ui";
import { MONO, factValue, money, nyDateTime, pct, signedPct, tidyMoney, titleCase } from "./format";

type TabId = "ideas" | "macro" | "data" | "committee" | "letters" | "reports" | "controls";

const TABS: [TabId, string, FundDoc["kind"][]][] = [
  ["ideas", "Ideas and tests", ["idea"]],
  ["macro", "Macro views", ["macro_view"]],
  ["data", "Data packs", ["data_pack"]],
  ["committee", "Committee", ["committee_minutes"]],
  ["letters", "Letters", ["letter"]],
  ["reports", "Daily reports", ["daily_report"]],
  ["controls", "Risk and compliance", ["risk_review", "compliance_record", "execution"]],
];

type Test = { test: string; label: string; condition: string; status: string; reason: string | null; horizonSessions: number; n: number; hitRate: number | null; wilsonLo: number | null; wilsonHi: number | null; pValue: number | null; meanSigned: number | null; meanLo: number | null; meanHi: number | null; baseRate: number | null; baseN: number; firstDate: string | null; lastDate: string | null };

const VERDICT_TONE: Record<string, "good" | "bad" | "warn" | "neutral"> = { supports: "good", contradicts: "bad", mixed: "warn", insufficient: "neutral" };

function Facts({ doc }: { doc: FundDoc }) {
  if (!doc.facts.length && !doc.sources.length) return null;
  return (
    <details className="mt-4 border-t border-[#f0f0f0] pt-3">
      <summary className="cursor-pointer text-[12px] text-[#555] hover:text-[#111]">
        Figures and sources ({doc.facts.length} figures, {doc.sources.length} sources)
      </summary>
      {doc.sources.length ? (
        <ul className="mt-3 space-y-1 text-[12px] text-[#444]">
          {doc.sources.map((s) => (
            <li key={s.id}>
              <span className="text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                {s.id}{" "}
              </span>
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer noopener" className="underline decoration-[#ccc] underline-offset-2 hover:decoration-[#111]">
                  {s.label}
                </a>
              ) : (
                s.label
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {doc.facts.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[12px]">
            <thead className="text-[10px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
              <tr>
                <th className="py-1 pr-3 font-normal">Figure</th>
                <th className="py-1 pr-3 font-normal">Value</th>
                <th className="py-1 pr-3 font-normal">Source</th>
                <th className="py-1 font-normal">As of</th>
              </tr>
            </thead>
            <tbody className="text-[#444]">
              {doc.facts.map((f) => (
                <tr key={f.id} className="border-t border-[#f4f4f4]">
                  <td className="py-1 pr-3">{f.label}</td>
                  <td className="py-1 pr-3 tabular-nums">{factValue(f)}</td>
                  <td className="py-1 pr-3 text-[#8a8a8a]">{f.source}</td>
                  <td className="py-1 text-[#8a8a8a]">{nyDateTime(f.asOf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  );
}

function TestsTable({ tests }: { tests: Test[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[620px] text-left text-[12px]">
        <thead className="text-[10px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
          <tr>
            <th className="py-1 pr-3 font-normal">Test</th>
            <th className="py-1 pr-3 text-right font-normal">Events</th>
            <th className="py-1 pr-3 text-right font-normal">Moved its way</th>
            <th className="py-1 pr-3 text-right font-normal">95% interval</th>
            <th className="py-1 pr-3 text-right font-normal">Base rate</th>
            <th className="py-1 pr-3 text-right font-normal">Mean move</th>
            <th className="py-1 text-right font-normal">p</th>
          </tr>
        </thead>
        <tbody className="text-[#444]">
          {tests.map((t) => (
            <tr key={t.test} className="border-t border-[#f4f4f4] align-top">
              <td className="py-1.5 pr-3">
                {t.label}
                <span className="block text-[11px] text-[#9a9a9a]">{t.status === "ok" ? t.condition : t.reason}</span>
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{t.status === "not_applicable" ? "n/a" : t.n}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{t.status === "ok" ? pct(t.hitRate) : "n/a"}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{t.status === "ok" ? `${pct(t.wilsonLo)} to ${pct(t.wilsonHi)}` : "n/a"}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{t.status === "ok" ? pct(t.baseRate) : "n/a"}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{t.status === "ok" ? signedPct(t.meanSigned) : "n/a"}</td>
              <td className="py-1.5 text-right tabular-nums">{t.status === "ok" && t.pValue !== null ? t.pValue.toFixed(3) : "n/a"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
        {label}
      </p>
      <div className="mt-1 text-[14px] text-[#333]">{children}</div>
    </div>
  );
}

function Body({ doc, view }: { doc: FundDoc; view: FundView }) {
  const b = doc.body as Record<string, unknown>;
  switch (doc.kind) {
    case "idea": {
      const reports = [...view.docs].reverse().filter((d) => d.kind === "quant_report" && d.body.ideaId === doc.id);
      const rep = reports.find((d) => d.status !== "superseded") ?? reports[0];
      const older = reports.filter((d) => d !== rep);
      const story = doc.sources.find((s) => s.id === b.triggerStoryId);
      return (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <Tag tone={b.direction === "long" ? "good" : "bad"}>{String(b.direction)}</Tag>
            <Tag>{String(b.ticker)}</Tag>
            <Tag>{String(b.horizon)} sessions</Tag>
            <Tag>{String(b.conviction)} conviction</Tag>
            <Tag>{titleCase(String(b.eventType))}</Tag>
            {b.wake ? <Tag tone="accent">wake-up</Tag> : null}
            {rep ? <Tag tone={VERDICT_TONE[String(rep.body.verdict)] ?? "neutral"}>quant: {String(rep.body.verdict)}</Tag> : null}
            {b.pmDecision === "passed" ? <Tag tone="warn">PM passed</Tag> : null}
          </div>
          {((b.corrections as { at: string; field: string; from: unknown; to: unknown; why: string }[] | undefined) ?? []).map((c, i) => (
            <p key={i} className="mt-2 text-[12px] text-[#8a6a00]">
              Corrected {nyDateTime(c.at)}: {c.field === "sectorEtf" ? "sector ETF" : c.field} {String(c.from)} to {String(c.to)}. {tidyMoney(c.why)}
            </p>
          ))}
          <Field label="Thesis">
            <Prose text={String(b.thesis ?? doc.summary)} />
          </Field>
          <Field label="What would kill it">
            <Prose text={String(b.killCriteria ?? "")} />
          </Field>
          {story ? (
            <Field label="Triggered by">
              {story.url ? (
                <a href={story.url} target="_blank" rel="noreferrer noopener" className="underline decoration-[#ccc] underline-offset-2 hover:decoration-[#111]">
                  {story.label}
                </a>
              ) : (
                story.label
              )}
              <span className="ml-2 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                {nyDateTime(story.asOf)}
              </span>
            </Field>
          ) : null}
          {rep ? (
            <Field label={`Quant test, ${view.agents.find((a) => a.id === rep.agentId)?.name ?? ""}, ${nyDateTime(rep.at)}${rep.body.supersedes ? ", retest" : ""}`}>
              {rep.body.retestReason ? <p className="mb-2 text-[12px] text-[#8a6a00]">Retest: {tidyMoney(String(rep.body.retestReason))}</p> : null}
              <Prose text={rep.summary} />
              <TestsTable tests={(rep.body.tests as Test[]) ?? []} />
              <p className="mt-2 text-[11px] text-[#9a9a9a]">Code&apos;s own reading: {String(rep.body.codeVerdict)}. Outcomes are moves against the sector ETF, entered at the open, using only events whose outcome was known before the test ran.</p>
            </Field>
          ) : null}
          {older.map((o) => (
            <details key={o.id} className="mt-3 rounded-lg border border-[#f0f0f0] bg-[#fcfcfc] p-3">
              <summary className="cursor-pointer text-[12px] text-[#555]">
                <Tag tone="warn">superseded</Tag> Earlier test, {nyDateTime(o.at)}: {String(o.body.verdict)}. {o.body.supersededWhy ? tidyMoney(String(o.body.supersededWhy)) : ""}
              </summary>
              <Prose text={o.summary} className="mt-2" />
              <TestsTable tests={(o.body.tests as Test[]) ?? []} />
            </details>
          ))}
        </>
      );
    }
    case "macro_view":
      return (
        <>
          <Field label="Overnight">
            <Prose text={String(b.overnight ?? "")} />
          </Field>
          {Array.isArray(b.tilts) && b.tilts.length ? (
            <Field label="Sector tilts">
              <ul className="space-y-1">
                {(b.tilts as { sector: string; tilt: string; why: string }[]).map((t) => (
                  <li key={t.sector}>
                    <Tag tone={t.tilt === "overweight" ? "good" : t.tilt === "underweight" ? "bad" : "neutral"}>{t.tilt}</Tag> <span className="font-medium">{t.sector}</span>: {tidyMoney(t.why)}
                  </li>
                ))}
              </ul>
            </Field>
          ) : null}
          {Array.isArray(b.risks) && b.risks.length ? (
            <Field label="What would change the view">
              <ul className="list-disc space-y-1 pl-5">
                {(b.risks as string[]).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </Field>
          ) : null}
        </>
      );
    case "data_pack": {
      const issues = [...((b.codeIssues as { severity: string; text: string }[]) ?? [])];
      const highlights = (b.highlights as { story_id: string; why: string }[]) ?? [];
      const stories = (b.stories as { id: string; ticker: string | null; headline: string; url: string }[]) ?? [];
      const counts = b.counts as Record<string, number> | undefined;
      return (
        <>
          {counts ? (
            <p className="mt-2 text-[13px] text-[#555]">
              {counts.high} high and {counts.mid} mid impact stories since the prior close, {counts.earnings} earnings reporters, {counts.held} positions held.
            </p>
          ) : null}
          <Field label="Data checks (code)">
            <ul className="space-y-1">
              {issues.map((i, k) => (
                <li key={k}>
                  <Tag tone={i.severity === "critical" ? "bad" : i.severity === "warning" ? "warn" : "neutral"}>{i.severity}</Tag> {tidyMoney(i.text)}
                </li>
              ))}
              {!issues.length ? <li>Every check passed.</li> : null}
            </ul>
          </Field>
          {highlights.length ? (
            <Field label="Highlighted for the analysts">
              <ul className="space-y-1.5">
                {highlights.map((h) => {
                  const s = stories.find((x) => x.id === h.story_id);
                  return (
                    <li key={h.story_id}>
                      <span className="font-medium">{s ? `${s.ticker ?? ""} ${s.headline}` : h.story_id}</span>
                      <span className="block text-[13px] text-[#555]">{tidyMoney(h.why)}</span>
                    </li>
                  );
                })}
              </ul>
            </Field>
          ) : null}
        </>
      );
    }
    case "committee_minutes": {
      const L = b.limits as Record<string, number> | undefined;
      const prev = b.previousLimits as Record<string, number> | undefined;
      const names: Record<string, [string, (v: number) => string]> = {
        maxPositionPct: ["Largest position", (v) => pct(v, 1)],
        maxGrossPct: ["Gross exposure", (v) => pct(v, 0)],
        maxShortPct: ["Short exposure", (v) => pct(v, 0)],
        maxSectorPct: ["One sector", (v) => pct(v, 0)],
        maxNames: ["Names held", (v) => String(v)],
        minCashPct: ["Least cash", (v) => pct(v, 1)],
        dailyLossLimitPct: ["Daily loss stop", (v) => pct(v, 1)],
        minPrice: ["Lowest share price", (v) => money(v, 2)],
        maxAdvPct: ["Share of daily dollar volume", (v) => pct(v, 1)],
        maxStressLossPct: ["Worst case per position", (v) => pct(v, 1)],
      };
      return (
        <>
          <Field label="Minutes">
            <Prose text={String(b.minutes ?? "")} />
          </Field>
          <Field label="Decisions">
            <ul className="list-disc space-y-1 pl-5">
              {((b.decisions as string[]) ?? []).map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </Field>
          {L ? (
            <Field label="Limits set">
              <table className="w-full max-w-md text-[13px]">
                <tbody>
                  {Object.entries(names).map(([k, [label, f]]) => (
                    <tr key={k} className="border-t border-[#f4f4f4]">
                      <td className="py-1 pr-3 text-[#555]">{label}</td>
                      <td className="py-1 text-right tabular-nums">
                        {prev && prev[k] !== L[k] ? <span className="mr-2 text-[#9a9a9a] line-through">{f(prev[k]!)}</span> : null}
                        {f(L[k]!)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Prose text={String(b.limitsRationale ?? "")} className="mt-3" />
              {((b.clampNotes as string[]) ?? []).length ? <p className="mt-2 text-[12px] text-[#8a6a00]">Code clamped: {(b.clampNotes as string[]).join(" ")}</p> : null}
            </Field>
          ) : null}
          {((b.questions as { ticker: string; question: string }[]) ?? []).length ? (
            <Field label="Questions for the PM">
              <ul className="space-y-1">
                {(b.questions as { ticker: string; question: string }[]).map((q, i) => (
                  <li key={i}>
                    {q.ticker ? <span className="font-medium">{q.ticker}: </span> : null}
                    {q.question}
                  </li>
                ))}
              </ul>
            </Field>
          ) : null}
        </>
      );
    }
    case "letter":
      return (
        <Field label={b.monthly ? "Monthly letter" : "Weekly letter"}>
          <Prose text={String(b.letter ?? "")} />
        </Field>
      );
    case "daily_report": {
      const nav = b.nav as { nav: number; dayReturn: number | null; spyDayReturn: number | null; fundReturn: number; spyReturn: number } | undefined;
      const issues = (b.issues as { severity: string; text: string }[]) ?? [];
      const scores = ((b.scoreboard as { ideaId: string; ticker: string; direction: string; signedReturn: number | null; signedAbnormal: number | null; sessions: number; traded: boolean }[]) ?? []).filter((s) => s.signedReturn !== null);
      return (
        <>
          {nav ? (
            <p className="mt-2 text-[13px] text-[#555]">
              Value {money(nav.nav)}; today {signedPct(nav.dayReturn)} against SPY {signedPct(nav.spyDayReturn)}; since inception {signedPct(nav.fundReturn)} against {signedPct(nav.spyReturn)}.
            </p>
          ) : null}
          <Field label="Reconciliation (code)">
            <ul className="space-y-1">
              {issues.map((i, k) => (
                <li key={k}>
                  <Tag tone={i.severity === "critical" ? "bad" : i.severity === "warning" ? "warn" : "good"}>{i.severity}</Tag> {tidyMoney(i.text)}
                </li>
              ))}
            </ul>
          </Field>
          {scores.length ? (
            <Field label="Idea scoreboard">
              <ul className="space-y-1 text-[13px]">
                {scores.map((s) => (
                  <li key={s.ideaId}>
                    <span className="font-medium">
                      {s.direction} {s.ticker}
                    </span>
                    : {signedPct(s.signedReturn)}, against its sector ETF {signedPct(s.signedAbnormal)} over {s.sessions} session{s.sessions === 1 ? "" : "s"}
                    {s.traded ? " (traded)" : " (not traded)"}
                  </li>
                ))}
              </ul>
            </Field>
          ) : null}
        </>
      );
    }
    default:
      return null;
  }
}

export function DocCard({ doc, view, onAgent }: { doc: FundDoc; view: FundView; onAgent: (id: string, runId?: string) => void }) {
  const a = view.agents.find((x) => x.id === doc.agentId);
  return (
    <Card as="article" className="min-w-0 scroll-mt-28 p-5">
      <div id={`doc-${doc.id}`} className="scroll-mt-28" />
      <div className="flex items-start gap-3">
        {a ? <AgentAvatar seed={a.id} name={a.name} size={40} className="shrink-0" /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
            {titleCase(doc.kind)}, {nyDateTime(doc.at)} New York
          </p>
          <h3 className="mt-0.5 text-[17px] font-medium leading-snug text-[#111]">{tidyMoney(doc.title)}</h3>
          {a ? (
            <button type="button" onClick={() => onAgent(a.id, doc.runId ?? undefined)} className="text-[12px] text-[#555] underline decoration-[#ddd] underline-offset-2 hover:text-[#111]">
              {a.name}, {byGeneralist(doc) ? "Research generalist on day 1, before the sector split" : a.title}: see the run
            </button>
          ) : null}
        </div>
      </div>
      {doc.kind !== "idea" ? <Prose text={doc.summary} className="mt-3" /> : null}
      <Body doc={doc} view={view} />
      <Facts doc={doc} />
    </Card>
  );
}

export default function Library({ view, onAgent }: { view: FundView; onAgent: (id: string, runId?: string) => void }) {
  const [tab, setTab] = useState<TabId>("ideas");
  // A link to a document (#doc-...) opens the tab that holds it.
  useEffect(() => {
    const go = () => {
      const id = window.location.hash.startsWith("#doc-") ? window.location.hash.slice(5) : null;
      const d = id ? view.docs.find((x) => x.id === id) : null;
      const t = d ? TABS.find((x) => x[2].includes(d.kind)) : null;
      if (t) {
        setTab(t[0]);
        requestAnimationFrame(() => document.getElementById(`doc-${id}`)?.scrollIntoView({ block: "start" }));
      }
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [view.docs]);
  const kinds = TABS.find((t) => t[0] === tab)![2];
  const docs = view.docs.filter((d) => kinds.includes(d.kind)).reverse().slice(0, 30);
  return (
    <Section
      id="research"
      label="Notes and letters"
      title="What the office wrote"
      intro={<p>Idea notes with their tests, macro views, data packs, committee minutes and limits, investor letters and daily reports. Every figure links to the data it came from, with the time it was known.</p>}
    >
      <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Document types">
        {TABS.map(([id, label, ks]) => {
          const n = view.docs.filter((d) => ks.includes(d.kind)).length;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${tab === id ? "border-[#111] bg-[#111] text-white" : "border-[#e2e2e2] bg-white text-[#555] hover:border-[#bbb]"}`}
            >
              {label} <span className="opacity-60">{n}</span>
            </button>
          );
        })}
      </div>
      {docs.length ? (
        <div className="grid max-w-4xl grid-cols-1 gap-4 [&>*]:min-w-0">
          {docs.map((d) => (
            <DocCard key={d.id} doc={d} view={view} onAgent={onAgent} />
          ))}
        </div>
      ) : (
        <Empty>Nothing here yet.</Empty>
      )}
      <Label className="mt-6">Showing the latest {Math.min(30, docs.length)}</Label>
    </Section>
  );
}
