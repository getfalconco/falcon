// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/snaptrade-portal.test.ts
// The Connection Portal import with SnapTrade stood in for: nothing leaves the machine.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  BROKER_SLUG,
  TEMP_USER_PREFIX,
  TEMP_USER_TTL_MS,
  endPortalUser,
  portalAccounts,
  portalLoginBody,
  startPortal,
  sweepPortalUsers,
  tempUserId,
  tempUserStartedAt,
  type PortalApi,
} from "./snaptrade-portal";
import { brokerHoldings, brokerMode, endBrokerAccess, readBrokerTicket, readPortalState, readPortalTicketForDiscard, startBrokerPortal } from "./portfolio-server";
import { BROKERS } from "./integrations";

/** A stand-in SnapTrade that records every call. */
function fakeApi({ users: startUsers, accountList, ...over }: Partial<PortalApi> & { users?: string[]; accountList?: unknown[] } = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const users = new Set(startUsers ?? []);
  const log = (name: string, ...args: unknown[]) => calls.push({ name, args });
  const api: PortalApi = {
    register: async (userId) => {
      log("register", userId);
      users.add(userId);
      return "secret-" + userId.slice(-4);
    },
    login: async (user, opts) => {
      log("login", user, opts);
      return `https://app.snaptrade.example/portal?b=${opts.broker ?? ""}`;
    },
    accounts: async (user) => {
      log("accounts", user);
      return (accountList ?? []) as never;
    },
    positions: async () => ({ results: [] }),
    balances: async () => [],
    deleteUser: async (userId) => {
      log("deleteUser", userId);
      users.delete(userId);
    },
    listUsers: async () => [...users],
    ...over,
  };
  return { api, calls, users };
}

const ENV = ["SNAPTRADE_PARTNER_CLIENT_ID", "SNAPTRADE_PARTNER_CONSUMER_KEY", "SNAPTRADE_CLIENT_ID", "SNAPTRADE_CLIENT_SECRET", "SNAPTRADE_CONSUMER_KEY"];
let saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  process.env.SNAPTRADE_PARTNER_CLIENT_ID = "TEST-CLIENT";
  process.env.SNAPTRADE_PARTNER_CONSUMER_KEY = "test-consumer-key-for-sealing";
  // Nothing may reach the network.
  globalThis.fetch = (async () => {
    throw new Error("no network in tests");
  }) as typeof fetch;
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  globalThis.fetch = realFetch;
});

test("the portal login is read-only, at the broker, and comes straight back", () => {
  const body = portalLoginBody({ userId: "u", userSecret: "s" }, { broker: "ROBINHOOD", customRedirect: "https://x/done" });
  assert.deepEqual(body, {
    userId: "u",
    userSecret: "s",
    broker: "ROBINHOOD",
    connectionType: "read",
    immediateRedirect: true,
    customRedirect: "https://x/done",
    connectionPortalVersion: "v4",
  });
  assert.equal("broker" in portalLoginBody({ userId: "u", userSecret: "s" }, { customRedirect: "https://x" }), false);
});

test("throwaway user ids carry their start time and never anything else", () => {
  const id = tempUserId(1_700_000_000_000);
  assert.ok(id.startsWith(TEMP_USER_PREFIX));
  assert.equal(tempUserStartedAt(id), 1_700_000_000_000);
  assert.equal(tempUserStartedAt("some-member-uuid"), null);
  assert.notEqual(tempUserId(), tempUserId());
});

test("startPortal makes a user and logs it in at the broker; a failed login deletes the user", async () => {
  const ok = fakeApi();
  const portal = await startPortal(ok.api, { broker: "ROBINHOOD", customRedirect: (u) => `https://x/done?u=${u.userId}` });
  assert.ok(portal.url.includes("b=ROBINHOOD"));
  const login = ok.calls.find((c) => c.name === "login")!;
  assert.deepEqual((login.args[1] as { customRedirect: string }).customRedirect, `https://x/done?u=${portal.userId}`);
  assert.equal(ok.calls.some((c) => c.name === "deleteUser"), false);

  const bad = fakeApi({
    login: async () => {
      throw Object.assign(new Error("boom"), { response: { status: 500 } });
    },
  });
  await assert.rejects(startPortal(bad.api, { broker: "ROBINHOOD", customRedirect: "https://x" }));
  assert.equal(bad.users.size, 0, "the user made before the failure is gone");

  await assert.rejects(startPortal(ok.api, { broker: "robinhood; drop", customRedirect: "https://x" }), /Unknown broker/);
});

test("the sweep deletes only throwaway users older than the TTL", async () => {
  const now = 1_800_000_000_000;
  const old = tempUserId(now - TEMP_USER_TTL_MS - 1);
  const fresh = tempUserId(now - 60_000);
  const f = fakeApi({ users: [old, fresh, "member-linked-user"] });
  assert.equal(await sweepPortalUsers(f.api, now), 1);
  assert.deepEqual([...f.users].sort(), [fresh, "member-linked-user"].sort());
});

test("ending a user never throws and leaves non-throwaway ids alone", async () => {
  const f = fakeApi({
    deleteUser: async () => {
      throw new Error("down");
    },
  });
  assert.equal(await endPortalUser(f.api, tempUserId()), false);
  assert.equal(await endPortalUser(f.api, "member-linked-user"), false);
});

test("portalAccounts waits for a just-finished connection, not for an abandoned one", async () => {
  let n = 0;
  const f = fakeApi();
  f.api.accounts = async () => (++n >= 3 ? ([{ id: "a1" }] as never) : []);
  const sleeps: number[] = [];
  const got = await portalAccounts(f.api, { userId: "u", userSecret: "s" }, { finished: true, sleep: async (ms) => sleeps.push(ms) });
  assert.equal(got.length, 1);
  assert.equal(sleeps.length, 2);
  n = 0;
  assert.equal((await portalAccounts(f.api, { userId: "u", userSecret: "s" }, { finished: false })).length, 0);
});

test("the partner keys switch the import to the portal; without them the OAuth app stays", () => {
  assert.equal(brokerMode(), "portal");
  delete process.env.SNAPTRADE_PARTNER_CONSUMER_KEY;
  assert.equal(brokerMode(), null);
  process.env.SNAPTRADE_CLIENT_ID = "oauth-client";
  process.env.SNAPTRADE_CLIENT_SECRET = "oauth-secret";
  assert.equal(brokerMode(), "oauth");
});

test("startBrokerPortal: the ticket opens the throwaway user only for its member, the redirect carries it sealed", async () => {
  const f = fakeApi();
  const { url, ticket } = await startBrokerPortal("member-1", "http://localhost:3000", { broker: "ROBINHOOD", doneUrl: "http://localhost:3000/api/portfolio/broker/done", api: f.api });
  assert.ok(url.startsWith("https://app.snaptrade.example/"));
  const registered = f.calls.find((c) => c.name === "register")!.args[0] as string;
  assert.ok(registered.startsWith(TEMP_USER_PREFIX) && !registered.includes("member-1"));

  const access = readBrokerTicket(ticket, "member-1");
  assert.deepEqual(access, { kind: "portal", user: { userId: registered, userSecret: "secret-" + registered.slice(-4) } });
  assert.equal(readBrokerTicket(ticket, "member-2"), null, "bound to the member");
  assert.ok(!ticket.includes(registered) && !ticket.includes("secret-"), "sealed, not readable");
  assert.deepEqual(readPortalTicketForDiscard(ticket), { userId: registered, userSecret: "secret-" + registered.slice(-4) });

  const redirect = new URL((f.calls.find((c) => c.name === "login")!.args[1] as { customRedirect: string }).customRedirect);
  assert.equal(redirect.origin + redirect.pathname, "http://localhost:3000/api/portfolio/broker/done");
  const state = readPortalState(redirect.searchParams.get("portal"));
  assert.equal(state?.returnTo, "http://localhost:3000");
  assert.deepEqual(readBrokerTicket(state?.ticket, "member-1"), access);
  assert.equal(readPortalState("forged"), null);
});

test("holdings: nothing connected is null, and ending the access deletes the throwaway user", async () => {
  const f = fakeApi();
  const { ticket } = await startBrokerPortal("member-1", "app", { doneUrl: "https://app.getfalcon.co/api/portfolio/broker/done", api: f.api });
  const access = readBrokerTicket(ticket, "member-1")!;
  assert.equal(await brokerHoldings(access, "member-1", { finished: false, api: f.api }), null);
  await endBrokerAccess(access, f.api);
  assert.equal(f.users.size, 0);
});

test("holdings from a connected account come back as an import", async () => {
  const f = fakeApi({ accountList: [{ id: "acc-1", name: "Individual", number: "123", institution_name: "Robinhood" }] });
  f.api.positions = async () => ({
    results: [{ units: "3", price: "200", cost_basis: "150", currency: "USD", instrument: { kind: "stock", symbol: "AAPL", description: "Apple Inc" } }],
  });
  const access = { kind: "portal" as const, user: { userId: tempUserId(), userSecret: "s" } };
  const result = await brokerHoldings(access, "member-1", { finished: true, api: f.api });
  assert.ok(result);
  assert.equal(result.import.source, "broker");
  assert.ok(result.holdings.some((h) => h.ticker === "AAPL"));
});

test("every broker card has a SnapTrade slug in the right shape, or none (unavailable)", () => {
  for (const b of BROKERS) assert.ok(b.snaptrade === null || BROKER_SLUG.test(b.snaptrade), b.name);
  assert.deepEqual(
    BROKERS.filter((b) => b.snaptrade === null).map((b) => b.slug),
    ["alpaca", "tradier"],
  );
});
