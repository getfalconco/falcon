/** Shared pieces of the pilot and the main run. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT, ROOT } from "./net.ts";
import { documents, filingText, header, loadCompany, mainDocument, prefetch, type Company } from "./company.ts";
import { parseHtml } from "./html.ts";
import { metricsOf } from "./metrics.ts";
import { bagsOf, exhibitsOf, releasesOf, forFlags, type Release } from "./releases.ts";
import { coverage, flagDrops, sameMetric, stillThere, type FlagMetric, type FlagRelease, type Result } from "./flag.ts";

export type FrameRow = { cik: number; name: string; floats: { end: string; musd: number; accn: string }[] };
/** One CSV line to cells (quotes and doubled quotes). */
export function csvLine(l: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i]!;
    if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
export function readCsv(path: string): Record<string, string>[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean);
  const cols = csvLine(lines[0]!);
  return lines.slice(1).map((l) => Object.fromEntries(csvLine(l).map((v, i) => [cols[i]!, v])));
}
export const readFrame = (): FrameRow[] => readCsv(join(OUT, "frame.csv")).map((r) => ({
  cik: Number(r.cik), name: r.name!, floats: r.floats!.split(" ").map((f) => { const [end, musd, accn] = f.split(":"); return { end: end!, musd: Number(musd), accn: accn! }; }),
}));
export const readCiks = (file: string): number[] => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8").split(/\r?\n/).map((l) => Number(l.split(",")[0])).filter((n) => n > 0) : []);

export type Judged = { t: number; release: Release; result: Result };
export async function judge(cik: number, offline: boolean): Promise<{ company: Company; releases: Release[]; flat: FlagRelease[]; judged: Judged[] } | null> {
  const company = await loadCompany(cik);
  if (!company) return null;
  if (!offline) await prefetch(company);
  const releases = await releasesOf(company, { offline });
  const flat = releases.map(forFlags);
  return { company, releases, flat, judged: releases.map((release, t) => ({ t, release, result: flagDrops(flat, t) })) };
}
export const iso = (a: string): string => `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}T${a.slice(8, 10)}:${a.slice(10, 12)}:${a.slice(12, 14)}`;

/** The day the position would be opened, by weekdays alone (a holiday only moves the true day later). */
export function entryDay(accepted: string): string {
  const d = new Date(`${accepted.slice(0, 10)}T12:00:00Z`);
  const weekend = () => d.getUTCDay() === 0 || d.getUTCDay() === 6;
  if (weekend() || accepted.slice(11) >= "09:30:00") do d.setUTCDate(d.getUTCDate() + 1); while (weekend());
  return d.toISOString().slice(0, 10);
}
export type Elsewhere = { where: "" | "other 8-K" | "10-Q or 10-K of the quarter"; accession: string; checked: string[] };
/**
 * Is a flagged metric still given in another document known by entry: another
 * 8-K of the same days, or the 10-Q or 10-K of the quarter if it is already out?
 */
export async function elsewhere(c: Company, r: Release, m: FlagMetric): Promise<Elsewhere> {
  const at = iso(r.accepted), day = entryDay(at), known = `${day}T16:00:00`;
  const checked: string[] = [];
  const before = new Date(Date.parse(at.slice(0, 10)) - 86_400_000).toISOString().slice(0, 10);
  for (const f of c.filings) {
    if (!/^8-K/.test(f.form) || f.accession === r.accession || f.filed < before || f.filed > day) continue;
    const t = await filingText(c.cik, f.accession);
    if (iso(header(t).accepted) >= known) continue;
    checked.push(f.accession);
    for (const d of exhibitsOf(t)) {
      const p = parseHtml(d.body);
      if (stillThere(m.key, { metrics: metricsOf(p), bags: bagsOf(p) } as unknown as FlagRelease)) return { where: "other 8-K", accession: f.accession, checked };
    }
  }
  const has = async (acc: string): Promise<boolean> => {
    const t = await mainDocument(c.cik, acc);
    checked.push(acc);
    const p = parseHtml(documents(t)[0]?.body ?? "");
    return metricsOf(p).some((x) => sameMetric(m.key, x.key)) || bagsOf(p).some((b) => coverage(m.key, b) >= 0.8);
  };
  const periodic = c.filings.filter((f) => /^10-[QK]$/.test(f.form));
  const own = periodic.find((f) => f.report >= new Date(Date.parse(r.period) - 20 * 86_400_000).toISOString().slice(0, 10) && f.filed <= day);
  if (own && iso(header(await mainDocument(c.cik, own.accession)).accepted) < known) return (await has(own.accession)) ? { where: "10-Q or 10-K of the quarter", accession: own.accession, checked } : { where: "", accession: "", checked };
  return { where: "", accession: "", checked };
}
