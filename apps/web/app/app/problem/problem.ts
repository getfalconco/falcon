/**
 * Reads a browser's report of an error. Whoever is signed in can send anything here, so only words from
 * fixed lists, numbers and the name of a script get through.
 */
import { isVersion, spotOf, type Trouble } from "@/lib/alerts";
import { isPage } from "@/lib/usage";

/** The kinds that browsers, React and Next.js have. Any other name could be a text. */
const KINDS = ["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError", "DOMException", "QuotaExceededError", "NotFoundError", "SecurityError", "InvalidStateError", "NotAllowedError", "TimeoutError", "NetworkError", "ChunkLoadError"];

export function readProblem({ page, kind, stack, digest, version }: Record<string, unknown>, own: string): Trouble {
  // An error of the server reaches the browser as a number only. The same number is in the server's log.
  const number = typeof digest === "string" && /^\d{1,12}$/.test(digest) ? digest : null;
  return {
    where: `${isPage(page) ? page : "other"} page, ${number ? "on the server" : "in the browser"}`,
    kind: number ? `error ${number}` : typeof kind === "string" && KINDS.includes(kind) ? kind : "Error",
    spot: number ? null : spotOf(stack),
    version: isVersion(version) ? version : own,
  };
}
