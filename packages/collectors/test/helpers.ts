/** Shared by the tests of the paid sources: a client with a fake HTTP and a budget, and a caller that keeps what a run returns. */
import { DatabentoClient, type HttpFn } from "../src/shared/databento.ts";
import { SpendGuard } from "../src/shared/spend.ts";
import type { KnownEntry } from "../src/sources/options/chains.ts";
import { OptionsRows, type OptionsRow } from "../src/sources/options/rows.ts";

export const fakeClient = (http: HttpFn, maxUsd = 100) => new DatabentoClient({ http, apiKey: "k", guard: new SpendGuard(maxUsd), sleep: async () => {} });

/** Rows kept between runs, the way a caller that stores nothing here would pass them back in as `previous`. */
export class KeptRows {
  rows: OptionsRow[] = [];

  /** Rows as an earlier run would have returned them. */
  seed(date: string, entries: Iterable<[string, KnownEntry]>): void {
    this.rows.push(...new OptionsRows(this.rows).add(date, new Map(entries)));
  }

  get(ticker: string, date: string): OptionsRow | undefined {
    return this.rows.find((r) => r.ticker === ticker && r.date === date);
  }

  get io() {
    return { previous: this.rows.slice(), onRows: (r: OptionsRow[]) => void this.rows.push(...r) };
  }
}
