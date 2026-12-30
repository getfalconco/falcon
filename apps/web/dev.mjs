/**
 * The development server, and after it each page of the app once, one after the other and signed out. Next.js compiles a
 * page when it is asked for the first time, which takes seconds: like this it has happened before somebody clicks.
 *   node dev.mjs [-p 3000]
 */
import { spawn } from "node:child_process";
import { request } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";

const given = process.argv.indexOf("-p");
const PORT = given > 0 ? process.argv[given + 1] : "3000";

/** The site's own host has the app's pages below /app while it is a development server (middleware.ts). */
const SITE = `localhost:${PORT}`;
const APP = `app.${SITE}`;
const PAGES = [
  ...["", "/usage", "/events", "/workflows", "/company/AAPL", "/company/candles", "/search", "/search/list", "/follow", "/events/new", "/events/after", "/decisions", "/decisions/save", "/workflows/run", "/workflows/skipped", "/skipped", "/workflows/save", "/data", "/data/testers", "/feedback", "/projection", "/first"].map((path) => [SITE, `/app${path}`]),
  [APP, "/account"],
  [APP, "/sign-in"],
];

const next = spawn(process.execPath, [createRequire(import.meta.url).resolve("next/dist/bin/next"), "dev", "-H", "localhost", "-p", PORT], { stdio: "inherit" });
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill(signal));

/** Whether there was an answer, whatever it says. */
const ask = ([host, path]) =>
  new Promise((done) => {
    const asked = request({ host: "localhost", port: PORT, path, headers: { host } }, (response) => response.resume().on("end", () => done(true)));
    asked.on("error", () => done(false)).end();
  });

while (!(await ask(PAGES[0]))) await wait(500);
for (const page of PAGES.slice(1)) {
  // The computer has a moment for other things between two of them.
  await wait(300);
  await ask(page);
}
