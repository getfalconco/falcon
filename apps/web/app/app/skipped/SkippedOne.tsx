"use client";

import { useCallback } from "react";
import type { Flow } from "../workflows/model";
import type { Which } from "../workflows/runs";
import Skipped, { type Ask } from "./Skipped";

/** Of one workflow by itself, for the part of the time that is shown beside it. */
export default function SkippedOne({ flow, which }: { flow: Flow; which?: Which }) {
  // Moving a box or writing a note changes nothing about it.
  const question = JSON.stringify({ flow: { boxes: flow.boxes.flatMap(({ at: _, ...box }) => (box.kind === "note" ? [] : [box])), lines: flow.lines }, ...which });
  const ask: Ask = useCallback((asked, signal) => fetch("/workflows/skipped", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...JSON.parse(question), ...asked }), signal }), [question]);
  return <Skipped ask={ask} />;
}
