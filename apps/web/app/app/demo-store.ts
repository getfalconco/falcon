import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SCHEMA_VERSION, readDemoPortfolio, type DemoPortfolio } from "./demo-portfolio";

const TABLE = "demo_portfolios";

/**
 * The first sample had invented companies, which have no real prices. This is the SHA-256 of a row that still holds
 * exactly that sample: only such a row is replaced. invented.fixture.ts has the sample itself, for the tests.
 */
const FIRST_SAMPLE = "aa4b35b11133562cccc9e367d37e0474d7751037e8fbbfa85d9e236b8ef996d8";
const isFirstSample = (version: unknown, saved: DemoPortfolio) => version === 1 && createHash("sha256").update(JSON.stringify(saved)).digest("hex") === FIRST_SAMPLE;

/**
 * The user's own row, created from `first` when there is none yet, and replaced by it when it is the untouched first
 * sample. The database lets nobody read or write another user's row (supabase/migrations); asking for the user here
 * as well keeps a mistake there from showing one.
 */
export async function loadDemoPortfolio(db: SupabaseClient, userId: string, first: () => Promise<DemoPortfolio>): Promise<DemoPortfolio> {
  const read = async () => {
    const { data, error } = await db.from(TABLE).select("user_id, schema_version, data, updated_at").eq("user_id", userId).maybeSingle();
    if (error) throw new Error(`Could not read the demo portfolio (${error.code})`);
    if (data && data.user_id !== userId) throw new Error("The demo portfolio belongs to another user");
    return data;
  };
  let row = await read();
  if (!row) {
    // Two tabs may get here together: the second insert does nothing, and both read the first one's row.
    const { error } = await db.from(TABLE).upsert({ user_id: userId, schema_version: SCHEMA_VERSION, data: await first() }, { onConflict: "user_id", ignoreDuplicates: true });
    if (error) throw new Error(`Could not create the demo portfolio (${error.code})`);
    row = await read();
  } else if (isFirstSample(row.schema_version, readDemoPortfolio(row.schema_version, row.data))) {
    // Only as it was read: changed meanwhile, in another tab too, it stays, and is read again.
    const { error } = await db.from(TABLE).update({ schema_version: SCHEMA_VERSION, data: await first() }).eq("user_id", userId).eq("schema_version", 1).eq("updated_at", row.updated_at);
    if (error) throw new Error(`Could not renew the demo portfolio (${error.code})`);
    row = await read();
  }
  if (!row) throw new Error("The demo portfolio is missing");
  return readDemoPortfolio(row.schema_version, row.data);
}
