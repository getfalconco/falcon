const LONG = 400;
/** A few words more are shown at once: a button for one line helps nobody. */
const SPARE = 60;

/** The first 400 characters of a long text, up to the end of a word, or null for one that is short enough to be shown whole. */
export function beginningOf(text: string): string | null {
  if (text.length <= LONG + SPARE) return null;
  const cut = text.slice(0, LONG + 1);
  const space = cut.search(/\s\S*$/);
  // Without a space nearby it is cut anywhere, but never through the middle of one sign.
  return (space > LONG / 2 ? cut.slice(0, space) : cut.slice(0, LONG).replace(/[\uD800-\uDBFF]$/, "")).trimEnd();
}
