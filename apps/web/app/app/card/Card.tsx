"use client";

import Invoice03Icon from "@hugeicons/core-free-icons/Invoice03Icon";
import PieChart02Icon from "@hugeicons/core-free-icons/PieChart02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState, type KeyboardEvent } from "react";
import SignalDetail, { type Detail } from "../SignalDetail";
import type { Overview } from "../overview";
import Holdings from "./Holdings";
import Transactions from "./Transactions";
import css from "./card.module.css";

const TABS = [
  { name: "Holdings", icon: PieChart02Icon },
  { name: "Transactions", icon: Invoice03Icon },
];

type Props = { portfolio: Overview; /** The position that the page points at, which the chart above marks too. */ picked?: string | null; onPick?: (id: string | null) => void };

/** What the portfolio is made of, and everything that happened in it. */
export default function Card({ portfolio, ...pointing }: Props) {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<Detail | null>(null);
  const [own, setOwn] = useState<string | null>(null);
  const { picked = own, onPick = setOwn } = pointing;
  const id = useId();

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = { ArrowLeft: at + TABS.length - 1, ArrowRight: at + 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setAt(to % TABS.length);
    e.currentTarget.querySelectorAll("button")[to % TABS.length].focus();
  };

  return (
    <section className={css.card} aria-label="Holdings and transactions">
      <div className={css.tabs} role="tablist" aria-label="What to show" onKeyDown={onKeyDown}>
        {TABS.map(({ name, icon }, i) => (
          <button key={name} type="button" role="tab" id={`${id}tab${i}`} aria-controls={`${id}panel${i}`} aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={() => setAt(i)}>
            <HugeiconsIcon icon={icon} size={16} strokeWidth={1.75} aria-hidden />
            {name}
          </button>
        ))}
      </div>
      {/* Both stand in the same place, so the card is as high with the one as with the other. */}
      <div className={css.panels}>
        {[<Holdings key="holdings" portfolio={portfolio} picked={picked} onPick={onPick} onOpen={setOpen} />, <Transactions key="transactions" portfolio={portfolio} onOpen={setOpen} />].map((panel, i) => (
          <div key={TABS[i].name} role="tabpanel" id={`${id}panel${i}`} aria-labelledby={`${id}tab${i}`} className={css.panel} data-on={i === at || undefined}>
            {panel}
          </div>
        ))}
      </div>
      {open && <SignalDetail detail={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
