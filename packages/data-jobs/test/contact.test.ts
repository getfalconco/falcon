import assert from "node:assert/strict";
import { test } from "node:test";
import { get } from "../src/sec-list.ts";
import { secUserAgent } from "../../collectors/src/shared/http.ts";

test("SEC hears one contact from the jobs and the collectors, and the setting replaces it at once", async (t) => {
  const [real, before] = [globalThis.fetch, process.env.SEC_EDGAR_USER_AGENT];
  t.after(() => {
    globalThis.fetch = real;
    if (before === undefined) delete process.env.SEC_EDGAR_USER_AGENT;
    else process.env.SEC_EDGAR_USER_AGENT = before;
  });
  const sent: string[] = [];
  globalThis.fetch = (async (_: string, init: RequestInit) => (sent.push((init.headers as Record<string, string>)["User-Agent"]!), new Response("x"))) as typeof fetch;
  delete process.env.SEC_EDGAR_USER_AGENT;
  await get("https://www.sec.gov/x");
  assert.deepEqual([sent[0], secUserAgent()], ["Falcon hello@getfalcon.co", "Falcon hello@getfalcon.co"]);
  process.env.SEC_EDGAR_USER_AGENT = "Other a@b.test";
  await get("https://www.sec.gov/x");
  assert.deepEqual([sent[1], secUserAgent()], ["Other a@b.test", "Other a@b.test"]);
});
