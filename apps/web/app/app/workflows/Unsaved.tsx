"use client";

import { useState } from "react";
import shared from "../portfolio.module.css";
import { openView } from "./View";
import type { Keeper, Unsaved as Why, View } from "./keeper";
import { ROOM } from "./saving";
import styles from "./workflows.module.css";

const REASONS: Record<Why, string> = {
  offline: "Falcon cannot be reached, so the last changes are not saved yet.",
  "signed-out": "You are signed out, so the last changes are not saved yet. Reload the page to sign in again.",
  newer: "This workflow was changed on another device or in another tab. Your changes here are not saved.",
  gone: "This workflow was deleted on another device or in another tab. Your changes here are not saved.",
  many: `Your account has room for ${ROOM} workflows, so this one is not saved yet. Delete another one to make room.`,
  long: "With all its versions this workflow is larger than 200 KB, so the last changes are not saved. A copy starts without the old versions.",
  often: "Workflows were turned on and off too often, so this one cannot be turned on.",
  wrong: "The last changes could not be read by the server, so they are not saved.",
};
/** Those that are saved without anybody doing something here. */
const WAITS: Why[] = ["offline", "signed-out", "many"];

/** What is said of a workflow that is not saved, or null. */
export function unsavedSaid({ why, lost, workflow, saved }: View): string | null {
  if (!why) return null;
  const kept = lost
    ? "This browser cannot keep them either: they are lost when you leave this page."
    : why === "offline"
      ? "They are kept in this browser and saved once it works again."
      : WAITS.includes(why)
        ? "They are kept in this browser."
        : "";
  const later = WAITS.includes(why) && workflow.on !== (saved?.on ?? false) ? `It is turned ${workflow.on ? "on" : "off"} at the moment it is saved.` : "";
  return [REASONS[why], kept, later].filter(Boolean).join(" ");
}

/** Above the editor while the last changes are not in the account, with a choice where somebody has to make one. `settle` hands over what is still being changed. */
export default function Unsaved({ view, keeper, settle }: { view: View; keeper: Keeper; settle: () => void }) {
  const [full, setFull] = useState(false);
  const said = unsavedSaid(view);
  const { id, why } = view;
  if (!said) return null;
  const copy = () => {
    settle();
    const made = keeper.keepCopy(id);
    const lost = keeper.of(made);
    setFull(Boolean(lost && "lost" in lost && lost.lost));
    openView(made);
  };
  const leave = () => {
    keeper.openNewer(id);
    if (why === "gone") openView(null);
  };
  return (
    <div role="alert" className={`${styles.trouble} ${styles.choice}`}>
      <p>
        {said}
        {full && " The copy is not saved yet either."}
      </p>
      {(why === "newer" || why === "gone" || why === "long") && (
        <div className={styles.choices}>
          {why !== "long" && (
            <button type="button" className={shared.filter} onClick={leave}>
              {why === "newer" ? "Open the newer one" : "Drop my changes"}
            </button>
          )}
          <button type="button" className={shared.filter} onClick={copy}>
            Keep mine as a copy
          </button>
        </div>
      )}
    </div>
  );
}
