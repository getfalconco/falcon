import { randomUUID } from "crypto";
import { Snaptrade, SnaptradeAuth, type Account, type Balance } from "snaptrade-typescript-sdk";

/**
 * SnapTrade's Connection Portal for the one-time, read-only broker import:
 * the member goes straight to their broker's login (Robinhood, Fidelity...)
 * inside SnapTrade's portal, with no SnapTrade account of their own.
 *
 * Each import gets a throwaway SnapTrade user (TEMP_USER_PREFIX, the start
 * time and a random id; never the member's id). Its secret only travels in
 * the sealed, member-bound, short-lived ticket (lib/portfolio-server.ts), and
 * the user is deleted once the holdings are read, when the window is closed
 * or the page goes away (the client's discard call), and by a sweep of
 * leftovers older than TEMP_USER_TTL_MS at the start of each import. Deleting
 * the user removes its brokerage connection and data at SnapTrade.
 *
 * Env (server only; set, they switch the import from the OAuth app to this):
 *   SNAPTRADE_PARTNER_CLIENT_ID, SNAPTRADE_PARTNER_CONSUMER_KEY
 */

export const TEMP_USER_PREFIX = "falcon-import-";
/** Leftover throwaway users older than this are deleted by the next import's sweep. */
export const TEMP_USER_TTL_MS = 20 * 60_000;
/** SnapTrade broker slugs look like ROBINHOOD, INTERACTIVE-BROKERS-FLEX. */
export const BROKER_SLUG = /^[A-Z0-9][A-Z0-9-]{1,47}$/;

export function partnerKeys(): { clientId: string; consumerKey: string } | null {
  const clientId = process.env.SNAPTRADE_PARTNER_CLIENT_ID?.trim() ?? "";
  const consumerKey = process.env.SNAPTRADE_PARTNER_CONSUMER_KEY?.trim() ?? "";
  return clientId && consumerKey ? { clientId, consumerKey } : null;
}

export type PortalUser = { userId: string; userSecret: string };

/** The parts of SnapTrade's API the portal import uses; tests pass a stand-in. */
export type PortalApi = {
  register(userId: string): Promise<string>;
  login(user: PortalUser, opts: { broker?: string; customRedirect: string }): Promise<string>;
  accounts(user: PortalUser): Promise<Account[]>;
  positions(user: PortalUser, accountId: string): Promise<unknown>;
  balances(user: PortalUser, accountId: string): Promise<Balance[]>;
  deleteUser(userId: string): Promise<void>;
  listUsers(): Promise<string[]>;
};

/** SnapTrade's login call for the portal: read-only, at the broker's login, straight back to Falcon when done. */
export function portalLoginBody(user: PortalUser, { broker, customRedirect }: { broker?: string; customRedirect: string }) {
  return {
    ...user,
    ...(broker ? { broker } : {}),
    connectionType: "read" as const,
    immediateRedirect: true,
    customRedirect,
    connectionPortalVersion: "v4" as const,
  };
}

/** The real API with the partner keys. */
export function snaptradePortalApi(): PortalApi {
  const keys = partnerKeys();
  if (!keys) throw new Error("SnapTrade partner keys are not set");
  const client = new Snaptrade({ auth: SnaptradeAuth.commercialApiKey(keys) });
  return {
    async register(userId) {
      const secret = (await client.authentication.registerSnapTradeUser({ userId })).data.userSecret;
      if (!secret) throw new Error("SnapTrade returned no user secret");
      return secret;
    },
    async login(user, opts) {
      const data = (await client.authentication.loginSnapTradeUser(portalLoginBody(user, opts))).data as { redirectURI?: string };
      if (!data.redirectURI) throw new Error("SnapTrade returned no portal link");
      return data.redirectURI;
    },
    accounts: async (user) => (await client.accountInformation.listUserAccounts(user)).data ?? [],
    positions: async (user, accountId) => (await client.accountInformation.getAllAccountPositions({ ...user, accountId })).data,
    balances: async (user, accountId) => (await client.accountInformation.getUserAccountBalance({ ...user, accountId })).data ?? [],
    async deleteUser(userId) {
      await client.authentication.deleteSnapTradeUser({ userId });
    },
    listUsers: async () => (await client.authentication.listSnapTradeUsers()).data ?? [],
  };
}

export function tempUserId(now = Date.now()): string {
  return `${TEMP_USER_PREFIX}${now.toString(36)}-${randomUUID()}`;
}

/** When a throwaway user was made, from its id; null for any other id. */
export function tempUserStartedAt(id: string): number | null {
  if (!id.startsWith(TEMP_USER_PREFIX)) return null;
  const at = parseInt(id.slice(TEMP_USER_PREFIX.length).split("-")[0] ?? "", 36);
  return Number.isFinite(at) && at > 0 ? at : null;
}

const statusOf = (error: unknown) => (error as { response?: { status?: number } }).response?.status ?? (error instanceof Error ? error.name : "unknown");

/** Deletes a throwaway user (its connection and data go with it). Never throws; logs only the status. */
export async function endPortalUser(api: PortalApi, userId: string): Promise<boolean> {
  if (!userId.startsWith(TEMP_USER_PREFIX)) return false;
  try {
    await api.deleteUser(userId);
    return true;
  } catch (error) {
    console.error("[snaptrade portal] delete user failed", statusOf(error));
    return false;
  }
}

/** Deletes throwaway users left over from imports that never finished. Never throws; returns how many went. */
export async function sweepPortalUsers(api: PortalApi, now = Date.now()): Promise<number> {
  let ids: string[];
  try {
    ids = await api.listUsers();
  } catch (error) {
    console.error("[snaptrade portal] list users failed", statusOf(error));
    return 0;
  }
  const stale = ids.filter((id) => {
    const at = tempUserStartedAt(id);
    return at !== null && now - at > TEMP_USER_TTL_MS;
  });
  const done = await Promise.all(stale.map((id) => endPortalUser(api, id)));
  return done.filter(Boolean).length;
}

/**
 * A throwaway user and its portal link, straight to `broker`'s login when
 * given (SnapTrade's broker list otherwise), read-only, coming back to
 * `customRedirect` (which may depend on the user). A user made before a
 * failure is deleted again.
 */
export async function startPortal(
  api: PortalApi,
  opts: { broker?: string; customRedirect: string | ((user: PortalUser) => string); now?: number },
): Promise<PortalUser & { url: string }> {
  if (opts.broker && !BROKER_SLUG.test(opts.broker)) throw new Error("Unknown broker");
  const userId = tempUserId(opts.now);
  const userSecret = await api.register(userId);
  try {
    const user = { userId, userSecret };
    const customRedirect = typeof opts.customRedirect === "function" ? opts.customRedirect(user) : opts.customRedirect;
    const url = await api.login(user, { broker: opts.broker, customRedirect });
    return { userId, userSecret, url };
  } catch (error) {
    await endPortalUser(api, userId);
    throw error;
  }
}

/**
 * The throwaway user's accounts, waiting a little when the portal said it
 * finished but SnapTrade has not listed the new connection's accounts yet.
 */
export async function portalAccounts(api: PortalApi, user: PortalUser, { finished, tries = 4, waitMs = 1500, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)) }: { finished: boolean; tries?: number; waitMs?: number; sleep?: (ms: number) => Promise<unknown> }): Promise<Account[]> {
  for (let i = 0; ; i++) {
    const accounts = await api.accounts(user);
    if (accounts.length || !finished || i + 1 >= tries) return accounts;
    await sleep(waitMs);
  }
}
