/** What the US Treasury pays for 3 months and for 1 year, a day at a time: its par yield curve, free and public. */

import fs from "node:fs";

/** Fractions a year, by day, oldest first. */
export type Rates = ReadonlyArray<{ day: string; months3: number; year1: number }>;

/** One year of the Treasury's own table. Pure. */
export function ratesIn(csv: string): Rates {
  const [head, ...lines] = csv.trim().split(/\r?\n/).map((l) => l.replaceAll('"', "").split(","));
  const [short, long] = [head!.indexOf("3 Mo"), head!.indexOf("1 Yr")];
  if (short < 0 || long < 0) throw new Error("the Treasury's table has other columns");
  return lines
    .flatMap((l) => {
      const [month, day, year] = l[0]!.split("/");
      const [months3, year1] = [Number(l[short]), Number(l[long])];
      return l[short] && l[long] && months3 >= 0 && year1 >= 0 ? [{ day: `${year}-${month}-${day}`, months3: months3 / 100, year1: year1 / 100 }] : [];
    })
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The last rate from before a day: that day's own comes out in the evening. Null when it is over ten days old. Pure. */
export function rateBefore(rates: Rates, day: string): Rates[number] | null {
  const r = rates.findLast((x) => x.day < day);
  return r && Date.parse(day) - Date.parse(r.day) <= 10 * 86_400_000 ? r : null;
}

/** All years from `from` to the one of `today`. A finished year is asked for once. */
export async function readRates(dir: string, from: number, today: string): Promise<Rates> {
  fs.mkdirSync(dir, { recursive: true });
  const out: Array<Rates[number]> = [];
  const now = Number(today.slice(0, 4));
  for (let year = from; year <= now; year++) {
    const file = `${dir}/treasury-${year}.csv`;
    const done = fs.existsSync(file) && (new Date(fs.statSync(file).mtimeMs).getUTCFullYear() > year || new Date(fs.statSync(file).mtimeMs).toISOString().slice(0, 10) === today);
    if (!done) {
      const res = await fetch(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`the Treasury answered ${res.status}`);
      const text = await res.text();
      ratesIn(text);
      fs.writeFileSync(file, text);
    }
    out.push(...ratesIn(fs.readFileSync(file, "utf8")));
  }
  return out;
}
