"use client";

import { RULES } from "../engine";
import { money } from "../portfolio";
import shared from "../portfolio.module.css";
import Dialog from "./Dialog";
import { period } from "./Numbers";
import { useData, type DataState } from "./data";
import { RULES_OFFERED, hasEvent, hasRule } from "./flow";
import { COSTS, ENOUGH, MID_FROM, MOST, TOO_CHEAP, TOO_THIN } from "./limits";
import { EVENTS, type EventType } from "./model";

const { borrowFee, maxPositions, maxShortShare, trimAbove, startCash } = RULES;
const share = (n: number) => `${Math.round(n * 1000) / 10}%`;
const millions = (n: number) => `$${n / 1e6} million`;

const has = (data: DataState | null, event: EventType) => data !== null && hasEvent(data.offer, event);

type Row = [name: string, value: string];

/** What the numbers are made of and what they leave out, as labels and values. The whole of the rules is in the code beside this. */
const facts = (data: DataState | null): Row[] => [
  ["Prices", data ? `End of day, ${data.companies.toLocaleString("en-US")} US companies, ${period(data)}` : "Not there right now, nothing can be counted"],
  ["Dividends", "Not included"],
  ["Companies that failed", "Most are missing, so buying looks better than it was and shorting worse"],
  ["Start", `${money(startCash, { decimals: 0 })} for each workflow, no positions`],
  ["Trades", "At the next market open"],
  ["Room", `${maxPositions} positions, shorts up to ${share(maxShortShare)}, each cut back above ${share(trimAbove)}`],
  ["Costs, assumed", COSTS.map((c) => `${share(c.share)} from ${millions(c.from)} traded a day`).join(", ")],
  ["Short, assumed", `${share(borrowFee)} a year for borrowing`],
  ["Never traded", `Under ${millions(TOO_THIN)} a day, under 60 days of history, or a share under $${TOO_CHEAP}`],
  ["Loss limit, profit target", "Checked at the close, ends at the next open, so the result can differ"],
  ["Similar companies", `Same sector and size, over or under ${millions(MID_FROM)} traded a day, without costs`],
  ["Averages", "Closed trades only"],
  ["Portfolio return, drawdown", "Open trades too, at the last close"],
  ["Result not known", "In no average"],
  ["Too few to judge", `Under ${ENOUGH} closed trades`],
  ...(has(data, "insider") ? [["Insiders", "Private deals too, one report counts once"] as Row] : []),
  ...(has(data, "buyback") ? [["Buybacks", "Found by rules, some wrong, half with earnings"] as Row] : []),
  ...(has(data, "upcoming") ? [["Expected earnings", "Estimates, can be days off"] as Row] : []),
  ...(data && hasRule(data.offer, "debt") ? [["Debt and cash", "Last report, without leases and short-term investments"] as Row] : []),
  ["Listed", `Newest ${MOST.trades} trades and ${MOST.others} other events, all counted`],
  ["On the Portfolio page", "One account for all workflows, so other numbers"],
  ["Real trades", "None"],
];

/** Which events and rules have fewer days than the prices, and which have no data. */
function gaps({ why, offer, periods }: DataState) {
  const events = Object.keys(EVENTS) as EventType[];
  const lacks = (key: string) => (offer.boxes[key] ?? "missing") === "missing";
  const all = [...events.map((e) => ({ name: EVENTS[e].name as string, key: `event:${e}` })), ...RULES_OFFERED.map((r) => ({ name: r.name, key: `rule:${r.rule}` }))];
  return [
    { title: "Fewer days than the prices", list: events.flatMap((e): Row[] => (periods[e] && !lacks(`event:${e}`) ? [[EVENTS[e].name, period({ first: periods[e]!.from, last: periods[e]!.through })]] : [])) },
    { title: "No real data yet", list: all.filter(({ key }) => lacks(key)).map(({ name, key }): Row => [name, why[key] ?? ""]) },
  ].filter((group) => group.list.length > 0);
}

const Facts = ({ rows }: { rows: Row[] }) => (
  <dl className={shared.detailFacts}>
    {rows.map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

/** What every number on the page is made of. */
export default function Method({ onClose }: { onClose: () => void }) {
  const data = useData();
  return (
    <Dialog title="How this is counted" onClose={onClose}>
      <Facts rows={facts(data)} />
      {data &&
        gaps(data).map(({ title, list }) => (
          <div key={title} className={shared.detailText}>
            <h4>{title}</h4>
            <Facts rows={list} />
          </div>
        ))}
    </Dialog>
  );
}
