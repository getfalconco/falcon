"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { pctWord, type DuoConfig } from "@/lib/admin/duo/shared";
import { PAPER_LABEL } from "../../../../../../packages/engine/src/office/types";
import { DOC_KIND_LABEL, FIELDS, WEEKDAYS } from "./fields";
import { ChipToggle, FieldRow, Fields, Group, HAIR, INPUT, MONO, SectionHead, SMALL_BUTTON, useEditor } from "./ui";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/* ------------------------------------------------------------------ switches */

export function SwitchesSection() {
  return (
    <>
      <SectionHead title="Switches" lead="Turn parts of the workflow on or off. Off parts are skipped by code; nothing else changes. The master switch decides whether Duo runs at all." />
      <Group title="Duo as a whole">
        <Fields paths={["switches.master"]} />
      </Group>
      <Group title="Which rounds run">
        <Fields paths={["switches.builds", "switches.eventRounds", "switches.weeklyReview"]} />
      </Group>
      <Group title="What code allows in a round">
        <Fields paths={["switches.newBuys", "switches.styleBlend", "switches.riskBandInRounds", "switches.keepThesisNames"]} />
      </Group>
      <Group title="After the decision">
        <Fields paths={["switches.compliance", "switches.feedPosts"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ schedule */

const listWords = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "Builds run on market days from 10:00 to 30 minutes before the close, New York time. Weekly review on Wednesday from 11:00." */
export function scheduleSentence(c: DuoConfig): string {
  const s = c.schedule;
  const parts: string[] = [];
  parts.push(
    c.switches.builds
      ? `Builds run on market days from ${s.buildStart} to ${s.endBeforeCloseMin ? `${s.endBeforeCloseMin} minutes before the close` : "the close"}, New York time.`
      : "Builds are switched off.",
  );
  if (!c.switches.weeklyReview) parts.push("The weekly review is switched off.");
  else if (!s.reviewWeekdays.length) parts.push("No weekly review day is set.");
  else parts.push(`Weekly review on ${listWords(s.reviewWeekdays.map((d) => WEEKDAYS[d]!))} from ${s.reviewStart}${s.reviewNextDayOnHoliday ? ", or the next session day after a holiday" : ""}.`);
  if (!c.switches.eventRounds) parts.push("Event rounds are switched off.");
  else if (!s.eventTriggerKinds.length) parts.push("No document kind sets off an event round.");
  else parts.push(`An event round runs when a ${listWords(s.eventTriggerKinds.map((k) => (DOC_KIND_LABEL[k] ?? k).toLowerCase()))} clears on a held name, once a day at most.`);
  return parts.join(" ");
}

function WeekdaysField() {
  const ed = useEditor();
  const days = ed.draft.schedule.reviewWeekdays;
  const toggle = (d: number) => ed.set("schedule.reviewWeekdays", days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort());
  return (
    <FieldRow
      path="schedule.reviewWeekdays"
      meta={FIELDS["schedule.reviewWeekdays"]!}
      control={
        <div className="flex flex-wrap gap-1">
          {WEEKDAYS.map((w, d) => (
            <ChipToggle key={w} on={days.includes(d)} onClick={() => toggle(d)} disabled={ed.readOnly} title={w}>
              {w.slice(0, 3)}
            </ChipToggle>
          ))}
        </div>
      }
    />
  );
}

function KindsField({ path }: { path: "schedule.eventTriggerKinds" | "schedule.researchKinds" }) {
  const ed = useEditor();
  const key = path.split(".")[1] as "eventTriggerKinds" | "researchKinds";
  const kinds = ed.draft.schedule[key];
  const toggle = (k: string) => ed.set(path, kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]);
  return (
    <FieldRow
      path={path}
      meta={FIELDS[path]!}
      control={
        <div className="flex flex-wrap gap-1">
          {ed.data.docKinds.map((k) => (
            <ChipToggle key={k} on={kinds.includes(k)} onClick={() => toggle(k)} disabled={ed.readOnly} title={k}>
              {DOC_KIND_LABEL[k] ?? k}
            </ChipToggle>
          ))}
        </div>
      }
    />
  );
}

export function ScheduleSection() {
  const ed = useEditor();
  return (
    <>
      <SectionHead title="Schedule and triggers" lead="When rounds are queued. The scheduled function runs every 10 minutes on NYSE session days; holidays and early closes come from the market calendar." />
      <div className={`border-b ${HAIR} bg-line/[0.02] px-6 py-3 text-fs-13 leading-relaxed text-fore-2`}>{scheduleSentence(ed.draft)}</div>
      <Group title="Build window" lead="A build job is queued for every started book that is not built yet, once a day at most.">
        <Fields paths={["schedule.buildStart", "schedule.endBeforeCloseMin"]} />
      </Group>
      <Group title="Weekly review" lead="A review job is queued for every built book on these days. The window ends with the build window, before the close.">
        <div className={`divide-y divide-line/[0.08]`}>
          <WeekdaysField />
          <Fields paths={["schedule.reviewStart", "schedule.reviewNextDayOnHoliday"]} />
        </div>
      </Group>
      <Group title="Event rounds and research" lead="One event round a member a day at most, whatever number of documents arrive.">
        <div className={`divide-y divide-line/[0.08]`}>
          <KindsField path="schedule.eventTriggerKinds" />
          <KindsField path="schedule.researchKinds" />
        </div>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ inputs */

export function InputsSection() {
  return (
    <>
      <SectionHead title="Inputs" lead="What each round reads before the model call: how far back, how many documents, how much of each, and which sections of the material are included." />
      <Group title="Decision rounds" lead="Event rounds read today's research on held names; the weekly review reads the lookback below.">
        <Fields paths={["inputs.decisionResearch", "inputs.decisionMacro", "inputs.decisionRiskBrief", "inputs.reviewLookbackDays", "inputs.reviewDocLimit", "inputs.decisionDocChars"]} />
      </Group>
      <Group title="Build round">
        <Fields paths={["inputs.buildResearch", "inputs.buildResearchDays", "inputs.buildDocLimit", "inputs.buildDocChars", "inputs.buildMacro", "inputs.buildMacroDays", "inputs.buildMacroChars"]} />
      </Group>
      <Group title="Both">
        <Fields paths={["inputs.riskBriefDays", "inputs.factsPerDoc"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ limits */

export function LimitsSection() {
  const ed = useEditor();
  const l = ed.draft.limits;
  return (
    <>
      <SectionHead title="Limits" lead="Hard limits code applies after the model answers. The model is told the caps through its prompt; code clips orders to them whatever it says." />
      <div className={`border-b ${HAIR} bg-line/[0.02] px-6 py-3 text-fs-13 leading-relaxed text-fore-2`}>
        A book makes at most {l.tradesPerDay} decision trades a day and {l.tradesPerWeek} in 7 days. One name stays under {pctWord(l.maxPositionPct)} of the book and one sector under {pctWord(l.maxSectorPct)}. The build holds {l.buildMinNames} to {l.buildMaxNames} names with at
        most {l.buildMaxFills} fills on its day. On a $100,000 book no order is smaller than {usd(Math.max(100_000 * l.minTradePct, l.minTradeUsd))}.
      </div>
      <Group title="Trade counts" lead="The database's fill guard (migration 20261230_office_config.sql) reads these same values, so both code and the database hold them.">
        <Fields paths={["limits.tradesPerDay", "limits.tradesPerWeek"]} />
      </Group>
      <Group title="Caps">
        <Fields paths={["limits.maxPositionPct", "limits.maxSectorPct"]} />
      </Group>
      <Group title="Build">
        <Fields paths={["limits.buildMinNames", "limits.buildMaxNames", "limits.buildMaxFills"]} />
      </Group>
      <Group title="Smallest trade">
        <Fields paths={["limits.minTradePct", "limits.minTradeUsd"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ sizing */

export function SizingSection() {
  const ed = useEditor();
  const s = ed.draft.sizing;
  const u = s.buildUnits;
  return (
    <>
      <SectionHead title="Sizing" lead="The model never writes amounts: it answers with words, and code turns each word into a share of the book, then clips it to the limits." />
      <Group title="Decision rounds: size words" lead={`On a $100,000 book: small moves ${usd(100_000 * s.decision.small)}, medium ${usd(100_000 * s.decision.medium)}, large ${usd(100_000 * s.decision.large)}.`}>
        <Fields paths={["sizing.decision.small", "sizing.decision.medium", "sizing.decision.large"]} />
      </Group>
      <Group
        title="Build: weight words"
        lead={`Units are relative: with these values a core name gets ${(u.core / u.small).toFixed(1)} times a small one and a standard name ${(u.standard / u.small).toFixed(1)} times. Weights are water-filled under the position and sector caps.`}
      >
        <Fields paths={["sizing.buildUnits.small", "sizing.buildUnits.standard", "sizing.buildUnits.core"]} />
      </Group>
      <Group title="Build: cash words" lead="The build answers low, medium or high cash; the prompt asks it to stay near the copy's cash.">
        <Fields paths={["sizing.cash.low", "sizing.cash.medium", "sizing.cash.high"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ style */

export function StyleSection() {
  const ed = useEditor();
  const st = ed.draft.style;
  return (
    <>
      <SectionHead title="Style" lead="How close Duo stays to the member's own portfolio. Code measures the portfolio's volatility and sector mix and scales plans back toward the copy." />
      <div className={`border-b ${HAIR} bg-line/[0.02] px-6 py-3 text-fs-13 leading-relaxed text-fore-2`}>
        If the copy&apos;s volatility is 20%, plans stay between {pctWord(0.2 * (1 - st.riskBand) < 0 ? 0 : 0.2 * (1 - st.riskBand))} and {pctWord(0.2 * (1 + st.riskBand))}. The build moves at most {pctWord(st.sectorShift)} of the book between sector groups.
        {!ed.draft.switches.styleBlend ? " The style blend switch is off, so the build is not scaled back." : ""}
        {!ed.draft.switches.riskBandInRounds ? " The risk band is not applied in decision rounds." : ""}
      </div>
      <Group>
        <Fields paths={["style.riskBand", "style.sectorShift"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ candidates */

function TickersField() {
  const ed = useEditor();
  const funds = ed.draft.candidates.coreFunds;
  const [text, setText] = useState("");
  const add = () => {
    const more = text
      .split(/[\s,;]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (!more.length) return;
    ed.set("candidates.coreFunds", [...new Set([...funds, ...more])]);
    setText("");
  };
  const bad = funds.filter((t) => !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t));
  return (
    <FieldRow
      path="candidates.coreFunds"
      meta={FIELDS["candidates.coreFunds"]!}
      wide
      control={
        <div className="w-full">
          <div className="flex flex-wrap gap-1">
            {funds.map((t) => (
              <span key={t} className={`inline-flex h-7 items-center gap-1 rounded-lg border pl-2 pr-1 text-fs-12.5 ${bad.includes(t) ? "border-[#e8b48a] bg-orange-50" : "border-line/[0.12] bg-surface"}`} style={{ fontFamily: MONO }}>
                {t}
                {!ed.readOnly ? (
                  <button type="button" aria-label={`Remove ${t}`} onClick={() => ed.set("candidates.coreFunds", funds.filter((x) => x !== t))} className="inline-flex h-5 w-5 items-center justify-center rounded text-faint hover:bg-line/[0.06] hover:text-fore">
                    <X width={12} height={12} strokeWidth={2} aria-hidden />
                  </button>
                ) : null}
              </span>
            ))}
            {!funds.length ? <span className="text-fs-12.5 text-quiet">No core funds.</span> : null}
          </div>
          {!ed.readOnly ? (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                aria-label="Add tickers"
                value={text}
                placeholder="Add tickers, like VOO, SCHD"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    add();
                  }
                }}
                className={`${INPUT} w-[260px]`}
                style={{ fontFamily: MONO }}
              />
              <button type="button" className={SMALL_BUTTON} onClick={add} disabled={!text.trim()}>
                Add
              </button>
              <span className="text-fs-11.5 tabular-nums text-faint">{funds.length} / 100</span>
            </div>
          ) : null}
        </div>
      }
    />
  );
}

export function CandidatesSection() {
  return (
    <>
      <SectionHead title="Candidates" lead="What the model may pick from besides the names already held: the largest US stocks in the member's kinds of assets, and a fixed list of funds. Fewer candidates means a shorter, cheaper prompt." />
      <Group>
        <div className="divide-y divide-line/[0.08]">
          <Fields paths={["candidates.buildStocks", "candidates.roundStocks"]} />
          <TickersField />
        </div>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ execution */

export function ExecutionSection() {
  return (
    <>
      <SectionHead title="Execution timing" lead="How fills run once a round has its orders: a fresh quote per order, and the time budget of the queue steps that do the work." />
      <Group>
        <Fields paths={["execution.maxQuoteAgeMin", "execution.buildStepMs", "execution.fillMinMs"]} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ copy */

export function CopySection() {
  const ed = useEditor();
  const c = ed.draft.copy;
  return (
    <>
      <SectionHead title="Member-facing copy" lead="Words members read. The paper label and the trade documents' disclaimers are fixed in code and are not edited here." />
      <Group>
        <Fields paths={["copy.displayName", "copy.buildPostTitle", "copy.buildPostOutro"]} />
      </Group>
      <Group title="Build post preview">
        <div className={`max-w-[520px] rounded-xl border ${HAIR} px-4 py-3`}>
          <div className="text-fs-14 font-medium text-fore">{c.buildPostTitle.replace(/\{\{\s*duo\s*\}\}/g, c.displayName)}</div>
          <div className="mt-1 text-fs-12.5 text-quiet">The build&apos;s view and its trades go here, every figure from code.</div>
          {c.buildPostOutro ? <div className="mt-2 text-fs-13 text-fore-2">{c.buildPostOutro}</div> : null}
          <div className="mt-2 text-fs-11.5 text-faint">{PAPER_LABEL}</div>
        </div>
      </Group>
    </>
  );
}
