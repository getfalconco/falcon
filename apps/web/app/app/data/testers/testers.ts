/** Who of the testers came, what they used and what they said. The connection comes from the caller, so tests can give their own. */
import { isOwner, list } from "@/lib/auth/owner";
import type { Query } from "@/lib/falcon/db";

export type Said = { id: number; at: string; body: string; page: string; version: string; screenshot: boolean };
/** `id` is null for an address on the list that has no account yet. `days` are in UTC, the newest first. */
export type Tester = { email: string; id: string | null; owner: boolean; days: string[]; lastAt: Date | null; used: string[]; feedback: Said[] };

type Env = Readonly<Record<string, string | undefined>>;
type Row = { id: string; email: string; days: string[]; last_at: Date | null; used: Record<string, number>; feedback: Said[] };

/** What the database calls it, and what the page does, in the order of the page. */
const WORDS: [string, string][] = [
  ["signed-in", "Signed in"],
  ["page portfolio", "Portfolio page"],
  ["page events", "Events page"],
  ["company", "A company's page"],
  ["page workflows", "Workflows page"],
  ["workflow-created", "Made a workflow"],
  ["workflow-counted", "Counted a workflow"],
  ["workflow-on", "Turned a workflow on"],
  ["workflow-off", "Turned a workflow off"],
  ["page data", "Data page"],
  ["page testers", "Testers page"],
  ["page other", "Another page"],
  ["feedback", "Sent feedback"],
  ["error", "Saw an error"],
];

/** The accounts on FALCON_TESTERS, the last to come first, then those who never came, and the owner at the end. */
export async function readTesters(query: Query, env: Env): Promise<Tester[]> {
  const listed = [...new Set(list(env.FALCON_TESTERS?.toLowerCase()))];
  const ids = list(env.ADMIN_USER_IDS).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const rows = await query<Row>(
    `select id::text as id, email, array(select d::text from unnest(days) d order by d desc) as days, last_at, used, feedback from falcon.site_testers($1::text[], $2::uuid[])`,
    [[...listed, ...list(env.ADMIN_EMAILS?.toLowerCase())], ids],
  );
  const there = rows.map(({ last_at: lastAt, used, ...row }): Tester => ({ ...row, lastAt, owner: isOwner({ ...row, verified: true }, env), used: WORDS.flatMap(([what, words]) => (used[what] ? [`${words} ${used[what].toLocaleString("en-US")}`] : [])) }));
  const known = new Set(there.map((t) => t.email.toLowerCase()));
  const missing = listed.filter((email) => !known.has(email)).map((email): Tester => ({ email, id: null, owner: false, days: [], lastAt: null, used: [], feedback: [] }));
  return [...there, ...missing].sort((a, b) => Number(a.owner) - Number(b.owner) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0) || a.email.localeCompare(b.email, "en"));
}

const DAY = 86_400_000;

/** How many testers came on at least 3 different days of the last 7, today included. The owner is not one. */
export function cameBack(testers: Tester[], now: Date): number {
  const first = new Date(now.getTime() - 6 * DAY).toISOString().slice(0, 10);
  return testers.filter((t) => !t.owner && t.days.filter((d) => d >= first).length >= 3).length;
}
