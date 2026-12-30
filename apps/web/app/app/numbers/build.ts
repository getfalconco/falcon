/**
 * Counts "The numbers" for a finished pack and puts them beside it. The `daily` job loads this file (data-jobs,
 * src/numbers.ts), so nothing it imports may need a package of the web app.
 */
import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { readPack } from "../workflows/pack-files";
import { countNumbers } from "./count";
import { isNumbers, NUMBERS } from "./file";

/** The day it was counted for. */
export async function buildNumbers(folder: string): Promise<string> {
  const pack = await readPack(folder);
  const counted = countNumbers(pack);
  if (!isNumbers(counted, pack.tickers.length)) throw new Error("the numbers are not as described");
  const file = path.join(folder, NUMBERS);
  // Never half a file, also for somebody who reads it at this moment.
  await writeFile(`${file}.new`, JSON.stringify(counted));
  await rename(`${file}.new`, file);
  return counted.day;
}
