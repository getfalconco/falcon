"use client";

import ArrowRight02Icon from "@hugeicons/core-free-icons/ArrowRight02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import overview from "../overview.module.css";
import { openQuestions, type Start } from "./open";
import { holdOf, readyFor, type Answers } from "./ready";

const arrow = <HugeiconsIcon icon={ArrowRight02Icon} size={20} strokeWidth={1.75} aria-hidden />;

function Asking({ start, name, text }: { start: Start; name: string; text: string }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={() => openQuestions(start)}>
      <span>
        <b>{name}</b>
        {text}
      </span>
      {arrow}
    </button>
  );
}

/** What somebody can do before the first trade. `follows`: null when following does not work here. */
export default function Ways({ waits, interest, hold, follows }: Answers & { waits: boolean; follows: boolean | null }) {
  if (waits && follows !== false) return null;
  return (
    <div className={overview.ways}>
      {!waits &&
        (interest ? (
          <Asking start="ready" name="Look at your ready workflow" text={`${readyFor(interest, holdOf({ interest, hold })).name}. You turn it on yourself.`} />
        ) : (
          <Asking start="begin" name="Answer three short questions" text="Choose companies you know, and get one ready workflow to look at." />
        ))}
      {(waits || interest) && follows === false && <Asking start="companies" name="Follow companies you know" text="Their newest events then stand on this page." />}
      {!waits && (
        <Link href="/workflows">
          <span>
            <b>Build a workflow of your own</b>
            Say what Falcon should watch for, or start from an example.
          </span>
          {arrow}
        </Link>
      )}
    </div>
  );
}
