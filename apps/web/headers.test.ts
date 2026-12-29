// Run: pnpm --filter web test
// The headers of next.config.mjs, and that every page behind the sign-in is made for each request.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("every page may load only what is this site's own, and no other site may show it in a frame", async () => {
  const { default: config } = await import("./next.config.mjs");
  const rules = (await config.headers!()) as { source: string; headers: { key: string; value: string }[] }[];
  const of = (path: string) => Object.fromEntries(rules.filter((r) => new RegExp(`^${r.source}$`).test(path)).flatMap((r) => r.headers.map((h) => [h.key, h.value])));
  for (const path of ["/", "/research", "/sign-in", "/events", "/data/testers", "/workflows/run"]) {
    const headers = of(path);
    assert.match(headers["Content-Security-Policy"], /default-src 'self';.*object-src 'none'.*form-action 'self'; frame-ancestors 'none'/, path);
    assert.doesNotMatch(headers["Content-Security-Policy"], /https?:|\*|unsafe-eval/, path);
    assert.deepEqual([headers["X-Frame-Options"], headers["X-Content-Type-Options"], headers["Referrer-Policy"]], ["DENY", "nosniff", "strict-origin-when-cross-origin"], path);
  }
  // Its own policy allows less than this one.
  assert.equal(of("/data/testers/screenshot")["Content-Security-Policy"], undefined);
  assert.equal(of("/data/testers/screenshot")["X-Frame-Options"], "DENY");
  assert.equal(config.poweredByHeader, false);
});

test("Netlify keeps a page that is not made for each request: none of the app's or the sign-in's is one", () => {
  for (const layout of ["app/app/layout.tsx", "app/account/layout.tsx"]) assert.match(readFileSync(layout, "utf8"), /^export const dynamic = "force-dynamic";$/m, layout);
});
