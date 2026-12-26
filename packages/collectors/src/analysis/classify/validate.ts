/** Numbers a model's text must not invent. Pure. */

export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*(\.\d+)?/g)].map((m) => m[0].replace(/,/g, "").replace(/\.0+$/, ""));
}

/**
 * Numbers in `text` that none of the `sources` contain: what the model must
 * not invent. Small counting words are fine; years and quarter numbers count
 * as numbers too, so a mechanism cannot date anything the sources do not.
 */
export function inventedNumbers(text: string, sources: string[]): string[] {
  const known = new Set(sources.flatMap(numbersIn));
  return [...new Set(numbersIn(text))].filter((n) => !known.has(n) && !/^[1-5]$/.test(n));
}
