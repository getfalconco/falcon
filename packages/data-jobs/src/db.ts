/** The database as the jobs use it. One connection, one statement at a time, so a purchase is never reserved inside somebody else's transaction. */

import pg from "pg";

export type Row = Record<string, any>;
export type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;
export type Db = {
  query: Query;
  /** All of `work` or nothing. Other queries wait until it is done. */
  tx: <T>(work: (query: Query) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

/** A Db from one connection that runs a statement: queues whatever is asked for at the same time. */
export function serialDb(run: Query, close: () => Promise<void>): Db {
  let last: Promise<unknown> = Promise.resolve();
  const next = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
  return {
    query: (sql, params) => next(() => run(sql, params)),
    tx: (work) =>
      next(async () => {
        await run("begin");
        try {
          const out = await work(run);
          await run("commit");
          return out;
        } catch (err) {
          await run("rollback").catch(() => undefined);
          throw err;
        }
      }),
    close: () => next(close),
  };
}

export async function connect(url: string): Promise<Db> {
  const at = new URL(url);
  const local = ["localhost", "127.0.0.1"].includes(at.hostname);
  // pg reads sslmode from the address as strict checking of a public CA; Supabase signs with its own.
  at.searchParams.delete("sslmode");
  const client = new pg.Client({ connectionString: at.toString(), ssl: local ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000, statement_timeout: 120_000 });
  // A connection lost between two statements fails the next statement; without a listener it would end the process.
  client.on("error", () => undefined);
  await client.connect();
  // Dates stay "YYYY-MM-DD" and bigints numbers; times come back as Date.
  client.setTypeParser(1082, (v) => v);
  client.setTypeParser(20, Number);
  client.setTypeParser(1700, Number);
  return serialDb(async (sql, params) => (await client.query(sql, params)).rows, () => client.end());
}
