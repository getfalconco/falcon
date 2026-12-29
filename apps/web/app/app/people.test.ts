// Run: pnpm --filter web test
// Every page and every route in app/app, for each kind of person, called without the middleware: each of them has to
// refuse by itself. They are read from the folder, so a new one is in here without being named.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import React from "react";
import { TERMS_VERSION } from "../../lib/terms";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
process.env.FALCON_READER_DATABASE_URL = "postgres://nobody@localhost/test";
process.env.FALCON_WORKFLOW_DATA = "none";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com, unconfirmed@example.com, new@example.com";
console.error = () => {};

const HOST = "app.getfalcon.co";
const PEOPLE = ["signed out", "stranger", "unconfirmed", "without the terms", "tester", "owner"] as const;
type Person = (typeof PEOPLE)[number];
const EMAILS: Record<Person, string> = { "signed out": "", stranger: "stranger@example.com", unconfirmed: "unconfirmed@example.com", "without the terms": "new@example.com", tester: "tester@example.com", owner: "owner@example.com" };
let who: Person = "signed out";
const person = () => ({ id: `id ${who}`, aud: "authenticated", email: EMAILS[who], email_confirmed_at: who === "unconfirmed" ? null : "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });

const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
replace(require.resolve("next/headers"), {
  cookies: () => ({ getAll: () => (who === "signed out" ? [] : [{ name: "sb-test-auth-token", value: `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}` }]), get: () => undefined, set: () => {} }),
  headers: () => new Headers({ host: HOST, "x-falcon-path": "/events" }),
});
// Next.js brings this one, and it does nothing on the server.
const loader = require("node:module") as { _load: (name: string, ...rest: unknown[]) => unknown };
const real = loader._load;
loader._load = (name, ...rest) => (name === "server-only" ? {} : real(name, ...rest));
replace(require.resolve("geist/font/sans"), { GeistSans: { className: "" } });
Object.assign(globalThis, { React });
(React as { cache?: unknown }).cache = (work: unknown) => work;
require.extensions[".css"] = (made) => {
  made.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

/** What was read or written for somebody, beside the question who it is. */
let touched: string[] = [];
replace(require.resolve("../../lib/falcon/db"), { isConnected: () => true, claimAlert: async () => null, read: async (sql: string) => (touched.push(sql), []) });
globalThis.fetch = (async (input: string) => {
  const { pathname } = new URL(String(input));
  if (pathname.endsWith("/user")) return Response.json(person());
  if (pathname.endsWith("/account_terms")) return Response.json(who === "without the terms" ? [] : [{ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" }]);
  touched.push(pathname);
  return Response.json([]);
}) as typeof fetch;

const files = (dir: string, name: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`, name) : name.test(e.name) ? [`${dir}/${e.name}`] : []));
const load = (file: string) => require(`${process.cwd()}/${file}`) as Record<string, unknown>;
const OWNERS = /^app\/app\/data\//;
/** All of it is worked out from prices, which is the owner's until FALCON_PRICE_VIEWS says otherwise (lib/auth/price-views.ts). */
const PRICED = /^app\/app\/(decisions|projection)\//;
const isRefused = (file: string) => who !== "owner" && (who !== "tester" || OWNERS.test(file) || PRICED.test(file));
/** Null for an answer, else what Next.js was told to do instead. */
const thrown = (work: () => unknown) => Promise.resolve().then(work).then(() => null, (e: { digest?: string }) => e.digest?.split(";").slice(0, 3).join(";") ?? String(e));

/** What a page or route that throws for a refusal has to say. */
function refusal(file: string): string | null {
  if (who === "signed out") return "NEXT_REDIRECT;replace;/sign-in?next=%2Fevents";
  return isRefused(file) ? "NEXT_NOT_FOUND" : null;
}

test("every page: refused before anything is read, whoever asks", async () => {
  const pages = files("app/app", /^page\.tsx$/);
  assert.ok(pages.length >= 6, String(pages));
  for (const file of pages) {
    const page = load(file).default as (props: object) => Promise<unknown>;
    for (who of PEOPLE) {
      touched = [];
      const said = await thrown(() => page({ params: { ticker: "AAPL" }, searchParams: {} }));
      assert.equal(said, refusal(file), `${file} for ${who}`);
      if (said) assert.deepEqual(touched, [], `${file} for ${who}`);
    }
  }
});

test("every route: refused before anything is read, whoever asks", async () => {
  const routes = files("app/app", /^route\.ts$/);
  assert.ok(routes.length >= 7, String(routes));
  for (const file of routes) {
    const route = load(file);
    const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].filter((m) => m in route);
    assert.ok(methods.length > 0, file);
    for (const method of methods) {
      for (who of PEOPLE) {
        touched = [];
        const request = new Request(`https://${HOST}/x?q=a&id=1&since=x`, { method, headers: { host: HOST, origin: `https://${HOST}`, "content-type": "application/json" }, ...(method === "POST" && { body: JSON.stringify({ user: person().id }) }) });
        let status = 0;
        const said = await thrown(async () => (status = ((await (route[method] as (r: Request) => Promise<Response>)(request)) as Response).status));
        const name = `${method} ${file} for ${who}: ${said ?? status}`;
        if (isRefused(file)) {
          assert.ok(status === (who === "tester" && PRICED.test(file) ? 404 : 401) || said === refusal(file), name);
          assert.deepEqual(touched, [], name);
        } else assert.ok(said === null && status !== 401 && status !== 403, name);
      }
    }
  }
});
