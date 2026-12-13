import pg from "pg";
import { isAdminEmail } from "@/lib/admin/session";
import { contractLabel, valuePortfolio } from "@/lib/portfolio-holdings";
import { quotesFor, readPortfolio } from "@/lib/portfolio-store";
import {
  AUDIT_LIMIT,
  holdingsTotals,
  likePattern,
  membershipOf,
  portfolioLabel,
  splitName,
  type AuditAction,
  type AuditResponse,
  type HoldingsResponse,
  type UsersOrder,
  type UsersResponse,
} from "./shape";

/**
 * Server side of the admin's Database > Users page. Server only; every caller
 * has already checked the admin session (lib/admin/api.ts requireAdmin).
 *
 *   listUsers      auth.users (name from user_metadata.full_name, approval
 *                  from app_metadata), searched and sorted in SQL, one page,
 *                  with each user's stored portfolio accounts
 *                  (public.portfolio_accounts) for the Portfolio column
 *   listViews      the audit log, public.admin_audit_log, newest first
 *   viewPortfolio  writes the audit row FIRST, then reads the stored holdings
 *                  (lib/portfolio-store.ts readPortfolio) and values them with
 *                  the app's live prices (quotesFor: Yahoo, else the stored
 *                  close). Never calls SnapTrade. No audit row, no holdings.
 *   findUser, wasDeleted, writeAudit
 *                  the pieces of the admin's user deletion (./delete.ts)
 *
 * Connects with DATABASE_URL. Reads run in read-only transactions. Errors
 * carry a Postgres code only: never rows, names, emails or amounts, so
 * nothing about a member's holdings can reach a log line or an error body.
 */

export const AUDIT_TABLE = "admin_audit_log";

/** A database failure, carrying the Postgres error code only. */
export class UsersDbError extends Error {
  constructor(public code: string) {
    super(`admin users db ${code}`);
  }
}

/** The audit table is not there yet (migration not applied): holdings are refused. */
export class AuditMissing extends Error {
  constructor() {
    super("audit table missing");
  }
}

let pool: pg.Pool | null = null;
function db(): pg.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new UsersDbError("no_database_url");
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 15_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const codeOf = (err: unknown): string => (err && typeof err === "object" && "code" in err && typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : "query_failed");
const isMissing = (err: unknown) => codeOf(err) === "42P01";

async function readOnly<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  let client: pg.PoolClient | null = null;
  try {
    client = await db().connect();
    await client.query("begin read only");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (err) {
    await client?.query("rollback").catch(() => undefined);
    if (err instanceof UsersDbError || err instanceof AuditMissing) throw err;
    throw new UsersDbError(codeOf(err));
  } finally {
    client?.release();
  }
}

type UserDbRow = { id: string; email: string | null; created_at: Date; full_name: string | null; approved: boolean; waitlist: boolean; total: string };
type AccountDbRow = { user_id: string; source: string; institution: string | null };

/** One page of users, newest (or oldest) sign-up first, matching `q` in the email or full name. */
export async function listUsers(opts: { q: string; order: UsersOrder; limit: number; offset: number }): Promise<UsersResponse> {
  return readOnly(async (c) => {
    const pattern = likePattern(opts.q);
    const { rows } = await c.query<UserDbRow>(
      `select u.id, u.email, u.created_at,
              nullif(trim(u.raw_user_meta_data->>'full_name'), '') as full_name,
              coalesce(u.raw_app_meta_data->'approved' = 'true'::jsonb, false) as approved,
              coalesce(u.raw_app_meta_data->'waitlist' = 'true'::jsonb or u.raw_user_meta_data->'waitlist' = 'true'::jsonb, false) as waitlist,
              count(*) over () as total
         from auth.users u
        where ($1 = '' or u.email ilike $1 or u.raw_user_meta_data->>'full_name' ilike $1)
        order by u.created_at ${opts.order === "asc" ? "asc" : "desc"}, u.id
        limit $2 offset $3`,
      [pattern, opts.limit, opts.offset],
    );
    let total = rows.length ? Number(rows[0].total) : 0;
    if (!rows.length && opts.offset > 0) {
      const counted = await c.query<{ n: string }>(`select count(*) as n from auth.users u where ($1 = '' or u.email ilike $1 or u.raw_user_meta_data->>'full_name' ilike $1)`, [pattern]);
      total = Number(counted.rows[0]?.n ?? 0);
    }

    const accounts = new Map<string, AccountDbRow[]>();
    let portfoliosAvailable = true;
    if (rows.length) {
      await c.query("savepoint accounts");
      try {
        const res = await c.query<AccountDbRow>(`select user_id, source, institution from public.portfolio_accounts where user_id = any($1::uuid[])`, [rows.map((r) => r.id)]);
        for (const a of res.rows) accounts.set(a.user_id, [...(accounts.get(a.user_id) ?? []), a]);
      } catch (err) {
        if (!isMissing(err)) throw err;
        await c.query("rollback to savepoint accounts");
        portfoliosAvailable = false;
      }
    }

    return {
      rows: rows.map((r) => ({
        id: r.id,
        ...splitName(r.full_name),
        email: r.email ?? "",
        membership: membershipOf(r.approved, r.waitlist),
        signedUpAt: new Date(r.created_at).toISOString(),
        portfolio: portfolioLabel(accounts.get(r.id) ?? []),
        protected: isAdminEmail(r.email),
      })),
      total,
      portfoliosAvailable,
    };
  });
}

type AuditDbRow = { id: string; admin_email: string; action: AuditAction; target_user_id: string; target_email: string | null; created_at: Date; email: string | null; full_name: string | null };

/** The latest audit rows (portfolio views and deletions), newest first; `available: false` while the table is missing. */
export async function listViews(limit = AUDIT_LIMIT): Promise<AuditResponse> {
  try {
    return await readOnly(async (c) => {
      const { rows } = await c.query<AuditDbRow>(
        `select a.id, a.admin_email, a.action, a.target_user_id, a.target_email, a.created_at, u.email, nullif(trim(u.raw_user_meta_data->>'full_name'), '') as full_name
           from public.${AUDIT_TABLE} a
           left join auth.users u on u.id = a.target_user_id
          order by a.created_at desc, a.id desc
          limit $1`,
        [limit],
      );
      return {
        available: true as const,
        rows: rows.map((r) => ({
          id: Number(r.id),
          adminEmail: r.admin_email,
          action: r.action,
          userId: r.target_user_id,
          userEmail: r.email,
          userName: r.full_name,
          targetEmail: r.target_email,
          at: new Date(r.created_at).toISOString(),
        })),
      };
    });
  } catch (err) {
    if (err instanceof UsersDbError && err.code === "42P01") return { available: false, rows: [] };
    throw err;
  }
}

/** One user's id and email, or null when no such account exists. */
export async function findUser(userId: string): Promise<{ id: string; email: string | null } | null> {
  return readOnly(async (c) => {
    const { rows } = await c.query<{ id: string; email: string | null }>(`select id, email from auth.users where id = $1`, [userId]);
    return rows[0] ?? null;
  });
}

/** True when the audit log holds a deletion of this id. Throws AuditMissing while the table is missing. */
export async function wasDeleted(userId: string): Promise<boolean> {
  try {
    return await readOnly(async (c) => {
      const { rows } = await c.query(`select 1 from public.${AUDIT_TABLE} where target_user_id = $1 and action = 'delete_user' limit 1`, [userId]);
      return rows.length > 0;
    });
  } catch (err) {
    if (err instanceof UsersDbError && err.code === "42P01") throw new AuditMissing();
    throw err;
  }
}

/** Writes one audit row. Throws AuditMissing while the table is missing, UsersDbError when the insert fails. */
export async function writeAudit(adminEmail: string, action: AuditAction, target: { id: string; email: string | null }, keepEmail: boolean): Promise<void> {
  try {
    await db().query(`insert into public.${AUDIT_TABLE} (admin_email, action, target_user_id, target_email) values ($1, $2, $3, $4)`, [adminEmail, action, target.id, keepEmail ? target.email : null]);
  } catch (err) {
    if (isMissing(err)) throw new AuditMissing();
    if (err instanceof UsersDbError) throw err;
    throw new UsersDbError(codeOf(err));
  }
}

/**
 * Writes one 'view_portfolio' audit row (this admin, this user, now) and
 * returns it with the user's email and name. Null when no such user exists
 * (nothing written). Throws AuditMissing while the table is missing and
 * UsersDbError when the insert fails: either way no holdings are read.
 */
async function recordView(adminEmail: string, userId: string): Promise<{ viewedAt: string; email: string | null; name: string | null } | null> {
  try {
    const { rows } = await db().query<{ created_at: Date; email: string | null; full_name: string | null }>(
      `with target as (
         select id, email, nullif(trim(raw_user_meta_data->>'full_name'), '') as full_name from auth.users where id = $2
       ), ins as (
         insert into public.${AUDIT_TABLE} (admin_email, action, target_user_id)
         select $1, 'view_portfolio', id from target
         returning created_at
       )
       select ins.created_at, target.email, target.full_name from ins, target`,
      [adminEmail, userId],
    );
    const r = rows[0];
    return r ? { viewedAt: new Date(r.created_at).toISOString(), email: r.email, name: r.full_name } : null;
  } catch (err) {
    if (isMissing(err)) throw new AuditMissing();
    if (err instanceof UsersDbError) throw err;
    throw new UsersDbError(codeOf(err));
  }
}

/**
 * The user's stored holdings at live prices, for the "View portfolio" popup.
 * The audit row is written before anything is read; null when the user does
 * not exist.
 */
export async function viewPortfolio(adminEmail: string, userId: string): Promise<HoldingsResponse | null> {
  const view = await recordView(adminEmail, userId);
  if (!view) return null;
  const stored = await readPortfolio(userId);
  const quotes = stored.positions.length ? await quotesFor(stored.positions) : {};
  const v = valuePortfolio(stored.positions, quotes, stored.accounts);
  const positions = v.positions
    .map((p) => ({
      key: p.key,
      ticker: contractLabel(p),
      name: p.name,
      kind: p.kind,
      shares: p.quantity,
      price: p.lastPrice,
      priceSource: p.priceSource,
      value: p.value,
      dayChange: p.dayChange,
      dayChangePct: p.dayChangePct,
      currency: p.group,
    }))
    .sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0) || a.ticker.localeCompare(b.ticker));
  return {
    user: { id: userId, email: view.email, name: view.name },
    viewedAt: view.viewedAt,
    accounts: stored.accounts.map((a) => ({
      label: a.source === "paper" ? "Paper" : [a.institution, a.name].filter(Boolean).join(", ") || (a.source === "csv" ? "CSV import" : a.source === "screenshot" ? "Screenshot import" : "Brokerage"),
      source: a.source,
      cash: a.cash,
      currency: a.currency,
    })),
    positions,
    totals: holdingsTotals(v.totals, stored.accounts),
    at: Date.now(),
  };
}
