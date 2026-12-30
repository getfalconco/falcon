import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import css from "./card.module.css";

/** "Page 1 of 2" with its arrows. With one page there is nothing to turn. `of`: what is listed. */
export default function Pages({ of, at, count, onTurn }: { of: string; at: number; count: number; onTurn: (to: number) => void }) {
  if (count < 2) return null;
  return (
    <nav className={css.pages} aria-label={`Pages of ${of}`}>
      <span role="status">
        Page {(at + 1).toLocaleString("en-US")} of {count.toLocaleString("en-US")}
      </span>
      {([-1, 1] as const).map((by) => {
        const off = at + by < 0 || at + by >= count;
        // Not disabled: it keeps the focus of the keyboard on the last page.
        return (
          <button key={by} type="button" aria-label={by < 0 ? "Page before" : "Next page"} aria-disabled={off || undefined} onClick={() => !off && onTurn(at + by)}>
            <HugeiconsIcon icon={by < 0 ? ArrowLeft01Icon : ArrowRight01Icon} size={18} strokeWidth={1.75} aria-hidden />
          </button>
        );
      })}
    </nav>
  );
}
