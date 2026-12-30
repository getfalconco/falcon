import LazyChat from "./LazyChat";

/** On only for the exact value "on". A server setting, read for each request: it has no NEXT_PUBLIC_ name, so it never becomes part of the browser's code. */
export const chatIsOn = (env: Record<string, string | undefined>) => env.FALCON_ANALYST_CHAT === "on";

/**
 * The Analyst chat of the Portfolio page. Only its look so far: the messages are samples (samples.ts).
 *
 * Do not import Chat here, not even with import(): Next puts every client component that server code can reach into
 * the page's own files, shown or not. LazyChat is a client component of a few lines, and only there does import() make
 * a separate file, which the browser loads when the chat is shown. analyst.test.ts watches this.
 */
export default function Analyst() {
  return chatIsOn(process.env) ? <LazyChat /> : null;
}
