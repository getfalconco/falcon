/** The web app's search (apps/web/app/app/search/rank.ts) finds what the database's own search found, in the same order. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { database } from "./helpers.ts";

type Company = { cik: string; ticker: string | null; name: string; sector: string | null };
type List = { readList: (query: (sql: string, params?: unknown[]) => Promise<unknown[]>) => Promise<Company[]> };
type Rank = { MOST: number; symbolOf: (text: string) => string; ranked: (all: Company[], q: string) => Company[]; pack: (all: Company[]) => unknown; unpack: (packed: unknown) => Company[] };
const web = (file: string) => import(new URL(`../../../apps/web/app/app/search/${file}`, import.meta.url).href);

const literally = (text: string) => text.replace(/[\\%_]/g, "\\$&");
/** How the search was written before the browser had the list: what it must still find. */
const SEARCH = `select cik::text as cik, ticker, name, sector from falcon.companies where not is_benchmark and ($1 = any(symbols) or ticker like $2 or name ilike $3)
  order by case when ticker = $1 then 0 when $1 = any(symbols) then 1 when ticker like $2 then 2 when name ilike $4 then 3 when name ilike $5 then 4 else 5 end, length(ticker), ticker, cik limit $6`;

/** Ticker, name, sector and its other papers. */
const COMPANIES: [string | null, string, string | null, ...string[]][] = [
  ["A", "AGILENT TECHNOLOGIES, INC.", "Information Technology"], ["AA", "Alcoa Corp", "Materials"], ["AAPL", "Apple Inc.", "Information Technology"], ["APLE", "Apple Hospitality REIT, Inc.", "Real Estate"],
  ["C", "CITIGROUP INC", "Financials", "C-PN", "C-PR"], ["CAT", "CATERPILLAR INC", "Industrials"], ["CO", "Global Cord Co", null], ["GE", "GENERAL ELECTRIC CO", "Industrials"], ["GEV", "GE Vernova Inc.", "Industrials"],
  ["GM", "General Motors Co", "Consumer Discretionary", "GM-WTB"], ["BRK-B", "BERKSHIRE HATHAWAY INC", "Financials", "BRK-A"], ["BF-B", "BROWN FORMAN CORP", "Consumer Staples", "BF-A"], ["T", "AT&T INC.", "Communication Services", "T-PA"],
  ["TT", "Trane Technologies plc", "Industrials"], ["PCT", "100% Pure_Cycle \\ Technologies", "Materials"], ["OR", "O'Reilly (Old) Inc", null], ["INC", "Income Co-op", "Financials"], [null, "GENERAL OLD APPLE CORP", null, "GONE"], [null, "Apple Orchards", null],
];

test("every beginning of every ticker, symbol and name finds the same companies in the same order", async () => {
  const [{ owner }, { readList }, { MOST, symbolOf, ranked, pack, unpack }] = [await database(), (await web("list.ts")) as List, (await web("rank.ts")) as Rank];
  for (const [i, [ticker, name, sector, ...more]] of COMPANIES.entries())
    await owner("insert into falcon.companies (cik, ticker, name, sector, symbols, is_benchmark) values ($1, $2, $3, $4, $5, false)", [i + 1, ticker, name, sector, ticker ? [ticker, ...more] : more]);
  await owner("insert into falcon.companies (cik, ticker, name, symbols, is_benchmark) values (99, 'APX', 'Apple Index', '{APX}', true)");
  const all = unpack(JSON.parse(JSON.stringify(pack(await readList(owner)))));
  assert.equal(all.length, COMPANIES.length);

  const texts = new Set(["%", "_", "\\", "&", ".", "/", "-", "'", "(", ",", "brk.a", "BRK/B", "ß", "é", "nobody"]);
  for (const [ticker, name, , ...symbols] of COMPANIES)
    for (const from of [ticker ?? "", ...symbols, name, ...name.split(" "), name.slice(2)]) for (let n = 1; n <= Math.min(from.length, 9); n++) for (const text of [from.slice(0, n), from.slice(0, n).toLowerCase()]) if (text.trim()) texts.add(text.trim());
  for (const q of texts) {
    const [symbol, words] = [symbolOf(q), literally(q)];
    assert.deepEqual(ranked(all, q), await owner(SEARCH, [symbol, `${literally(symbol)}%`, `%${words}%`, `${words}%`, `% ${words}%`, MOST]), q);
  }
  assert.ok(texts.size > 200);
});
