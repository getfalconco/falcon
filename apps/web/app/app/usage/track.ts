/** Tells the server what was used and what went wrong in this browser. Nobody waits for it, and nothing here can fail a page. */
import { pageOf, type UsageEvent } from "@/lib/usage";

const post = (path: string, body: object) => {
  // keepalive: also when the page is left right after it.
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
};

/** A workflow is counted again with every change to it, and all of them whenever the list opens: that is one use. */
const AGAIN = 5 * 60_000;
let counted = -Infinity;

/** Notes one thing that somebody did: only its name, from the list in lib/usage.ts. */
export function track(event: UsageEvent, page?: string) {
  if (event === "workflow-counted") {
    if (Date.now() - counted < AGAIN) return;
    counted = Date.now();
  }
  post("/usage", { event, page });
}

export const trackPage = (path: string) => {
  const page = pageOf(path);
  if (page === "company") track("company");
  else track("page", page);
};

const told = new Map<string, number>();
/** Reports an error, the same one at most every five minutes: its kind, the page and the place in the code. The server decides what becomes of it. */
export function reportProblem(error: { name?: string; stack?: string; digest?: string }) {
  const page = pageOf(window.location.pathname);
  const what = `${page} ${error.name} ${error.digest}`;
  if (Date.now() - (told.get(what) ?? -Infinity) < AGAIN) return;
  told.set(what, Date.now());
  post("/problem", { page, kind: error.name, stack: error.stack?.slice(0, 2000), digest: error.digest, version: process.env.FALCON_VERSION });
}

/** An error that nothing caught, when it is one of our own code: extensions put theirs into every page. */
export function reportUncaught(error: unknown) {
  if (error instanceof Error && error.name !== "AbortError" && error.stack?.includes(`${window.location.origin}/_next/`)) reportProblem(error);
}
