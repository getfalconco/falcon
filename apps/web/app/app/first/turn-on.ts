/** Turns a ready workflow on, from a click only: it is counted, made and saved the way the Workflows page does it. */
import { track } from "../usage/track";
import { markOf } from "../workflows/flow";
import { NotSaved, keeperFor, loadAgain } from "../workflows/keeper";
import { newWorkflow, type Flow } from "../workflows/model";
import { PROBLEMS, problemOf, runOf, timeNow } from "../workflows/runs";
import { ROOM } from "../workflows/saving";
import { turnOn } from "../workflows/versions";

const NOT_SAVED = "It was not saved, so it is not on. Try again.";
const OUT = "You are signed out. Reload the page.";

/** "on" now, "already" on before, or why it is not. */
export async function turnOnReady({ name, flow }: { name: string; flow: Flow }): Promise<"on" | "already" | { problem: string }> {
  const [loaded, counted] = await Promise.all([loadAgain(), runOf(flow, "").run.catch(problemOf)]);
  if (!loaded) return { problem: NOT_SAVED };
  if (loaded.entries.some((e) => "workflow" in e && e.workflow.on && markOf(e.workflow.flow) === markOf(flow))) return "already";
  if (typeof counted === "string") return { problem: PROBLEMS[counted] };
  const keeper = keeperFor(loaded.user, loaded);
  try {
    const saved = await keeper.move(turnOn(newWorkflow(keeper.newId(), name, flow), counted.total, timeNow()));
    if (typeof saved === "string") return { problem: saved === "many" ? `You have ${ROOM} workflows, and there is no room for more. Delete one under Workflows first.` : NOT_SAVED };
  } catch (e) {
    return { problem: e instanceof NotSaved && e.why === "signed-out" ? OUT : NOT_SAVED };
  }
  track("workflow-created");
  track("workflow-on");
  return "on";
}
