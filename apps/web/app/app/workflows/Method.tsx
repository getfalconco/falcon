"use client";

import { RULES } from "../engine";
import { fullDate, money } from "../portfolio";
import shared from "../portfolio.module.css";
import Dialog from "./Dialog";
import { period } from "./Numbers";
import { useData, type DataState } from "./data";
import { RULES_OFFERED, hasEvent, hasRule } from "./flow";
import { COSTS, ENOUGH, MID_FROM, MOST, TOO_CHEAP, TOO_THIN } from "./limits";
import { EVENTS, type EventType } from "./model";
import styles from "./workflows.module.css";

const { borrowFee, maxPositions, maxShortShare, trimAbove, startCash } = RULES;
const share = (n: number) => `${Math.round(n * 1000) / 10}%`;
const millions = (n: number) => `$${n / 1e6} million`;

const has = (data: DataState | null, event: EventType) => data !== null && hasEvent(data.offer, event);

const notes = (data: DataState | null) => [
  {
    title: "The data",
    text: data
      ? `Opening and closing prices and volumes of ${data.companies.toLocaleString("en-US")} US companies for each trading day from ${fullDate(data.first)} to ${fullDate(data.last)}, bought from Databento, and what these companies filed with the SEC. Prices are adjusted for splits. Dividends are not included.`
      : "It is not there right now, so nothing can be counted.",
  },
  {
    title: "What is missing",
    text: `${data && data.left > 0 ? `${data.left.toLocaleString("en-US")} of the companies have left the market since, because they failed or were bought. Others that did are not included.` : "Only companies that are listed today are included. Those that failed or were bought since are not."} The failed ones weigh most: without them buying looks better than it was, and shorting worse. Some old splits are not recorded: where a price jumps for no other reason, the days before and after are not compared, and a trade held over such a day ends with a result that is not known. A few of these may remain.`,
  },
  {
    title: "Trades",
    text: `Each workflow starts with its own ${money(startCash, { decimals: 0 })} of virtual money. It trades at the first open after an event was public, and what became public after the open waits for the next session. There is room for ${maxPositions} positions, and for shorts up to ${share(maxShortShare)} of the portfolio. A position is a share of the portfolio at that open, in whole shares, and money from shorts is not spent on buying. One that grows past ${share(trimAbove)} of it is cut back to its size. Of several trades in one stock at one open only the last is made. What does not fit is skipped, with its reason. Events that came at the very same moment are taken in an order drawn by lot, the same each time.`,
  },
  {
    title: "Costs",
    text: `Buying and selling together cost ${share(COSTS[0].share)} when ${millions(COSTS[0].from)} or more are usually traded in a stock a day, ${share(COSTS[1].share)} from ${millions(COSTS[1].from)} and ${share(COSTS[2].share)} from ${millions(COSTS[2].from)}. These are assumptions, not measured. Below ${millions(TOO_THIN)} a day, with less than 60 days of history, or when a share costs less than $${TOO_CHEAP}, there is no trade. A short also pays ${share(borrowFee)} a year for borrowing. Results are the average of closed trades after these costs. Open trades are counted separately and are in no average; the portfolio return and the drawdown include them at their last close.`,
  },
  {
    title: "Similar companies",
    text: `The others of the same sector and size that could have been traded at that open. Size is what was usually traded in them before that day: under ${millions(MID_FROM)} a day, or more. Today's market value would already know who grew. A trade is compared with their average move from open to open over the same days and in the same direction. They pay no costs and the trade does, so a workflow that picks at random shows a loss here of about its costs, ${share(COSTS[0].share)} to ${share(COSTS[2].share)} a trade. A company without a known sector is compared with none: its trades are only in the average after costs. Sectors are those of today, from the SEC's industry codes.`,
  },
  {
    title: "What a box knows",
    text: "Only what was known when an event reached it: prices and volumes up to the last close, and filings from the minute the SEC accepted them. A price move and unusual volume are known at the close of that day. Events that follow from the calendar, prices or expected dates count from the second trading day on. An event that comes in before the 200 closes, 60 days or 20 days a rule needs does not pass it.",
  },
  {
    title: "Logic boxes",
    text: "Wait and Top signals decide just before an open, and the trade is made at that open. Both happen lets the later of the two through; if they come at the same moment, one of them. A signal that found no other, but came too close to the start or end of the data to be sure, is said to be not known. Days are counted between the opens the signals would trade at. No repeats counts from the last signal that went on, and lets the next one through after exactly that many days. Top signals keeps the highest values, even if the largest fall of a quiet day is a rise. Without enough history a signal ranks last, and still goes on when there is room. Among equal values the one that came first is kept.",
  },
  {
    title: "How a trade ends",
    text: "By its holding period, loss limit, profit target or a Close, whichever comes first. A limit or target is checked at every close, for there are no prices during the day, and ends the trade at the next open. So the result can be better or worse than the number you set. If several fall on the same open, a limit or target counts first, then the holding period, then a Close. An opposite trade in the same stock also ends it. Without an opening price that day it ends at the next one there is. A company that leaves the market ends its trade at the next open: at what was paid for a share where that is known, or at the last close if it was bought. If it failed or was delisted and nobody knows what was left, the result is not known: the trade is in no average, the page says how many there are, and the portfolio return has them at their last price. If its prices stop and no reason is known, the trade stays open at the last close.",
  },
  ...(has(data, "insider")
    ? [
        {
          title: "Insiders",
          text: "Shares bought or sold for money, as reported on Form 4. That can include private deals, for the form does not separate them. The trades of one report on one side are one event, and its amount is their sum. The same trade reported by several people counts once where that can be told. Only the day of a report is known, so the trade is made at the open after that day. Someone with several roles counts as the first of these: CEO, CFO, officer, director, 10% owner. Planned trades are those marked as made under a plan set up before (rule 10b5-1).",
        },
      ]
    : []),
  ...(has(data, "buyback")
    ? [
        {
          title: "Buybacks",
          text: "New programs and larger ones, found by rules in the text of filings, so some are wrong. About half came in the same filing as earnings. Their results then also hold the reaction to those.",
        },
      ]
    : []),
  ...(has(data, "upcoming")
    ? [
        {
          title: "Expected earnings",
          text: "No company announced these dates. Each is worked out from the releases of the company before it, and only from those known by that morning. A new release ends the older expectation. The real day can be earlier or later, so a trade can also open after the release.",
        },
      ]
    : []),
  ...(data && hasRule(data.offer, "debt")
    ? [
        {
          title: "Debt and cash",
          text: "Both from the balance sheet in the company's last report. Debt is what it has borrowed, short and long term. Operating leases do not count. Cash is cash and cash equivalents, without short-term investments. A report counts from 22:00 in New York on the day it was filed, for only the day is known. The figures are not known for banks, lenders, brokers and insurers, for companies whose filing does not show them clearly, and once the last report is too old. A signal that depends on such a figure goes no further, also not to the No of a Split, and the box says how many there were.",
        },
      ]
    : []),
  ...(data && Object.keys(data.periods).length > 0
    ? [
        {
          title: "Shorter periods",
          text: "Some events are known for less time than the prices. Their box says for which. Outside of it a box counts nothing, which does not mean that nothing happened.",
        },
      ]
    : []),
  { title: "What is listed", text: `The trade list has the newest ${MOST.trades} trades and ${MOST.others} other events, and Replay also the newest ${MOST.stopped} that stopped before an action. The numbers count all of them.` },
  { title: "Too few cases", text: `Below ${ENOUGH} closed trades chance outweighs everything else, so no result is shown. Open trades do not count toward the ${ENOUGH}.` },
  { title: "Versions tested", text: "Every different complete workflow whose results you have seen, counted a moment after your last change. Moving boxes does not count, nor does going back to one you had." },
  { title: "Older versions", text: "Results marked as from invented prices were saved before this page had real ones. They say nothing about real companies." },
  {
    title: "On and off",
    text: `Turning a workflow on keeps its version and the moment. From then on it is counted apart from the past test, and the boxes keep showing that test. It starts with a new ${money(startCash, { decimals: 0 })} of virtual money and no positions. Only events that became known after that moment count, and trades open at the next open after them. Logic boxes start anew as well: Both happen needs both signals after it. The first day is the next one the market opens. It is counted anew whenever you open the page, so it does not matter how often you do. Days are added once everything the workflow asks for is known about them.`,
  },
  {
    title: "Turning off or changing",
    text: "Off means that nothing new is opened. Open trades run to their own end, by their holding period, limits or a Close, and the numbers go on until the last one is closed. Turning it on again starts anew, with no positions. Changing a workflow that is on starts the next version, which is followed from its first result on. The old version opens nothing more, and its trades also run to their own end. Both are under Versions.",
  },
  {
    title: "Corrected data",
    text: "Prices, splits and filings are sometimes corrected later. If that changes days you were already shown, the page says so, with the numbers from before. It compares with what you were shown last, on any device.",
  },
  { title: "Where it is kept", text: "Workflows are saved in your account, so you find them on every device. The moments they were turned on and off are set by our server when it saves them. Without a connection a change waits in this browser until it can be saved. Nothing is sent to you and nothing is really traded." },
  {
    title: "Your portfolio",
    text: `The Portfolio page puts all workflows that were turned on into one account of ${money(startCash, { decimals: 0 })}, by the same rules. Here each one is counted by itself, so the numbers differ: there they share the money and the room for ${maxPositions} positions. A stock belongs to the workflow that opened it until that position ends, and what another one wants in it meanwhile is skipped. If two want it at the same open, the one turned on first gets it. Past trades stay there when a workflow is changed or deleted, and open ones run to their own end.`,
  },
];

/** Where each event and rule comes from, those without data last. */
function sources({ why, offer, periods }: DataState) {
  const events = (Object.keys(EVENTS) as EventType[]).map((e) => ({ name: EVENTS[e].name as string, key: `event:${e}`, only: periods[e] }));
  const rules = RULES_OFFERED.map((r) => ({ name: r.name, key: `rule:${r.rule}`, only: undefined }));
  const all = [...events, ...rules].map(({ name, key, only }) => ({ name, why: [why[key], only && `Data only from ${period({ first: only.from, last: only.through })}.`].filter(Boolean).join(" "), missing: (offer.boxes[key] ?? "missing") === "missing" }));
  return [
    { title: "Where each box gets it", list: all.filter((s) => !s.missing) },
    { title: "No real data yet", list: all.filter((s) => s.missing) },
  ].filter((group) => group.list.length > 0);
}

/** How every number on the page comes about. */
export default function Method({ onClose }: { onClose: () => void }) {
  const data = useData();
  return (
    <Dialog title="How this is counted" onClose={onClose}>
      {notes(data).map(({ title, text }) => (
        <div key={title} className={shared.detailText}>
          <h4>{title}</h4>
          <p>{text}</p>
        </div>
      ))}
      {data &&
        sources(data).map(({ title, list }) => (
          <div key={title} className={shared.detailText}>
            <h4>{title}</h4>
            <dl className={styles.sources}>
              {list.map(({ name, why }) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{why}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
    </Dialog>
  );
}
