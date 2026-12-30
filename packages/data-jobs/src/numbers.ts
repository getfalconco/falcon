/**
 * "The numbers" of the company pages (apps/web/app/app/numbers), counted once a day for all stocks and put beside the
 * pack as numbers.json. The web app's own files do it, so that they count as its pages do. They are loaded when they are
 * needed and not imported, as for the emails (emails.ts): the image has a copy.
 *
 * After the pack is finished, for they are counted from its files, and its own reading and laying out then no longer needs memory.
 */

import { WEB } from "./emails.ts";

type Build = { buildNumbers: (folder: string) => Promise<string> };

/** Returns the day they were counted for. */
export async function addNumbers(folder: string, log: (line: string) => void): Promise<string> {
  const from = performance.now();
  const { buildNumbers } = (await import(new URL("app/app/numbers/build.ts", WEB).href)) as Build;
  const day = await buildNumbers(folder);
  log(`The numbers of all stocks counted for ${day}, in ${Math.round((performance.now() - from) / 1000)} seconds`);
  return day;
}
