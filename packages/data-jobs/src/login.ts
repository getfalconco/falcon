/** A password for one of the two limited roles. Only its SCRAM verifier goes to the database, so no log can hold the password. */

import crypto from "node:crypto";
import fs from "node:fs";
import type { Db } from "./db.ts";

/** What Postgres itself stores for a password (RFC 5803). Pure. */
export function verifier(password: string, salt: Buffer = crypto.randomBytes(16), rounds = 4096): string {
  const salted = crypto.pbkdf2Sync(password, salt, rounds, 32, "sha256");
  const key = (name: string) => crypto.createHmac("sha256", salted).update(name).digest();
  const stored = crypto.createHash("sha256").update(key("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${rounds}:${salt.toString("base64")}$${stored}:${key("Server Key").toString("base64")}`;
}

/**
 * The two roles, the variable each address is kept in, and the pooler port: 6543 suits a website (many short
 * connections), 5432 a job (one connection for the whole run).
 */
export const LOGINS = {
  falcon_reader: { name: "FALCON_READER_DATABASE_URL", port: "6543" },
  falcon_jobs: { name: "FALCON_JOBS_DATABASE_URL", port: "5432" },
} as const;
export type Role = keyof typeof LOGINS;

/** The owner's address with another role in it. Supabase's pooler wants `role.project`. */
export function addressFor(ownerUrl: string, role: Role, password: string): string {
  const u = new URL(ownerUrl);
  const project = u.username.includes(".") ? `.${u.username.split(".").slice(1).join(".")}` : "";
  u.username = role + project;
  u.password = password;
  if (u.hostname.endsWith(".pooler.supabase.com")) u.port = LOGINS[role].port;
  return u.toString();
}

/** Gives a role a new password and writes its address into an env file, in place of the one there. Prints neither. */
export async function newLogin(db: Pick<Db, "query">, role: Role, ownerUrl: string, envFile: string): Promise<void> {
  const password = crypto.randomBytes(24).toString("hex");
  const { name } = LOGINS[role];
  const line = `${name}=${addressFor(ownerUrl, role, password)}`;
  const text = fs.readFileSync(envFile, "utf8");
  const old = new RegExp(`^${name}=.*$`, "m");
  const next = old.test(text) ? text.replace(old, () => line) : `${text}${text.endsWith("\n") || !text ? "" : "\n"}${line}\n`;
  await db.query(`alter role ${role} login password '${verifier(password)}'`);
  fs.writeFileSync(envFile, next);
}
