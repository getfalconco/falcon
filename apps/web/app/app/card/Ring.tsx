"use client";

import { money, percent } from "../portfolio";
import css from "./card.module.css";
import { RING, arcsOf, sliceAt, type Row, type Slice } from "./parts";

const { size, outer, inner } = RING;

type Props = { slices: Slice[]; /** The slice that is pointed at, */ on?: Slice; /** and the row, which can be one of several in it. */ row?: Row; onPick: (id: string | null) => void };

/** The holdings as a ring. What is pointed at, here or in the rows, is named in its middle. The rows below say the same in words. */
export default function Ring({ slices, on, row, onPick }: Props) {
  const arcs = arcsOf(slices);
  const all = slices.reduce((sum, s) => sum + s.amount, 0);
  const share = (amount: number) => percent(amount / all, { decimals: 1 });
  const shown = row ? { name: row.held?.ticker ?? row.name, amount: row.amount } : on;
  return (
    <div className={css.ring}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={slices.map((s) => `${s.name} ${share(s.amount)}`).join(", ")}
        data-on={on && slices.length > 1 ? true : undefined}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          onPick(sliceAt(arcs, e.clientX - box.left - size / 2, e.clientY - box.top - size / 2)?.id ?? null);
        }}
        onPointerLeave={() => onPick(null)}
      >
        {arcs.map((a) =>
          a.path ? (
            <path key={a.id} d={a.path} fill={a.color} stroke={a.color} strokeWidth={a.line} strokeLinejoin="round" data-on={a.id === on?.id || undefined} />
          ) : (
            <circle key={a.id} cx={size / 2} cy={size / 2} r={(outer + inner) / 2} fill="none" stroke={a.color} strokeWidth={outer - inner} />
          ),
        )}
      </svg>
      {shown && (
        <p aria-hidden>
          <span>{shown.name}</span>
          <b>{money(shown.amount, { decimals: 0 })}</b>
          <span>{share(shown.amount)}</span>
        </p>
      )}
    </div>
  );
}
