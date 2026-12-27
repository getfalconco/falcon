/**
 * Runs SQL files as the owner, in the order given: node --import tsx scripts/run-sql.ts --env-file <file> a.sql b.sql
 * Each file brings its own transaction. Stops at the first that fails.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvFile } from "@falcon/collectors";
import { connect } from "../src/db.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { "env-file": { type: "string" } } });
if (values["env-file"]) loadEnvFile(values["env-file"]);
const url = process.env.DATABASE_URL?.trim();
if (!url || !positionals.length) throw new Error("DATABASE_URL and at least one .sql file are needed");
const db = await connect(url);
try {
  for (const file of positionals) {
    await db.query(fs.readFileSync(file, "utf8"));
    console.log(`done: ${path.basename(file)}`);
  }
} catch (err) {
  console.error(`failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
