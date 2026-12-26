/**
 * API keys and settings. Collectors take them as an `env` object (the CLI
 * passes process.env), so nothing here reads a file on its own. The CLI's
 * --env-file reads one KEY=value file into process.env first. Values are
 * never printed.
 */

import fs from "node:fs";

export type Env = Record<string, string | undefined>;

/** KEY=value lines; quotes and inline comments stripped. Pure. */
export function parseEnv(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of body.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2]!;
    if (/^"/.test(v)) v = v.replace(/^"((?:[^"\\]|\\.)*)".*$/, "$1").replace(/\\n/g, "\n");
    else if (/^'/.test(v)) v = v.replace(/^'([^']*)'.*$/, "$1");
    else v = v.replace(/\s+#.*$/, "").trim();
    out[m[1]!] = v;
  }
  return out;
}

/** Reads a KEY=value file into `target`. A variable that is already set stays. */
export function loadEnvFile(file: string, target: Env = process.env): void {
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(file, "utf8")))) if (!target[k]?.trim()) target[k] = v;
}

/** A trimmed value, or null when it is missing or blank. */
export function envValue(env: Env, name: string): string | null {
  return env[name]?.trim() || null;
}

/** A key a collector cannot work without; the error names the variable, never a value. */
export function requireEnv(env: Env, name: string): string {
  const v = envValue(env, name);
  if (!v) throw new Error(`${name} is not set`);
  return v;
}
