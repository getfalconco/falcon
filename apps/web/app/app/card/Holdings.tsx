"use client";

import ChartLineData01Icon from "@hugeicons/core-free-icons/ChartLineData01Icon";
import PieChart02Icon from "@hugeicons/core-free-icons/PieChart02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import type { Detail } from "../SignalDetail";
import { drawLine, BOX } from "../chart-line";
import type { Overview } from "../overview";
import overview from "../overview.module.css";
import { direction, fullDate, money } from "../portfolio";
import Pages from "./Pages";
import Ring from "./Ring";
import SortBy from "./SortBy";
import shared from "../portfolio.module.css";
import css from "./card.module.css";
import { detailOf } from "./entries";
import { SORTS, rowsOf, slicesOf, type Row, type Sort } from "./parts";

/** As many as the card has room for (its height in card.module.css). */
const ON_A_PAGE = 8;
const whole = (n: number) => money(n, { decimals: 0 });

/** The value at every close, from the first day on. */
function Line({ days }: { days: Overview["days"] }) {
  const { sides, start } = drawLine(days.map((d) => d.value));
  const [first, last] = [days[0], days[days.length - 1]];
  return (
    <div className={css.line} role="img" aria-label={`The value from ${money(first.value)} on ${fullDate(first.date)} to ${money(last.value)} on ${fullDate(last.date)}`}>
      <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} preserveAspectRatio="none" aria-hidden>
        <path className={css.start} d={`M0 ${start}H${BOX.width}`} />
        {sides.map(({ side, line }) => (
          <path key={side} className={overview[side]} d={line} />
        ))}
      </svg>
      <p aria-hidden>
        <span>{fullDate(first.date)}</span>
        <span>{fullDate(last.date)}</span>
      </p>
    </div>
  );
}

function What({ row: { name, amount, color, held }, sort }: { row: Row; sort: Sort }) {
  const profit = held && sort === "profit" ? money(held.profit, { plus: true, decimals: 0 }) : null;
  return (
    <>
      <span className={css.color} style={{ background: color }} data-none={!color || undefined} aria-hidden />
      <span className={css.name} title={held && name}>
        {name}
      </span>
      {held && <span className={shared.tickerText}>{held.ticker}</span>}
      {held?.short && <span className={css.short}>Short</span>}
      <span className={css.amount}>
        {whole(amount)}
        {profit && <small className={overview[direction(profit)]}>{profit}</small>}
      </span>
    </>
  );
}

type Props = { portfolio: Overview; picked: string | null; onPick: (id: string | null) => void; onOpen: (detail: Detail) => void };

/** What the money is in: the ring, and below it a row for each. Every row is a part of the total above it, and all of them are that total. */
export default function Holdings({ portfolio, picked, onPick, onOpen }: Props) {
  const [view, setView] = useState<"ring" | "line">("ring");
  const [sort, setSort] = useState<Sort>("value");
  const [page, setPage] = useState(0);
  const { value, days } = portfolio;
  const slices = slicesOf(portfolio);
  const rows = rowsOf(portfolio, slices, sort);
  const count = Math.ceil(rows.length / ON_A_PAGE);
  const at = Math.min(page, count - 1);
  const [dollars, cents] = money(value).split(".");
  const slice = slices.find((s) => s.id === picked || s.ids.includes(picked!));
  return (
    <>
      <p className={css.total}>
        {dollars}
        <span>.{cents}</span>
      </p>
      <div className={css.picture}>{view === "ring" ? <Ring slices={slices} on={slice} row={rows.find((r) => r.id === picked)} onPick={onPick} /> : <Line days={days} />}</div>
      {(days.length > 1 || rows.length > 2) && (
        <div className={css.tools}>
          {days.length > 1 && (
            <div className={css.views} role="group" aria-label="Picture">
              {(["line", "ring"] as const).map((name) => (
                <button key={name} type="button" aria-label={name === "ring" ? "Holdings as a ring" : "Value as a line"} aria-pressed={view === name} onClick={() => setView(name)}>
                  <HugeiconsIcon icon={name === "ring" ? PieChart02Icon : ChartLineData01Icon} size={16} strokeWidth={1.75} aria-hidden />
                </button>
              ))}
            </div>
          )}
          {rows.length > 2 && (
            <SortBy
              all={SORTS}
              value={sort}
              onChange={(to) => {
                setSort(to);
                setPage(0);
              }}
            />
          )}
        </div>
      )}
      <ul className={css.rows}>
        {rows.slice(at * ON_A_PAGE, (at + 1) * ON_A_PAGE).map((row) => (
          <li key={row.id} data-on={(slice !== undefined && (row.id === picked || slice.id === picked) && slice.ids.includes(row.id)) || undefined} onPointerEnter={() => onPick(row.id)} onPointerLeave={(e) => e.pointerType !== "touch" && onPick(null)}>
            {row.held ? (
              <button type="button" aria-haspopup="dialog" onClick={() => onOpen(detailOf(row.held!))} onFocus={() => onPick(row.id)} onBlur={() => onPick(null)}>
                <What row={row} sort={sort} />
              </button>
            ) : (
              <div>
                <What row={row} sort={sort} />
              </div>
            )}
          </li>
        ))}
      </ul>
      <Pages of="holdings" at={at} count={count} onTurn={setPage} />
    </>
  );
}
