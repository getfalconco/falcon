import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** Path of a static JSON file in this package's data/ folder. */
export const dataPath = (name: string): string => fileURLToPath(new URL(`../../data/${name}`, import.meta.url));

/** A data file's JSON. */
export const readData = <T>(name: string): T => JSON.parse(fs.readFileSync(dataPath(name), "utf8")) as T;
