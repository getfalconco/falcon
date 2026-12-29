/** Which companies somebody means and in which order: one way for the server (find.ts) and the browser (here.ts). Nothing here asks anybody. */
import type { Found } from "./lookup";

/** So many are shown. */
export const MOST = 8;

/** `low`: the name in small letters. `symbols`: every paper of the company, for a search only. */
export type Listed = Found & { symbols: string[]; low: string };

/** A ticker as the tables have it. Class shares are stored with a dash: BRK-B. */
export const symbolOf = (text: string) => text.toUpperCase().replace(/[./]/g, "-");

export const listed = ({ cik, ticker, name, sector, symbols }: Found & { symbols: string[] }): Listed => ({ cik, ticker, name, sector, symbols, low: name.toLowerCase() });

/**
 * That ticker first, then another paper with that symbol, tickers that begin with it, names that begin with it, names with
 * a word that does, and all other names with it. Within each the order of `all`, which has short tickers first (list.ts).
 */
export function ranked(all: readonly Listed[], q: string): Found[] {
  if (!q) return [];
  const [symbol, name] = [symbolOf(q), q.toLowerCase()];
  const word = ` ${name}`;
  const by: Listed[][] = [[], [], [], [], [], []];
  for (const c of all) {
    // A company that left the market may have no ticker any more.
    const place = c.ticker === symbol ? 0 : c.symbols.includes(symbol) ? 1 : c.ticker?.startsWith(symbol) ? 2 : c.low.startsWith(name) ? 3 : c.low.includes(word) ? 4 : c.low.includes(name) ? 5 : -1;
    if (place >= 0 && by[place].length < MOST) by[place].push(c);
  }
  return by.flat().slice(0, MOST).map(({ cik, ticker, name, sector }) => ({ cik, ticker, name, sector }));
}

/** The list on its way to the browser: column by column, which packs smaller, every sector written once, and symbols only where they are not the ticker. */
export type Packed = { sectors: string[]; ciks: number[]; tickers: (string | null)[]; names: string[]; sector: number[]; symbols: Record<number, string[]> };

export function pack(all: readonly Listed[]): Packed {
  const sectors = [...new Set(all.flatMap((c) => c.sector ?? []))];
  return {
    sectors,
    ciks: all.map((c) => Number(c.cik)),
    tickers: all.map((c) => c.ticker),
    names: all.map((c) => c.name),
    sector: all.map((c) => (c.sector === null ? -1 : sectors.indexOf(c.sector))),
    symbols: Object.fromEntries(all.map((c, i) => [i, c.symbols.filter((s) => s !== c.ticker)] as const).filter(([, more]) => more.length > 0)),
  };
}

export const unpack = ({ sectors, ciks, tickers, names, sector, symbols }: Packed): Listed[] =>
  ciks.map((cik, i) => listed({ cik: String(cik), ticker: tickers[i]!, name: names[i], sector: sectors[sector[i]] ?? null, symbols: symbols[i] ?? [] }));
