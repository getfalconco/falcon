"use client";

import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import UserIcon from "@hugeicons/core-free-icons/UserIcon";
import WorkflowSquare03Icon from "@hugeicons/core-free-icons/WorkflowSquare03Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, useState } from "react";
import type { Detail } from "../SignalDetail";
import type { Overview } from "../overview";
import overview from "../overview.module.css";
import { direction, fullDate, money } from "../portfolio";
import Pages from "./Pages";
import SortBy from "./SortBy";
import shared from "../portfolio.module.css";
import css from "./card.module.css";
import { SORTS, entriesOf, sorted, whenOf, type Entry, type Sort } from "./entries";

/** As many as the card has room for (its height in card.module.css). */
const ON_A_PAGE = 7;

function Ticket({ entry, today, onOpen }: { entry: Entry; today: string; onOpen: (detail: Detail) => void }) {
  const { what, by, ticker, name, day, waits, amount, profit, detail } = entry;
  const result = typeof profit === "number" ? money(profit, { plus: true, decimals: 0 }) : null;
  return (
    <li>
      <button type="button" className={css.ticket} aria-haspopup="dialog" onClick={() => onOpen(detail)}>
        <span>
          <b>{what}</b>
          <span className={css.by} title={by.hand ? undefined : by.name}>
            <i aria-hidden>
              <HugeiconsIcon icon={by.hand ? UserIcon : WorkflowSquare03Icon} size={12} strokeWidth={2} />
            </i>
            <span>{by.hand ? "You" : by.name}</span>
          </span>
          {day ? (
            <time dateTime={day} title={fullDate(day)}>
              {whenOf(entry, today)}
            </time>
          ) : (
            <time>{whenOf(entry, today)}</time>
          )}
          {!waits && (
            <span className={css.done}>
              <HugeiconsIcon icon={Tick02Icon} size={16} strokeWidth={2} role="img" aria-label="Done" />
            </span>
          )}
        </span>
        <span>
          <span className={css.name} title={name}>
            {name}
          </span>
          <span className={`${shared.tickerText} ${css.beside}`}>{ticker}</span>
          {result && <span className={`${css.profit} ${overview[direction(result)]}`}>{result}</span>}
          {amount !== undefined && <span className={css.chip}>{amount === null ? "Not known" : money(amount, { decimals: 0 })}</span>}
        </span>
      </button>
    </li>
  );
}

/** Everything that was opened and closed, and what waits for the next open. */
export default function Transactions({ portfolio, onOpen }: { portfolio: Overview; onOpen: (detail: Detail) => void }) {
  const [sort, setSort] = useState<Sort>("newest");
  const [page, setPage] = useState(0);
  const { closed, closedCount, corrected, today } = portfolio;
  const entries = useMemo(() => sorted(entriesOf(portfolio), sort), [portfolio, sort]);
  const count = Math.ceil(entries.length / ON_A_PAGE);
  const at = Math.min(page, Math.max(0, count - 1));
  return (
    <>
      {entries.length > 1 && (
        <div className={css.tools}>
          <SortBy
            all={SORTS}
            value={sort}
            onChange={(to) => {
              setSort(to);
              setPage(0);
            }}
          />
        </div>
      )}
      {entries.length === 0 ? (
        <p className={css.none}>No transactions yet</p>
      ) : (
        <ul className={css.tickets}>
          {entries.slice(at * ON_A_PAGE, (at + 1) * ON_A_PAGE).map((entry) => (
            <Ticket key={entry.id} entry={entry} today={today} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {closed.length < closedCount && at === count - 1 && <p className={css.note}>{closed.length.toLocaleString("en-US")} of {closedCount.toLocaleString("en-US")} closed trades</p>}
      {corrected && <p className={css.note}>{corrected}</p>}
      <Pages of="transactions" at={at} count={count} onTurn={setPage} />
    </>
  );
}
