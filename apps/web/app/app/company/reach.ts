/**
 * How far the figures of a company go, in words. SEC's data for all companies can come weeks after a report, so the page
 * names the report its figures end with, and says when Falcon knows of newer results that are not in that data yet.
 */
import type { Financials } from "@/lib/falcon/financials";
import { fullDate } from "../portfolio";
import type { CompanyRecords } from "../workflows/pack-files";
import { endName } from "./bars";
import { newestEnd } from "./figures";
import type { Release } from "./results";
import { SAME } from "./sheet";

const filed = (at: number) => fullDate(new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }));

/** "the report for the quarter to Sep 2026, filed on Nov 4, 2026": the newest one known before `moment`, when it was first filed. */
export function upTo(f: Financials, moment = Infinity): string | null {
  const end = newestEnd(f, moment);
  if (!end) return null;
  const { form, at } = f.reports.filter((r) => r.end === end && r.at < moment).reduce((a, b) => (b.at < a.at ? b : a));
  return `the report for the ${/^10-[QK]T/.test(form) ? "period" : form.startsWith("10-Q") ? "quarter" : "year"} to ${endName(end)}, filed on ${filed(at)}`;
}

/**
 * One sentence when newer results are known than the figures have, or null. There are two signs of them, and both are
 * filings: a balance sheet of a later quarter in the file that workflows ask, or results that were published after the
 * quarter that follows the newest report was over. Results before that day can be those of the same report or a word
 * ahead of the next, so they say nothing. Companies abroad report once a year, and what they file between is never in
 * that data.
 */
export function newerOf(f: Financials | null, releases: Release[], sheet: CompanyRecords["sheet"]): string | null {
  const end = f && newestEnd(f);
  if (!end || f.foreign) return null;
  if (sheet && Date.parse(sheet.end) - Date.parse(end) > SAME) return `It filed a newer report on ${filed(sheet.at)}. Its sales and profit are not in SEC's data yet, so they are not on this page.`;
  const next = Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) + 3, 1);
  const newest = Math.max(...releases.map((r) => r.at));
  return newest >= next ? `It published newer results on ${filed(newest)}. Their figures are not in SEC's data yet, so they are not on this page.` : null;
}
