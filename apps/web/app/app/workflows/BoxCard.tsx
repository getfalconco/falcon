"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Coins01Icon from "@hugeicons/core-free-icons/Coins01Icon";
import FilterIcon from "@hugeicons/core-free-icons/FilterIcon";
import FlashIcon from "@hugeicons/core-free-icons/FlashIcon";
import HourglassIcon from "@hugeicons/core-free-icons/HourglassIcon";
import MergeIcon from "@hugeicons/core-free-icons/MergeIcon";
import Note01Icon from "@hugeicons/core-free-icons/Note01Icon";
import Notification02Icon from "@hugeicons/core-free-icons/Notification02Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import RankingIcon from "@hugeicons/core-free-icons/RankingIcon";
import RepeatOffIcon from "@hugeicons/core-free-icons/RepeatOffIcon";
import SplitIcon from "@hugeicons/core-free-icons/SplitIcon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";
import { fullDate, money, percent, ratio } from "../portfolio";
import shared from "../portfolio.module.css";
import { NumberField, Select } from "./Fields";
import { DISCLAIMER, NO_DATA, TOO_FEW, Tinted, judged, period, plural } from "./Numbers";
import { useData, type DataState } from "./data";
import { lightOf, useEditing } from "./editing";
import type { BoxCount, Entry, Step } from "./evidence";
import { RULES_OFFERED, eventsOffered, hasEvent, hasRanking, hasRule, lacks, newEvent, newRule } from "./flow";
import { EVENTS, INSIDERS, NOTE_LENGTH, RANKINGS, SECTORS, SIZES, isTrade, type ActionBox, type Body, type Box, type ConditionBox, type EventBox, type EventType, type Insider, type LogicBox, type NoteBox, type Rule, type Sector, type TradeBox } from "./model";
import styles from "./workflows.module.css";

type Change = (body: Body, field: string) => void;

const named = <T extends string>(names: Record<T, string>) => (Object.entries(names) as [T, string][]).map(([value, name]) => ({ value, name }));

function InsiderFields({ box, onChange }: { box: EventBox; onChange: Change }) {
  // What is not asked for is left out of the saved box, and the order is that of reading it, so that the same question always has the same mark.
  const change = (field: "side" | "least" | "role" | "planned", value: EventBox[typeof field] | null) => {
    const { side, least, role, planned }: Partial<EventBox> = { ...box, [field]: value ?? undefined };
    onChange({ kind: "event", event: "insider", ...(side && { side }), ...(least !== undefined && { least }), ...(role && { role }), ...(planned !== undefined && { planned }) }, field);
  };
  return (
    <>
      <label className={styles.row}>
        Counts when they
        <Select label="Side" value={box.side ?? "both"} options={named({ both: "bought or sold", bought: "bought", sold: "sold" })} onChange={(side) => change("side", side === "both" ? null : side)} />
      </label>
      <label className={styles.row}>
        Who
        <Select label="Who" value={box.role ?? "anyone"} options={[{ value: "anyone", name: "anyone" }, ...named<Insider>(INSIDERS)]} onChange={(role) => change("role", role === "anyone" ? null : (role as Insider))} />
      </label>
      <div className={styles.row}>
        At least
        <NumberField label="At least" limit="thousands" unit="thousand dollars" optional value={box.least ?? null} onChange={(least) => change("least", least)} />
      </div>
      <label className={styles.row}>
        Planned trades
        <Select label="Planned trades" value={box.planned === false ? "out" : "in"} options={named({ in: "count", out: "do not count" })} onChange={(planned) => change("planned", planned === "out" ? false : null)} />
      </label>
    </>
  );
}

function EventFields({ box, onChange }: { box: EventBox; onChange: Change }) {
  const offer = useData()?.offer ?? null;
  return (
    <div className={styles.fields}>
      <Select
        label="Event"
        value={box.event}
        options={eventsOffered(box.event).map((value) => ({ value, name: EVENTS[value].name, off: !hasEvent(offer, value) }))}
        onChange={(event) => onChange(newEvent(event), "event")}
      />
      {box.event === "insider" && <InsiderFields box={box} onChange={onChange} />}
      {/* Filings do not tell who it was. Only workflows from the invented companies still ask. */}
      {box.event === "officer" && box.who && (
        <label className={styles.row}>
          Counts for
          <Select label="Who" value={box.who} options={[{ value: "any", name: "anyone" }, { value: box.who, name: `${box.who} only`, off: offer !== null && !offer.details }]} onChange={(who) => who === "any" && onChange({ kind: "event", event: "officer" }, "who")} />
        </label>
      )}
      {box.event === "upcoming" && (
        <>
          <div className={styles.row}>
            Expected in
            <NumberField label="Expected in" limit="aheadDays" unit="trading days" value={box.days!} onChange={(days) => onChange({ ...box, days }, "days")} />
          </div>
          <p className={styles.hint}>Worked out from earlier releases, can be days off</p>
        </>
      )}
      {box.event === "buyback" && hasEvent(offer, "buyback") && <p className={styles.hint}>Often announced together with earnings</p>}
      {box.event === "jump" && (
        <div className={styles.sentence}>
          <Select
            label="Direction"
            value={box.way ?? "both"}
            options={named({ both: "fell or rose", fell: "fell", rose: "rose" })}
            onChange={(way) => onChange({ kind: "event", event: "jump", percent: box.percent, ...(way !== "both" && { way }) }, "way")}
          />
          at least
          <NumberField label="Price move" limit="jumpPercent" unit="%" value={box.percent!} onChange={(percent) => onChange({ ...box, percent }, "percent")} />
        </div>
      )}
      {box.event === "volume" && (
        <div className={styles.sentence}>
          At least
          <NumberField label="At least" limit="volumeTimes" unit="times its 20-day average" value={box.times!} onChange={(times) => onChange({ ...box, times }, "times")} />
        </div>
      )}
    </div>
  );
}

const POSITIONS = { any: "any position", bought: "bought positions", shorted: "shorted positions" };

/** Those of real companies, and the one chosen when it is not among them. */
const sectorsWith = (now: Sector): Sector[] => ((SECTORS as readonly Sector[]).includes(now) ? [...SECTORS] : [...SECTORS, now]);

function RuleFields({ rule, onChange }: { rule: Rule; onChange: (rule: Rule) => void }) {
  const offer = useData()?.offer ?? null;
  switch (rule.rule) {
    case "size":
      return (
        <>
          <Select label="Dollars traded a day" value={rule.is} options={named(SIZES)} onChange={(is) => onChange({ ...rule, is })} />
          a day
        </>
      );
    case "sector":
      return (
        <>
          is
          <Select label="Sector" value={rule.is} options={sectorsWith(rule.is).map((value) => ({ value, name: value, off: offer !== null && !offer.sectors.includes(value) }))} onChange={(is) => onChange({ ...rule, is })} />
        </>
      );
    case "held":
      return (
        <>
          <Select label="In portfolio" value={rule.is ? "yes" : "no"} options={named({ yes: "yes", no: "no" })} onChange={(is) => onChange({ ...rule, is: is === "yes" })} />
          counting
          <Select label="Which positions" value={rule.of ?? "any"} options={named(POSITIONS)} onChange={(of) => onChange({ rule: "held", is: rule.is, ...(of !== "any" && { of }) })} />
        </>
      );
    case "news":
      return null;
    case "move":
      return (
        <>
          <Select label="Direction" value={rule.way} options={named({ fell: "fell", rose: "rose" })} onChange={(way) => onChange({ ...rule, way })} />
          at least
          <NumberField label="Price move" limit="movePercent" unit="%" value={rule.percent} onChange={(percent) => onChange({ ...rule, percent })} />
          in
          <NumberField label="Over" limit="moveDays" unit="trading days" value={rule.days} onChange={(days) => onChange({ ...rule, days })} />
        </>
      );
    case "volume":
      return (
        <>
          At least
          <NumberField label="At least" limit="millions" unit="million dollars a day" value={rule.millions} onChange={(millions) => onChange({ ...rule, millions })} />
        </>
      );
    case "trend":
      return (
        <>
          S&amp;P 500
          <Select label="Market trend" value={rule.is} options={named({ above: "above", below: "below" })} onChange={(is) => onChange({ ...rule, is })} />
          its 200-day average
        </>
      );
    case "debt":
      return (
        <>
          Debt
          <Select label="Debt is" value={rule.is} options={named({ more: "more than", less: "less than" })} onChange={(is) => onChange({ ...rule, is })} />
          <NumberField label="Times the cash" limit="debtTimes" unit="times the cash" value={rule.times} onChange={(times) => onChange({ ...rule, times })} />
        </>
      );
  }
}

/** Which rule, and its values. `children` stand beside it. */
function RuleEditor({ rule, onRule, onValues, children }: { rule: Rule; onRule: (rule: Rule) => void; onValues: (rule: Rule) => void; children?: ReactNode }) {
  const offer = useData()?.offer ?? null;
  return (
    <>
      <div className={styles.rule}>
        <Select label="Rule" value={rule.rule} options={RULES_OFFERED.map((r) => ({ value: r.rule, name: r.name, off: !hasRule(offer, r.rule) }))} onChange={(next) => onRule(newRule(next))} />
        {children}
      </div>
      {rule.rule !== "news" && (
        <div className={styles.sentence}>
          <RuleFields rule={rule} onChange={onValues} />
        </div>
      )}
    </>
  );
}

function ConditionFields({ box, onChange }: { box: ConditionBox; onChange: Change }) {
  const { join, rules } = box;
  const offer = useData()?.offer ?? null;
  const set = (rules: Rule[], field: string, joined = join) => onChange({ kind: "condition", join: joined, rules }, field);
  return (
    <div className={styles.fields}>
      {rules.map((rule, i) => (
        <div key={i} role="group" aria-label={`Rule ${i + 1}`}>
          {i > 0 && (
            <div className={styles.join}>
              <div className={`${styles.joined} nodrag nopan`} role="group" aria-label="Rules joined by">
                {(["and", "or"] as const).map((j) => (
                  <button key={j} type="button" aria-pressed={join === j} onClick={() => set(rules, "join", j)}>
                    {j}
                  </button>
                ))}
              </div>
            </div>
          )}
          <RuleEditor rule={rule} onRule={(next) => set(rules.with(i, next), `rule ${i}`)} onValues={(next) => set(rules.with(i, next), `values ${i}`)}>
            <button type="button" className={`${shared.small} nodrag nopan`} aria-label={`Remove rule ${i + 1}`} onClick={() => set(rules.toSpliced(i, 1), "rules")}>
              <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
            </button>
          </RuleEditor>
        </div>
      ))}
      <button type="button" className={`${styles.addRule} nodrag nopan`} onClick={() => set([...rules, newRule(RULES_OFFERED.find((r) => hasRule(offer, r.rule) && !rules.some((x) => x.rule === r.rule))?.rule ?? "size")], "rules")}>
        <HugeiconsIcon icon={PlusSignIcon} size={12} strokeWidth={2} />
        Add a rule
      </button>
    </div>
  );
}

function LogicFields({ box, onChange }: { box: LogicBox; onChange: Change }) {
  const offer = useData()?.offer ?? null;
  if (box.do === "split") {
    return (
      <div className={styles.fields}>
        <div>
          <RuleEditor rule={box.rule} onRule={(rule) => onChange({ ...box, rule }, "rule")} onValues={(rule) => onChange({ ...box, rule }, "values")} />
        </div>
      </div>
    );
  }
  const name = { wait: "Wait for", both: "Within", top: "Over", once: "Once per company in" }[box.do];
  const days = (
    <div className={styles.row}>
      {name}
      <NumberField label={name} limit="logicDays" unit="trading days" value={box.days} onChange={(days) => onChange({ ...box, days }, "days")} />
    </div>
  );
  if (box.do !== "top") return <div className={styles.fields}>{days}</div>;
  return (
    <div className={styles.fields}>
      <div className={styles.row}>
        Keep the best
        <NumberField label="Keep the best" limit="keep" unit="a day" value={box.keep} onChange={(keep) => onChange({ ...box, keep }, "keep")} />
      </div>
      <label className={styles.row}>
        By
        <Select label="By" value={box.by} options={named(RANKINGS).map((o) => ({ ...o, off: !hasRanking(offer, o.value) }))} onChange={(by) => onChange({ ...box, by }, "by")} />
      </label>
      {days}
    </div>
  );
}

const NoteFields = ({ box, onChange }: { box: NoteBox; onChange: Change }) => (
  <textarea className={`${styles.noteText} nodrag nopan nowheel`} aria-label="Note" placeholder="Write a note" rows={3} maxLength={NOTE_LENGTH} value={box.text} onChange={(e) => onChange({ kind: "note", text: e.target.value }, "text")} />
);

const ACTS = { buy: "Buy", short: "Short", close: "Close the position", notify: "Only notify me" };

const CLOSES = {
  any: "Ends an open position in this stock at the next open.",
  bought: "Ends a bought position in this stock at the next open. A shorted one stays.",
  shorted: "Ends a shorted position in this stock at the next open. A bought one stays.",
};

const withTarget = ({ profitTarget: _, ...box }: TradeBox, target: number | null): TradeBox => ({ ...box, ...(target !== null && { profitTarget: target }) });

function ActionFields({ box, several, onChange }: { box: ActionBox; several: boolean; onChange: Change }) {
  const change = (act: keyof typeof ACTS) => {
    if (act === "close" || act === "notify") onChange({ kind: "action", do: act }, "do");
    else onChange({ size: 5, days: 20, lossLimit: null, ...box, do: act }, "do");
  };
  return (
    <div className={styles.fields}>
      <div className={styles.rule}>
        <Select label="Action" value={box.do} options={named(ACTS)} onChange={change} />
        <span className={shared.note}>Virtual money</span>
      </div>
      {isTrade(box) ? (
        <>
          <div className={styles.row}>
            Size
            <NumberField label="Size" limit="size" unit="% of portfolio" value={box.size} onChange={(size) => onChange({ ...box, size }, "size")} />
          </div>
          <div className={styles.row}>
            Hold for
            <NumberField label="Hold for" limit="days" unit="trading days" value={box.days} onChange={(days) => onChange({ ...box, days }, "days")} />
          </div>
          <div className={styles.row}>
            Loss limit
            <NumberField label="Loss limit" limit="lossLimit" unit="% down" optional value={box.lossLimit} onChange={(lossLimit) => onChange({ ...box, lossLimit }, "lossLimit")} />
          </div>
          <div className={styles.row}>
            Profit target
            <NumberField label="Profit target" limit="profitTarget" unit="% gain" optional value={box.profitTarget ?? null} onChange={(target) => onChange(withTarget(box, target), "profitTarget")} />
          </div>
          {several && <p className={styles.hint}>All trades of a workflow have the same size.</p>}
        </>
      ) : (
        <>
          {box.do === "close" && (
            <label className={styles.row}>
              Closes
              <Select label="Closes" value={box.of ?? "any"} options={named(POSITIONS)} onChange={(of) => onChange({ kind: "action", do: "close", ...(of !== "any" && { of }) }, "of")} />
            </label>
          )}
          <p className={styles.hint}>{box.do === "close" ? CLOSES[box.of ?? "any"] : "Puts the event on the list below. Nothing is traded."}</p>
        </>
      )}
    </div>
  );
}

const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className={styles.line}>
    <span>{name}</span>
    {children}
  </div>
);

const Count = ({ children }: { children: ReactNode }) => <b className={styles.count}>{children}</b>;

const amount = (n: number) => n.toLocaleString("en-US");

/** What the past says about this box. All of it comes from the run. */
function Evidence({ box, count, names, data }: { box: Exclude<Box, NoteBox>; count: BoxCount; names: Record<string, string>; data: DataState | null }) {
  const { arrived, passed, trades, open, unknown, skipped, waiting, done, results, went, inputs, crowded } = count;
  if (box.kind === "event") {
    const only = data?.periods[box.event];
    return (
      <p>
        Happened <Count>{plural(arrived, "time")}</Count> {!only && "in this period"}
        {only && <small>Data only from {period({ first: only.from, last: only.through })}</small>}
      </p>
    );
  }
  if (arrived === 0) return <p>No event has come here</p>;
  const undecided = unknown > 0 && <small>{amount(unknown)} not decided, figures missing</small>;
  if (box.kind === "condition") {
    return (
      <>
        <p>
          <Count>{`${amount(passed)} of ${amount(arrived)}`}</Count> passed
          {undecided}
        </p>
        <span className={styles.bar} aria-hidden>
          <span style={{ width: `${ratio(passed, arrived) * 100}%` }} />
        </span>
      </>
    );
  }
  if (box.kind === "logic") {
    if (went) {
      return (
        <>
          <Line name="Yes">
            <Count>{amount(went.yes)}</Count>
          </Line>
          <Line name="No">
            <Count>{amount(went.no)}</Count>
          </Line>
          {undecided && <p>{undecided}</p>}
        </>
      );
    }
    const why = [box.do === "once" && passed < arrived && plural(arrived - passed, "repeat"), !!crowded && `too many on ${plural(crowded, "day")}`, waiting > 0 && `${amount(waiting)} not decided when the prices end`].filter(Boolean);
    return (
      <>
        <p>
          <Count>{`${amount(passed)} of ${amount(arrived)}`}</Count> went on
          {why.length > 0 && <small>{why.join(", ")}</small>}
        </p>
        {inputs?.map(({ from, output, arrived, matched }) => (
          <Line key={from} name={output ? `${names[from]}, ${output}` : names[from]}>
            <span>
              <Count>{`${amount(matched)} of ${amount(arrived)}`}</Count> matched
            </span>
          </Line>
        ))}
        {inputs?.some((i) => i.unknown > 0) && (
          <p>
            <small>{amount(inputs.reduce((sum, i) => sum + i.unknown, 0))} not known, for the other input has no data then</small>
          </p>
        )}
      </>
    );
  }
  const rest = [
    [open, "still open"],
    [unknown, "with a result not known"],
    [skipped, "skipped"],
    [waiting, "waiting for the next open"],
  ].filter(([n]) => n !== 0);
  return (
    <>
      <p>
        <Count>{box.do === "notify" ? plural(done, "notice") : box.do === "close" ? `${plural(done, "position")} closed` : plural(trades, "closed trade")}</Count>
        {rest.length > 0 && <small>{rest.map(([n, what]) => `${amount(n as number)} ${what}`).join(", ")}</small>}
      </p>
      {box.do !== "notify" &&
        (judged(results) ? (
          <div title={DISCLAIMER}>
            <Line name="Average after costs">
              <Tinted value={results.result} />
            </Line>
            <Line name="Against similar companies">
              <Tinted value={results.against} />
            </Line>
          </div>
        ) : (
          <p className={styles.tooFew}>{TOO_FEW}</p>
        ))}
    </>
  );
}

/** What one event did at an action, in words. A single trade proves nothing, so it has no color. */
export function outcome({ status, act, note, trade }: Entry): string {
  if (status === "skipped") return `Skipped: ${note.charAt(0).toLowerCase()}${note.slice(1)}.`;
  if (status === "waiting") return "Waits for the next open, which is after the last prices.";
  if (status === "unknown") return `The result is not known: ${note.charAt(0).toLowerCase()}${note.slice(1)}.`;
  if (act === "notify") return "Put on the list.";
  const { shares, opened, entry, closed, last, profit, result } = trade!;
  const made = `${money(profit, { plus: true })} (${percent(result, { plus: true })}) after costs`;
  const start = `${act === "short" ? "Sold short" : "Bought"} ${plural(shares, "share")} at ${money(entry)} on ${fullDate(opened)}.`;
  if (act === "close") return `Closed at ${money(last)} on ${fullDate(closed!)}: ${made}.`;
  return closed ? `${start} Closed at ${money(last)} on ${fullDate(closed)}: ${made}. ${note}.` : `${start} Still open: ${made}.`;
}

/** Whether the rules that could be checked settle it. */
const settled = ({ checks }: Step, box: Box) => !checks.some((c) => c.unknown) || (box.kind === "condition" && box.join === "and" && checks.some((c) => !c.ok && !c.unknown));

function Passage({ box, step }: { box: Box; step: Step }) {
  return (
    <div className={styles.passage}>
      {(box.kind === "condition" || box.kind === "logic") && (
        <>
          <p className={styles.verdict}>{step.output ? { yes: "Yes", no: "No" }[step.output] : step.passed ? "Passed" : settled(step, box) ? "Stopped here" : "Not decided, stopped here"}</p>
          <ul>
            {step.checks.map(({ ok, unknown, text }, i) => (
              <li key={i}>
                <HugeiconsIcon icon={ok ? Tick02Icon : Cancel01Icon} size={12} strokeWidth={2.25} aria-label={ok ? "Met:" : unknown ? "Not known:" : "Not met:"} />
                {text}
              </li>
            ))}
            {step.checks.length === 0 && <li>It has no rule yet</li>}
          </ul>
        </>
      )}
      {box.kind === "event" && <p className={styles.verdict}>It happened</p>}
      {step.entry && <p>{outcome(step.entry)}</p>}
    </div>
  );
}

/** Why there is no data for a box, in the words that came with the data. */
const whyNot = (box: Body, data: DataState | null) =>
  data?.why[box.kind === "event" ? `event:${box.event}` : `rule:${(box.kind === "condition" ? box.rules : box.kind === "logic" && box.do === "split" ? [box.rule] : []).find((r) => !hasRule(data.offer, r.rule))?.rule}`];

const ICONS = { event: FlashIcon, condition: FilterIcon, action: Coins01Icon, note: Note01Icon, wait: HourglassIcon, both: MergeIcon, split: SplitIcon, top: RankingIcon, once: RepeatOffIcon };
const iconOf = (box: Body) => (box.kind === "logic" ? ICONS[box.do] : box.kind === "action" && box.do === "notify" ? Notification02Icon : ICONS[box.kind]);

/** One box: its values to edit, and under them what the past says. `menu` and `children` are the canvas's or the list's own. */
export default function BoxCard({ box, menu, children }: { box: Box; menu?: ReactNode; children?: ReactNode }) {
  const { flow, names, run, counting, without, replay, onBody } = useEditing();
  const data = useData();
  const { id } = box;
  const light = lightOf(replay, id);
  const step = light === "passed" || light === "stopped" ? replay!.way.steps.find((s) => s.box === id) : undefined;
  // A box added a moment ago is not in the run yet.
  const count = run?.boxes[id];
  const change: Change = (body, field) => onBody(id, body, field);
  return (
    <article className={styles.box} data-kind={box.kind} data-light={light} aria-label={names[id]}>
      <header className={styles.boxHead}>
        <HugeiconsIcon icon={iconOf(box)} size={14} strokeWidth={1.75} aria-hidden />
        <h3>
          {names[id]}
          {box.kind === "action" && <span>Action</span>}
          {box.kind === "logic" && <span>Logic</span>}
        </h3>
        {menu}
      </header>
      {box.kind === "event" && <EventFields box={box} onChange={change} />}
      {box.kind === "condition" && <ConditionFields box={box} onChange={change} />}
      {box.kind === "logic" && <LogicFields box={box} onChange={change} />}
      {box.kind === "note" && <NoteFields box={box} onChange={change} />}
      {box.kind === "action" && <ActionFields box={box} several={flow.boxes.filter(isTrade).length > 1} onChange={change} />}
      {box.kind !== "note" && (
        <div className={styles.evidence} data-counting={counting || undefined}>
          {without.get(id) === "here" ? (
            <p className={styles.tooFew} title={whyNot(box, data)}>
              {NO_DATA}: {lacks(box, data?.offer ?? null)}
            </p>
          ) : without.has(id) ? (
            <p>Not counted: a box before it has no real data yet</p>
          ) : count ? (
            <Evidence box={box} count={count} names={names} data={data} />
          ) : (
            <p>{data ? "Counting" : "Not counted"}</p>
          )}
        </div>
      )}
      {step && <Passage box={box} step={step} />}
      {children}
    </article>
  );
}
