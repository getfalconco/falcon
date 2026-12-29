/**
 * Keeps the final period closed. Everything that is computed for the development period sees data only up to the end of
 * 2025; the final period is opened once, by a flag, and a file says on which commit.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cutAt, type Market } from "../../src/market.ts";

export const DEVELOPMENT = { from: "2025-01-01", to: "2025-09-30", knows: "2025-12-31" } as const;
export const FINAL = { from: "2026-01-01", to: "2026-09-30" } as const;
export type Opened = { readonly commit: string; readonly at: string };

/** The first session of each week from `from` to `to`; a week that began earlier is left out. Pure. */
export function startDays(days: readonly string[], from: string, to: string): string[] {
  const week = (d: string) => Math.floor((Date.parse(d) / 86_400_000 + 3) / 7);
  return days.filter((d, i) => d >= from && d <= to && (i === 0 || week(days[i - 1]!) !== week(d)));
}

/** The only way to the start days of a period: with the market as far as that period may see it. */
export function openPeriod(market: Market, opened: Opened | null): { market: Market; days: string[] } {
  if (opened) return { market, days: startDays(market.days, FINAL.from, FINAL.to) };
  const cut = cutAt(market, DEVELOPMENT.knows);
  return { market: cut, days: startDays(cut.days, DEVELOPMENT.from, DEVELOPMENT.to) };
}

/** Before any start day is used. */
export function checkDays(days: readonly string[], opened: Opened | null): void {
  const early = days.find((d) => d >= FINAL.from);
  if (early && !opened) throw new Error(`${early} is in the final period, which is closed`);
}

const git = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/**
 * Opens the final period, once: writes `file` before anything is computed. Refused without the flag, when the file is
 * there or was ever committed, and when something that takes part is not committed.
 */
export function openFinal(o: { root: string; file: string; flag: boolean; takesPart: readonly string[]; inputs: Record<string, string> }): Opened {
  if (!o.flag) throw new Error("the final period needs --final");
  const full = path.join(o.root, o.file);
  if (fs.existsSync(full) || git(o.root, "log", "--all", "--format=%h", "--", o.file)) throw new Error(`the final period was opened before: ${o.file}`);
  for (const f of o.takesPart) if (!git(o.root, "ls-files", "--", f)) throw new Error(`${f} is not committed: freeze both versions first`);
  const changed = git(o.root, "status", "--porcelain", "--", ...o.takesPart);
  if (changed) throw new Error(`not committed: ${changed}`);
  const opened = { commit: git(o.root, "rev-parse", "HEAD"), at: new Date().toISOString() };
  fs.writeFileSync(full, `${JSON.stringify({ ...opened, inputs: o.inputs }, null, 1)}\n`, { flag: "wx" });
  return opened;
}
