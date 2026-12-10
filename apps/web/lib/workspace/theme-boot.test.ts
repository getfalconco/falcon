// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/theme-boot.test.ts
// Pure checks of the Workspace theme choice and the inline script that applies it before paint.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DARK_THEME_COLOR, LIGHT_THEME_COLOR, THEME_BOOT_SCRIPT, THEME_LAST_KEY, parseThemePref, resolveThemePref } from "./theme-boot";

test("a saved light or dark wins over the OS", () => {
  for (const os of [false, true]) {
    assert.equal(resolveThemePref("light", os), "light");
    assert.equal(resolveThemePref("dark", os), "dark");
  }
});

test("system follows prefers-color-scheme", () => {
  assert.equal(resolveThemePref("system", false), "light");
  assert.equal(resolveThemePref("system", true), "dark");
});

test("nothing saved, or an unknown value, reads as system", () => {
  assert.equal(parseThemePref(null), "system");
  assert.equal(parseThemePref(undefined), "system");
  assert.equal(parseThemePref(""), "system");
  assert.equal(parseThemePref("auto"), "system");
  assert.equal(parseThemePref(1), "system");
  assert.equal(parseThemePref("light"), "light");
  assert.equal(parseThemePref("dark"), "dark");
  assert.equal(parseThemePref("system"), "system");
});

/** Runs the inline boot script against a minimal fake DOM and returns what it put on <html>. */
function boot(saved: string | null, osDark: boolean, storageThrows = false) {
  const classes = new Set<string>(saved === "light" ? ["dark"] : []);
  const attrs: Record<string, string> = {};
  const meta = { content: "", setAttribute: (_: string, v: string) => (meta.content = v) };
  const root = {
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    style: { colorScheme: "" },
    setAttribute: (k: string, v: string) => (attrs[k] = v),
  };
  const localStorage = {
    getItem: (k: string) => {
      if (storageThrows) throw new Error("blocked");
      return k === THEME_LAST_KEY ? saved : null;
    },
  };
  const window = { matchMedia: (q: string) => ({ matches: q.includes("dark") && osDark }) };
  const document = { documentElement: root, querySelectorAll: () => [meta] };
  new Function("window", "document", "localStorage", THEME_BOOT_SCRIPT)(window, document, localStorage);
  return { dark: classes.has("dark"), scheme: root.style.colorScheme, data: attrs["data-f-theme"], meta: meta.content };
}

test("the boot script agrees with resolveThemePref", () => {
  for (const saved of [null, "system", "light", "dark", "junk"]) {
    for (const os of [false, true]) {
      const want = resolveThemePref(parseThemePref(saved), os);
      const got = boot(saved, os);
      const label = `saved ${saved}, os ${os ? "dark" : "light"}`;
      assert.equal(got.dark, want === "dark", label);
      assert.equal(got.scheme, want, label);
      assert.equal(got.data, want, label);
      assert.equal(got.meta, want === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR, label);
    }
  }
});

test("the boot script falls back to the OS when storage is blocked", () => {
  assert.equal(boot(null, true, true).data, "dark");
  assert.equal(boot(null, false, true).data, "light");
});
