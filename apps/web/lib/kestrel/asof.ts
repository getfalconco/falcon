/**
 * Kestrel's asOf reader for the data sources the agents use. Every read is
 * bounded by an explicit asOf instant (nothing that did not exist yet is
 * seen) and runs in a read-only transaction. Server only.
 *
 *   bars     public.prices_daily; a session's bar counts from 18:00 New York
 *            that day (clock.ts lastReadableBarDate)
 *   stories  public.news_stories with an ok classification in
 *            public.news_classifications, published and classified by asOf
 *
 * No reader yet for options, insiders or short interest; the freshness page
 * shows those as "no reader" rather than reading around this module.
 */

import pg from "pg";
import { lastReadableBarDate } from "./clock";

export type Impact = "high" | "mid" | "low";

export type AsOfReader = {
  /** Newest bar date in [from, to] for a ticker that is readable at asOf, or null. */
  lastBarDay(ticker: string, from: string, to: string, asOf: string): Promise<string | null>;
  /** Newest published time per story kind (news, filing) in [from, asOf], published and classified by asOf. */
  lastStoryAt(q: { from: string; asOf: string; impacts: readonly Impact[] }): Promise<{ news: string | null; filing: string | null }>;
};

/** A reader over its own small pool (read-only transactions only). */
export function pgAsOfReader(url: string): AsOfReader {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  const pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });

  async function ro<R extends pg.QueryResultRow>(sql: string, params: unknown[]): Promise<R[]> {
    const c = await pool.connect();
    try {
      await c.query("begin transaction read only");
      const r = await c.query<R>(sql, params);
      await c.query("commit");
      return r.rows;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  return {
    async lastBarDay(ticker, from, to, asOf) {
      const cap = [to, lastReadableBarDate(Date.parse(asOf))].sort()[0]!;
      const r = await ro<{ day: string | null }>("select max(date)::text as day from public.prices_daily where ticker = $1 and date >= $2 and date <= $3", [ticker, from, cap]);
      return r[0]?.day ?? null;
    },
    async lastStoryAt(q) {
      const r = await ro<{ kind: string; last: Date | null }>(
        `select s.kind, max(s.published_at) as last
           from public.news_stories s
          where s.published_at >= $2 and s.published_at <= $3
            and exists (select 1 from public.news_classifications c
                         where c.story_id = s.id and c.status = 'ok' and c.impact = any($1) and c.created_at <= $3)
          group by s.kind`,
        [[...q.impacts], q.from, q.asOf],
      );
      const at = (kind: string) => {
        const v = r.find((x) => x.kind === kind)?.last;
        return v ? new Date(v).toISOString() : null;
      };
      return { news: at("news"), filing: at("filing") };
    },
  };
}
