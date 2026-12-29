/** The middle of every sector, once for each pack: it takes the reports of all companies, so the page shows it when it is there. */
import { allFinancials } from "@/lib/falcon/financials";
import type { FilesPack } from "../workflows/pack-files";
import { multiplesOn, sectorsOf, type Multiples, type Sectors } from "./valuation";

export async function countSectors(pack: FilesPack, all: AsyncIterable<readonly [cik: string, f: Parameters<typeof multiplesOn>[2]]>): Promise<Sectors> {
  const last = pack.days.length - 1;
  const now: { place: number; now: Multiples }[] = [];
  const places = new Map(pack.tickers.map((_, place) => [pack.cikOf(place), place]));
  for await (const [cik, f] of all) {
    const place = places.get(cik);
    const multiples = place === undefined || place === pack.benchmark ? null : multiplesOn(pack, place, f, last);
    if (multiples) now.push({ place: place!, now: multiples });
  }
  return sectorsOf(pack, now);
}

const kept = new WeakMap<FilesPack, Promise<Sectors | null>>();
/** Null when the reports cannot be read. It is tried again with the next page then. */
export function sectorsNow(pack: FilesPack): Promise<Sectors | null> {
  let sectors = kept.get(pack);
  if (!sectors) {
    sectors = allFinancials().then((all) => all && countSectors(pack, all));
    kept.set(pack, sectors);
    sectors.then((s) => s === null && kept.delete(pack), () => kept.delete(pack));
  }
  return sectors;
}
