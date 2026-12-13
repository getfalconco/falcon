/**
 * The admin's Database > Users page (app/admin/(panel)/users): the shapes the
 * API returns and the pure helpers behind them. No server imports, so the
 * client component and the tests use it too.
 */

export type Membership = "Member" | "Waitlist" | "Signed up";

export type AdminUserRow = {
  id: string;
  /** Given name(s): every word of the full name but the last. */
  name: string;
  /** The last word of the full name; empty for a one-word name. */
  surname: string;
  email: string;
  membership: Membership;
  /** ISO time of sign-up (auth.users.created_at). */
  signedUpAt: string;
  /** "Paper", the broker's name(s), "Screenshot import" or "CSV import", comma separated; null without a stored portfolio. */
  portfolio: string | null;
  /** On ADMIN_EMAILS: cannot be deleted from this page. */
  protected: boolean;
};

export type UsersOrder = "desc" | "asc";

export type UsersResponse = {
  rows: AdminUserRow[];
  total: number;
  /** False while public.portfolio_accounts is missing: every portfolio reads as none. */
  portfoliosAvailable: boolean;
};

export type AuditAction = "view_portfolio" | "delete_user" | "delete_user_failed";

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  view_portfolio: "Viewed portfolio",
  delete_user: "Deleted user",
  delete_user_failed: "Deletion failed",
};

export type AuditRow = {
  id: number;
  adminEmail: string;
  action: AuditAction;
  userId: string;
  /** The user's email and full name now; null once that account is deleted. */
  userEmail: string | null;
  userName: string | null;
  /** The email stored with a deletion (the account's email at that time); null for views. */
  targetEmail: string | null;
  at: string;
};

export type AuditResponse = { available: true; rows: AuditRow[] } | { available: false; rows: [] };

export type HoldingRow = {
  key: string;
  ticker: string;
  name: string;
  kind: string;
  shares: number | null;
  price: number | null;
  /** "live" (Yahoo quote), "close" (stored daily close) or "import" (the price saved with the import). */
  priceSource: "live" | "close" | "import" | null;
  value: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  currency: string;
};

export type HoldingsTotal = { currency: string; holdings: number; cash: number; total: number; dayChange: number | null };

export type HoldingsResponse = {
  user: { id: string; email: string | null; name: string | null };
  /** When this view was written to the audit log. */
  viewedAt: string;
  accounts: { label: string; source: string; cash: number | null; currency: string | null }[];
  positions: HoldingRow[];
  /** One per currency, largest first: positions at live prices plus account cash. */
  totals: HoldingsTotal[];
  at: number;
};

/** The error code the routes answer while public.admin_audit_log is missing. */
export const AUDIT_MISSING = "audit_table_missing";
export const AUDIT_MISSING_TEXT = "Audit table not created yet";

export const PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_QUERY = 100;
export const AUDIT_LIMIT = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** "Ada Lovelace" -> Ada / Lovelace; "Ali Kemal Yilmaz" -> Ali Kemal / Yilmaz; "Cher" -> Cher / "". */
export function splitName(full: string | null | undefined): { name: string; surname: string } {
  const words = (full ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length <= 1) return { name: words[0] ?? "", surname: "" };
  return { name: words.slice(0, -1).join(" "), surname: words[words.length - 1] };
}

/** Approval counts only from app_metadata (service role only); waitlist from either half. */
export function membershipOf(approved: boolean, waitlist: boolean): Membership {
  if (approved) return "Member";
  if (waitlist) return "Waitlist";
  return "Signed up";
}

/** The portfolio cell from a user's stored accounts; null without any. */
export function portfolioLabel(accounts: readonly { source: string; institution: string | null }[]): string | null {
  if (!accounts.length) return null;
  const labels: string[] = [];
  const add = (s: string) => {
    if (!labels.includes(s)) labels.push(s);
  };
  for (const a of accounts) if (a.source === "broker") add(a.institution?.trim() || "Brokerage");
  for (const a of accounts) if (a.source === "screenshot") add(a.institution?.trim() || "Screenshot import");
  for (const a of accounts) if (a.source === "csv") add(a.institution?.trim() || "CSV import");
  if (accounts.some((a) => a.source === "paper")) add("Paper");
  return labels.join(", ") || null;
}

/** A search box value as an ILIKE pattern ("%ada%"), with %, _ and \ taken literally; "" for no filter. */
export function likePattern(q: string): string {
  const s = q.trim().slice(0, MAX_QUERY);
  if (!s) return "";
  return `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The list request's query string, clamped. */
export function parseUsersQuery(params: URLSearchParams): { q: string; order: UsersOrder; limit: number; offset: number } {
  const limit = Number(params.get("limit"));
  const offset = Number(params.get("offset"));
  return {
    q: (params.get("q") ?? "").trim().slice(0, MAX_QUERY),
    order: params.get("order") === "asc" ? "asc" : "desc",
    limit: (PAGE_SIZES as readonly number[]).includes(limit) ? limit : DEFAULT_PAGE_SIZE,
    offset: Number.isInteger(offset) && offset >= 0 && offset <= 1_000_000 ? offset : 0,
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Per currency: the positions' live value and day change plus the accounts' cash. Largest total first. Pure. */
export function holdingsTotals(
  positionTotals: readonly { currency: string; value: number; dayChange: number | null }[],
  accounts: readonly { cash: number | null; currency: string | null }[],
): HoldingsTotal[] {
  const by = new Map<string, HoldingsTotal>();
  const get = (c: string) => {
    let t = by.get(c);
    if (!t) by.set(c, (t = { currency: c, holdings: 0, cash: 0, total: 0, dayChange: null }));
    return t;
  };
  for (const p of positionTotals) {
    const t = get(p.currency);
    t.holdings += p.value;
    if (p.dayChange !== null) t.dayChange = (t.dayChange ?? 0) + p.dayChange;
  }
  for (const a of accounts) if (a.cash !== null) get(a.currency ?? "USD").cash += a.cash;
  return Array.from(by.values())
    .map((t) => ({ ...t, holdings: r2(t.holdings), cash: r2(t.cash), total: r2(t.holdings + t.cash), dayChange: t.dayChange === null ? null : r2(t.dayChange) }))
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total) || a.currency.localeCompare(b.currency));
}
