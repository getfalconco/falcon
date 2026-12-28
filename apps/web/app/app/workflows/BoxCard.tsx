"use client";

import ArrowDownRight01Icon from "@hugeicons/core-free-icons/ArrowDownRight01Icon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import CancelCircleIcon from "@hugeicons/core-free-icons/CancelCircleIcon";
import FilterIcon from "@hugeicons/core-free-icons/FilterIcon";
import FlashIcon from "@hugeicons/core-free-icons/FlashIcon";
import HourglassIcon from "@hugeicons/core-free-icons/HourglassIcon";
import MergeIcon from "@hugeicons/core-free-icons/MergeIcon";
import Note01Icon from "@hugeicons/core-free-icons/Note01Icon";
import Notification02Icon from "@hugeicons/core-free-icons/Notification02Icon";
import RankingIcon from "@hugeicons/core-free-icons/RankingIcon";
import RepeatOffIcon from "@hugeicons/core-free-icons/RepeatOffIcon";
import SplitIcon from "@hugeicons/core-free-icons/SplitIcon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo, useEffect, useState, type ReactNode } from "react";
import { direction, fullDate, money, percent } from "../portfolio";
import { STILL, Select, Sentence, type Change } from "./Fields";
import { NO_DATA, dayOf, judged, period, plural } from "./Numbers";
import { useData, type DataState } from "./data";
import { lightOf, useEditing } from "./editing";
import type { BoxCount, Entry, Run, Step } from "./evidence";
import { RULES_OFFERED, hasRule, lacks, newRule } from "./flow";
import { NOTE_LENGTH, isTrade, type Body, type Box, type ConditionBox, type NoteBox, type Output } from "./model";
import { CLIP, barsOf, newestAt, perSquare, wentAt, type Bar } from "./pictures";
import { additions, hintOf, ruleChoice, sentenceOf, titleOf } from "./sentences";
import styles from "./workflows.module.css";

/* Pictures. They are decoration: every number in them is in the words of the box as well. */

/** `faded`: after the others, for what did not go on. `newest`: the last of the dark ones is the newest event. */
const Squares = memo(function Squares({ count, faded = 0, each, newest, light }: { count: number; faded?: number; each: number; newest?: boolean; /** All of them are light: the newest event went another way. */ light?: boolean }) {
  const [dark, rest] = [Math.ceil(count / each), Math.ceil(faded / each)];
  return (
    <span className={styles.squares} data-light={light || undefined} aria-hidden>
      {Array.from({ length: dark + rest }, (_, i) => (
        <i key={i} className={i >= dark ? styles.fadedSquare : newest && i === dark - 1 ? styles.newestSquare : undefined} />
      ))}
    </span>
  );
});

/** From the middle line up for a gain and down for a loss. */
const Bars = ({ bars }: { bars: Bar[] }) => (
  <span className={styles.bars} aria-hidden>
    {bars.map(({ result, open }, i) => (
      <i key={i} data-way={result >= 0 ? "gain" : "loss"} data-open={open || undefined} style={{ height: Math.max(2, Math.min(CLIP, Math.abs(result)) * PER_WHOLE) }} />
    ))}
  </span>
);
/** One percent is 1.3 pixels. */
const PER_WHOLE = 130;

const Count = ({ children }: { children: ReactNode }) => <b>{children}</b>;
const amount = (n: number) => n.toLocaleString("en-US");
const each = (n: number) => n > 1 && <small>1 square is {amount(n)} events</small>;
/** "July 2024". */
const monthOf = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = (moment: string) => dayOf(moment).replace(/, \d{4}$/, "");

/** What stands in the box under its sentence, and what at its lower end. */
type Shown = { picture?: ReactNode; foot?: ReactNode };

/** What the past says about a box that is no split. All of it comes from the run. */
function shownOf(box: Exclude<Box, NoteBox>, count: BoxCount, run: Run, names: Record<string, string>, data: DataState | null): Shown {
  const { arrived, passed, trades, open, unknown, skipped, waiting, done, results, inputs, crowded } = count;
  const newest = newestAt(run, box.id);
  if (box.kind === "event") {
    const only = data?.periods[box.event];
    const n = perSquare(arrived);
    return {
      picture: arrived > 0 && <Squares count={arrived} each={n} newest={newest !== null} />,
      foot: (
        <>
          <span title={only && `Data only from ${period({ first: only.from, last: only.through })}`}>
            <Count>{amount(arrived)}</Count> since {monthOf(only && only.from > run.first ? only.from : run.first)}
            {each(n)}
          </span>
          {newest && (
            <span className={styles.chip}>
              <i className={styles.newestSquare} aria-hidden />
              {newest.event.ticker}, {shortDay(newest.event.lockedAt)}
            </span>
          )}
        </>
      ),
    };
  }
  if (arrived === 0) return { foot: <span>No event has come here</span> };
  if (box.kind !== "action") {
    const n = perSquare(passed, arrived - passed);
    const step = newest?.steps.find((s) => s.box === box.id);
    const why = [
      unknown > 0 && `${amount(unknown)} not decided, figures missing`,
      box.kind === "logic" && box.do === "once" && passed < arrived && plural(arrived - passed, "repeat"),
      !!crowded && `too many on ${plural(crowded, "day")}`,
      waiting > 0 && `${amount(waiting)} not decided when the prices end`,
    ].filter(Boolean);
    const without = inputs?.reduce((sum, i) => sum + i.unknown, 0) ?? 0;
    return {
      picture: <Squares count={passed} faded={arrived - passed} each={n} newest={step?.passed} />,
      foot: (
        <span>
          <Count>{amount(passed)}</Count> of {amount(arrived)} went on
          {why.length > 0 && <small>{why.join(", ")}</small>}
          {inputs?.map(({ from, output, arrived, matched }) => (
            <small key={`${from} ${output}`}>
              {names[from]}
              {output && `, ${output}`}: {amount(matched)} of {amount(arrived)} matched
            </small>
          ))}
          {without > 0 && <small>{amount(without)} not known, for the other input has no data then</small>}
          {each(n)}
        </span>
      ),
    };
  }
  const rest = [
    [unknown, "with a result not known"],
    [skipped, "skipped"],
    [waiting, "waiting for the next open"],
  ].flatMap(([n, what]) => (n === 0 ? [] : [`${amount(n as number)} ${what}`]));
  const bars = isTrade(box) ? barsOf(run, box.id, count) : [];
  return {
    picture: bars.length > 0 && <Bars bars={bars} />,
    foot: (
      <>
        <span title={rest.join(", ") || undefined}>
          {isTrade(box) ? (
            <>
              <Count>{amount(trades)}</Count> closed, <Count>{amount(open)}</Count> open
            </>
          ) : (
            <>
              <Count>{amount(done)}</Count> {box.do === "close" ? "closed" : done === 1 ? "notice" : "notices"}
            </>
          )}
          {rest.length > 0 && <span className={styles.unseen}>, {rest.join(", ")}</span>}
        </span>
        {box.do !== "notify" && (
          <span className={styles.chip}>
            {judged(results) ? (
              <>
                <Average value={results.result!} /> average
              </>
            ) : (
              "Too few to judge"
            )}
          </span>
        )}
      </>
    ),
  };
}

/** In its color, for enough trades stand behind it. */
export function Average({ value }: { value: number }) {
  const shown = percent(value, { plus: true });
  return (
    <span className={styles.average} data-way={direction(shown)}>
      {shown}
    </span>
  );
}

const OUTPUTS: { output: Output; name: string }[] = [
  { output: "yes", name: "Yes" },
  { output: "no", name: "No" },
];

/** The two ways out of a split, each with what went it. `port` is the start of a line. */
function Ways({ id, count, run, step, port }: { id: string; count?: BoxCount; run: Run | null; /** During a replay: what its event did here. */ step?: Step | null; port?: (output: Output) => ReactNode }) {
  const newest = run && count ? newestAt(run, id) : null;
  const went = count?.went;
  const n = went ? perSquare(went.yes, went.no) : 1;
  const taken = step === undefined ? wentAt(newest, id) : step?.output;
  return OUTPUTS.map(({ output, name }) => (
    <div key={output} className={`${styles.inside} ${styles.way}`} data-way={output}>
      <span>{name}</span>
      {went ? <Squares count={went[output]} each={n} newest={wentAt(newest, id) === output} light={taken !== output} /> : <span className={styles.squares} />}
      <span className={styles.wayCount}>{went ? amount(went[output]) : "-"}</span>
      {port?.(output)}
    </div>
  ));
}

/* What can be added, and which rules there are, only on the box one works on */

function Additions({ box, onChange, onField }: { box: Box; onChange: Change; onField: (field: string) => void }) {
  const offer = useData()?.offer ?? null;
  const { flow } = useEditing();
  const more = additions(box);
  const several = isTrade(box) && flow.boxes.filter(isTrade).length > 1;
  if (box.kind !== "condition" && more.length === 0 && !several) return null;
  return (
    <div className={`${styles.additions} ${STILL}`}>
      {more.map(({ name, body, field }) => (
        <button
          key={field}
          type="button"
          onClick={() => {
            onField(field);
            onChange(body, field);
          }}
        >
          {name}
        </button>
      ))}
      {box.kind === "condition" && <Rules box={box} offer={offer} onChange={onChange} />}
      {several && <p>All trades of a workflow have the same size</p>}
    </div>
  );
}

function Rules({ box, offer, onChange }: { box: ConditionBox; offer: DataState["offer"] | null; onChange: Change }) {
  const { rules } = box;
  return (
    <>
      {rules.length > 1 &&
        rules.map((rule, i) => (
          <span key={i} className={styles.ruleChip} role="group" aria-label={`Rule ${i + 1}`}>
            <Select part={ruleChoice(rule, offer, `rule ${i}`, (next) => ({ ...box, rules: rules.with(i, next) }))} look={styles.ruleName} onChange={onChange} />
            <button type="button" aria-label={`Remove rule ${i + 1}`} title="Remove" onClick={() => onChange({ ...box, rules: rules.toSpliced(i, 1) }, "rules")}>
              <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={2} />
            </button>
          </span>
        ))}
      <button type="button" onClick={() => onChange({ ...box, rules: [...rules, newRule(RULES_OFFERED.find((r) => hasRule(offer, r.rule) && !rules.some((x) => x.rule === r.rule))?.rule ?? "size")] }, "rules")}>
        Add a rule
      </button>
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
    <div className={`${styles.inside} ${styles.passage}`}>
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

const ICONS = { event: FlashIcon, condition: FilterIcon, note: Note01Icon, wait: HourglassIcon, both: MergeIcon, split: SplitIcon, top: RankingIcon, once: RepeatOffIcon, buy: ArrowUpRight01Icon, short: ArrowDownRight01Icon, close: CancelCircleIcon, notify: Notification02Icon };
const lookOf = (box: Body) => (box.kind === "logic" || box.kind === "action" ? box.do : box.kind);

type Props = {
  box: Box;
  /** The canvas's: what can be done with the box, and where its lines begin at a split. */
  tools?: ReactNode;
  port?: (output: Output) => ReactNode;
  /** The list's own. */
  children?: ReactNode;
};

/** One box: what it does as a sentence that can be changed, and what the past says about it. */
export default function BoxCard({ box, tools, port, children }: Props) {
  const { names, run, counting, without, replay, onBody } = useEditing();
  const data = useData();
  /** What was just added, to be typed in at once. */
  const [typing, setTyping] = useState<string | null>(null);
  // Only then: an undo that brings the same part back must not take the focus.
  useEffect(() => setTyping(null), [typing]);
  const { id } = box;
  const light = lightOf(replay, id);
  const step = light === "passed" || light === "stopped" ? replay!.way.steps.find((s) => s.box === id) : undefined;
  // A box added a moment ago is not in the run yet.
  const count = without.has(id) ? undefined : run?.boxes[id];
  const change: Change = (body, field) => onBody(id, body, field);
  const look = lookOf(box);
  const label = (
    <div className={styles.over}>
      <span className={styles.tag} data-look={look}>
        <HugeiconsIcon icon={ICONS[look]} size={14} strokeWidth={1.9} aria-hidden />
        {names[id]}
      </span>
      {tools}
    </div>
  );
  if (box.kind === "note") {
    return (
      <article className={styles.box} data-light={light} aria-label={names[id]}>
        {label}
        <div className={styles.shell} data-note>
          <textarea className={`${styles.noteText} ${STILL} nowheel`} aria-label="Note" placeholder="Write a note" rows={3} maxLength={NOTE_LENGTH} value={box.text} onChange={(e) => change({ kind: "note", text: e.target.value }, "text")} />
        </div>
      </article>
    );
  }
  const offer = data?.offer ?? null;
  const split = box.kind === "logic" && box.do === "split";
  const title = titleOf(box, offer);
  const hint = hintOf(box, { offer });
  const { picture, foot }: Shown =
    without.get(id) === "here"
      ? {
          foot: (
            <span title={whyNot(box, data)}>
              {NO_DATA}: {lacks(box, offer)}
            </span>
          ),
        }
      : without.has(id)
        ? { foot: <span>Not counted: a box before it has no real data yet</span> }
        : !count
          ? { foot: <span>{data ? "Counting" : "Not counted"}</span> }
          : !split
            ? shownOf(box, count, run!, names, data)
            : count.unknown > 0 || perSquare(count.went!.yes, count.went!.no) > 1
              ? {
                  foot: (
                    <span>
                      {count.unknown > 0 && `${amount(count.unknown)} not decided, figures missing`}
                      {each(perSquare(count.went!.yes, count.went!.no))}
                    </span>
                  ),
                }
              : {};
  return (
    <article className={styles.box} data-light={light} data-counting={counting || undefined} aria-label={names[id]}>
      {label}
      <div className={styles.shell}>
        <h3>{typeof title === "string" ? title : <Select part={title} look={styles.titleChoice} onChange={change} />}</h3>
        <div className={styles.inside}>
          <Sentence parts={sentenceOf(box, offer)} typing={typing} onChange={change} />
          {hint && <p className={styles.hint}>{hint}</p>}
          {picture}
        </div>
        {split && <Ways id={id} count={count} run={run} step={replay ? (step ?? null) : undefined} port={port} />}
        {foot && <div className={styles.foot}>{foot}</div>}
        {step && <Passage box={box} step={step} />}
        {children}
      </div>
      <Additions box={box} onChange={change} onField={setTyping} />
    </article>
  );
}
