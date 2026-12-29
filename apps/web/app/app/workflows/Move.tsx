"use client";

import { useEffect, useState } from "react";
import shared from "../portfolio.module.css";
import { NotSaved, type Keeper } from "./keeper";
import type { Workflow } from "./model";
import { ROOM } from "./saving";
import { browserStorage, leftHere, noteAsked, noteMoved } from "./store";
import { plural } from "./words";
import styles from "./workflows.module.css";

const names = (all: Workflow[]) => all.map((w) => w.name).join(", ");

/**
 * Workflows from before there were accounts are only in this browser. Asks once, large, whether to move them, and is one
 * small line after a "Not now". They stay in the browser as they are; what was moved is noted beside them.
 */
export default function Move({ keeper }: { keeper: Keeper }) {
  const [left, setLeft] = useState<{ workflows: Workflow[]; unreadable: number; asked: boolean } | null>(null);
  const [moving, setMoving] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const look = () => {
    const { entries, asked } = leftHere(browserStorage());
    const workflows = entries.flatMap((e) => ("workflow" in e ? [e.workflow] : []));
    setLeft({ workflows, unreadable: entries.length - workflows.length, asked });
  };
  useEffect(look, []);

  const move = async () => {
    setMoving(true);
    setSaid(null);
    const moved: Workflow[] = [];
    let trouble = "";
    for (const w of left!.workflows) {
      try {
        const saved = await keeper.move(w);
        if (typeof saved === "string") {
          trouble = saved === "many" ? `Your account has room for ${ROOM} workflows.` : `${w.name} could not be saved${saved === "long" ? ": it is larger than 200 KB" : ""}.`;
          if (saved === "many") break;
          continue;
        }
        // Not before the account has it.
        noteMoved(browserStorage(), w.id);
        moved.push(saved.workflow);
      } catch (e) {
        trouble = e instanceof NotSaved && e.why === "signed-out" ? "You are signed out. Reload the page to sign in again." : "Falcon could not be reached.";
        break;
      }
    }
    const on = moved.filter((w) => w.on);
    const rest = left!.workflows.length - moved.length;
    setSaid(
      [
        moved.length > 0 && `${plural(moved.length, "workflow")} moved to your account.`,
        on.length > 0 && `${names(on)} ${on.length === 1 ? "was" : "were"} on and ${on.length === 1 ? "starts" : "start"} anew from now, with no positions. What ${on.length === 1 ? "it" : "they"} did before is not counted any more.`,
        trouble,
        rest > 0 && `${plural(rest, "workflow")} ${rest === 1 ? "is" : "are"} still only in this browser. Nothing is lost.`,
      ]
        .filter(Boolean)
        .join(" "),
    );
    setMoving(false);
    look();
  };

  const count = left?.workflows.length ?? 0;
  const button = (
    <button type="button" className={shared.filter} disabled={moving} onClick={() => void move()}>
      {moving ? "Moving" : "Move to your account"}
    </button>
  );
  const on = left?.workflows.filter((w) => w.on) ?? [];
  return (
    <>
      {said && (
        <p role="status" className={styles.trouble}>
          {said}
        </p>
      )}
      {count > 0 && (
        <div className={left!.asked || said ? styles.quietMove : `${styles.trouble} ${styles.choice}`}>
          <p>
            {left!.asked || said
              ? `${plural(count, "workflow")} only in this browser.`
              : `${plural(count, "workflow")} ${count === 1 ? "is" : "are"} only in this browser: ${names(left!.workflows)}. In your account you find ${count === 1 ? "it" : "them"} on every device.${on.length > 0 ? ` ${names(on)} ${on.length === 1 ? "is" : "are"} on and would start anew from the moment you move ${on.length === 1 ? "it" : "them"}.` : ""}`}
          </p>
          <div className={styles.choices}>
            {button}
            {!left!.asked && !said && (
              <button
                type="button"
                className={shared.filter}
                disabled={moving}
                onClick={() => {
                  noteAsked(browserStorage());
                  look();
                }}
              >
                Not now
              </button>
            )}
          </div>
        </div>
      )}
      {left !== null && left.unreadable > 0 && <p className={styles.quietMove}>{plural(left.unreadable, "older workflow")} in this browser cannot be read and {left.unreadable === 1 ? "stays" : "stay"} there as {left.unreadable === 1 ? "it is" : "they are"}.</p>}
    </>
  );
}
