/**
 * The CLI's lines: one JSON object a line, {"kind": "article", "data": {...}},
 * the last one {"kind": "next", "data": {...}}, what the next run needs
 * besides the rows. The same lines are read back as --previous and --in.
 */

import fs from "node:fs";

export type Line = { kind: string; data: unknown };

/** The lines of NDJSON text; anything that is not such an object (a package manager's banner) is skipped. Pure. */
export function parseLines(text: string): Line[] {
  const out: Line[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const o = JSON.parse(line) as Partial<Line>;
      if (typeof o.kind === "string" && "data" in o) out.push({ kind: o.kind, data: o.data });
    } catch {
      // A line cut short by a stopped run.
    }
  }
  return out;
}

/** Rows by kind. */
export class Rows {
  constructor(private lines: readonly Line[]) {}

  static read(files: readonly string[]): Rows {
    return new Rows(files.flatMap((f) => parseLines(fs.readFileSync(f, "utf8"))));
  }

  /** Every row of a kind, in file order. */
  of<T>(kind: string): T[] {
    return this.lines.filter((l) => l.kind === kind).map((l) => l.data as T);
  }

  /** The last `next` line, or null. */
  next<T>(): T | null {
    return this.of<T>("next").at(-1) ?? null;
  }
}
