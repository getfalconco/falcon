"use client";

import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import shared from "../portfolio.module.css";
import EmailsOff from "../EmailsOff";
import { savedNow } from "../saved-now";
import styles from "./follow.module.css";
import { NotSaved, followKeeper, shownOf } from "./keeper";
import { WORDS, type Known } from "./known";

const LONGEST = 10_000;

/** One for all buttons: a company can have two of them on a page. */
const keeper = followKeeper((cik, follow) =>
  savedNow(async () => {
    // It also arrives when the page is left right after the click.
    const response = await fetch("/follow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cik, follow }), keepalive: true, signal: AbortSignal.timeout(LONGEST) });
    if (!response.ok) throw new NotSaved(response.status === 409 ? "many" : response.status === 401 ? "out" : "failed");
    return (await response.json()) as { at: number };
  }, window.location.href),
);

/** Whether a company is followed as far as this page knows, and the click that changes it. */
export function useFollow(cik: string, known: Known) {
  const clicked = useSyncExternalStore(keeper.listen, () => keeper.of(cik), () => undefined);
  const { on, problem } = shownOf(clicked, known, cik);
  return { on, problem: problem && WORDS[problem], click: () => void keeper.click(cik, known) };
}

/** Follows a company from another place than its button. Followed already it stays so. */
export function followNow(cik: string, known: Known) {
  if (!shownOf(keeper.of(cik), known, cik).on) void keeper.click(cik, known);
}

type Props = { cik: string; name: string; known: Known | null; id?: string; /** In a list that keeps the focus itself and says what went wrong (Search.tsx). */ inList?: boolean; /** At the right edge of a head. */ atEnd?: boolean; /** Where one company is shown: says so when emails about it are off. */ alone?: boolean };

/** "Follow", or "Following" when it is pressed. Without `known` there is none: the list cannot be read, or its table is not there yet. */
export default function Follow({ known, ...company }: Props) {
  return known && <Button known={known} {...company} />;
}

function Button({ cik, name, known, id, inList, atEnd, alone }: Props & { known: Known }) {
  const { on, problem, click } = useFollow(cik, known);
  return (
    <span className={atEnd ? `${styles.follow} ${styles.atEnd}` : styles.follow}>
      <button id={id} type="button" tabIndex={inList ? -1 : undefined} className={shared.filter} aria-pressed={on} aria-label={`Follow ${name}`} data-on={on || undefined} onClick={click}>
        <HugeiconsIcon icon={on ? Tick02Icon : PlusSignIcon} size={13} strokeWidth={2} aria-hidden />
        {/* Both words have the same place, so that nothing beside the button moves. */}
        <span className={styles.words}>
          <span data-hidden={on || undefined}>Follow</span>
          <span data-hidden={!on || undefined}>Following</span>
        </span>
      </button>
      {!inList && <span role="status">{problem}</span>}
      {alone && on && !problem && <EmailsOff kind="companies" />}
    </span>
  );
}

/** On a page that lists the followed companies: makes it anew when one was followed that it does not have. */
export function KeepUp({ known }: { known: Known }) {
  const router = useRouter();
  const behind = useSyncExternalStore(keeper.listen, () => keeper.isBehind(known), () => false);
  useEffect(() => {
    if (behind) router.refresh();
  }, [behind, router]);
  return null;
}
