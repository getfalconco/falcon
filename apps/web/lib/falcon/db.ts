import "server-only";
import pg from "pg";
import { SUPABASE_CA } from "./supabase-ca";

/** One read of the falcon schema. Values only ever go in `params`. */
export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

let pool: pg.Pool | null = null;

/** Signs in as falcon_reader, which can read the falcon schema and nothing else. */
function connection(): pg.Pool {
  if (pool) return pool;
  const url = process.env.FALCON_READER_DATABASE_URL;
  if (!url) throw new Error("FALCON_READER_DATABASE_URL is not set");
  const at = new URL(url);
  const local = at.hostname === "localhost" || at.hostname === "127.0.0.1";
  // pg takes sslmode in the address for a check against public CAs; Supabase signs with its own.
  // One connection more than one person can have at a time (turns.ts).
  at.searchParams.delete("sslmode");
  pool = new pg.Pool({ connectionString: at.toString(), ssl: local ? false : { ca: SUPABASE_CA }, max: 3, connectionTimeoutMillis: 8_000, idleTimeoutMillis: 10_000, query_timeout: 10_000 });
  // An idle connection that drops is replaced by the next query; without a listener it would end the process.
  pool.on("error", () => undefined);
  return pool;
}

export const isConnected = () => Boolean(process.env.FALCON_READER_DATABASE_URL);

/** For the server only, and only for someone who is signed in: the data's licences do not allow passing it on. */
export const read: Query = async (sql, params) => (await connection().query(sql, params)).rows;

/**
 * The one thing this role may write, through a function of the database that does nothing else: whether an error may be
 * told now (lib/alerts.ts). Null is "not now". Its transactions are read only unless they say otherwise.
 */
export async function claimAlert(what: string, times: number): Promise<number | null> {
  const client = await connection().connect();
  let failed = true;
  try {
    await client.query("begin read write");
    const { rows } = await client.query<{ n: number | null }>("select falcon.claim_site_alert($1, $2) as n", [what, times]);
    await client.query("commit");
    failed = false;
    return rows[0].n;
  } finally {
    // After an error the connection goes, and the transaction with it.
    client.release(failed);
  }
}
