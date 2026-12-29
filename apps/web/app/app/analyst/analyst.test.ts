// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const WEB = join(__dirname, "../../..");
const PAGE = "app/app/page.tsx";
const LAYOUT = "app/app/layout.tsx";
const LAZY = "app/app/analyst/LazyChat.tsx";
const read = (file: string) => readFileSync(join(WEB, file), "utf8");
const isClient = (file: string) => /^\s*(\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(read(file));

/** The site's own file behind an import, or null for a package. */
function fileOf(from: string, name: string) {
  if (!/^(\.|@\/)/.test(name)) return null;
  const path = name.startsWith("@/") ? name.slice(2) : relative(WEB, join(WEB, dirname(from), name)).replaceAll("\\", "/");
  const file = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => path + end).find((p) => /\.\w+$/.test(p) && existsSync(join(WEB, p)));
  return file ?? assert.fail(`${from}: nothing at ${name}`);
}

/**
 * What the page takes with it, in the way Next 14 collects a page's files: every import counts, and in server code also
 * every import(), because a client component reached that way lands in the page's files too. Only an import() inside
 * client code makes a file of its own: those are in `later`.
 */
function filesOf(...entries: string[]) {
  const files = new Set<string>();
  const later = new Set<string>();
  const visit = (file: string, client: boolean) => {
    if (files.has(file)) return;
    files.add(file);
    if (!/\.tsx?$/.test(file)) return;
    const here = client || isClient(file);
    const code = read(file);
    // An import of types only is gone from the code that runs.
    for (const [, name] of code.matchAll(/^\s*(?:import(?!\s+type\b)|export(?!\s+type\b))(?:[^"';]*?\bfrom)?\s*["']([^"']+)["']/gm)) {
      const next = fileOf(file, name);
      if (next) visit(next, here);
    }
    for (const [, name] of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
      const next = fileOf(file, name);
      if (next) here ? later.add(next) : visit(next, false);
    }
  };
  for (const entry of entries) visit(entry, false);
  return { files: [...files], later: [...later] };
}

test("the page and what is around it take no file of the chat with them: only the few lines that can fetch it", () => {
  const { files, later } = filesOf(PAGE, LAYOUT);
  // The walk does reach the parts of the page, so an empty answer cannot pass.
  for (const file of ["app/app/Rail.tsx", "app/app/app.module.css"]) assert.ok(files.includes(file), file);
  assert.deepEqual(files.filter((f) => f.startsWith("app/app/analyst/")).sort(), ["app/app/analyst/Analyst.tsx", LAZY]);
  assert.ok(later.includes("app/app/analyst/Chat.tsx"));

  // Those few lines hold nothing of the chat: one package, one import(), no text and no style.
  const code = read(LAZY).replace(/\/\*[\s\S]*?\*\//g, "").trim();
  assert.match(code, /^"use client";\s+import dynamic from "next\/dynamic";\s+export default dynamic\(\(\) => import\("\.\/Chat"\)\);$/);
});

test("the chat is on for the exact value only, and asked for at each request", async () => {
  const { default: Analyst, chatIsOn } = await import("./Analyst");
  for (const value of [undefined, "", "off", "false", "0", "1", "true", "ON", " on"]) assert.equal(chatIsOn({ FALCON_ANALYST_CHAT: value }), false, String(value));
  assert.equal(chatIsOn({ FALCON_ANALYST_CHAT: "on" }), true);

  const before = process.env.FALCON_ANALYST_CHAT;
  try {
    delete process.env.FALCON_ANALYST_CHAT;
    assert.equal(Analyst(), null);
    process.env.FALCON_ANALYST_CHAT = "on";
    assert.notEqual(Analyst(), null);
    process.env.FALCON_ANALYST_CHAT = "off";
    assert.equal(Analyst(), null);
  } finally {
    if (before === undefined) delete process.env.FALCON_ANALYST_CHAT;
    else process.env.FALCON_ANALYST_CHAT = before;
  }
});

test("the chat: a button, a closed sheet with every part of the design, and no way to send anything", async () => {
  const { default: Chat } = await import("./Chat");
  const html = renderToStaticMarkup(createElement(Chat));
  assert.match(html, /^<button type="button" class="opener" aria-haspopup="dialog">/);
  // Closed, so the browser neither shows it nor lets the keyboard in.
  assert.match(html, /<dialog class="sheet" aria-label="Analyst" aria-modal="true">/);
  for (const part of ["Today 21:39", "Quiet day.", "<b>UnitedHealth</b> closes", "Hide", "Start", "Seen", "Not now", "Move it", "Message Analyst", "Analyst is AI and can be wrong."]) assert.ok(html.includes(part), part);
  assert.doesNotMatch(html, /[\u2014\u00b7]|<form[^>]+(action|method)/);

  for (const file of ["Analyst.tsx", "Chat.tsx", "LazyChat.tsx", "samples.ts"]) assert.doesNotMatch(read(`app/app/analyst/${file}`), /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|use server|localStorage|sessionStorage/, file);
});
