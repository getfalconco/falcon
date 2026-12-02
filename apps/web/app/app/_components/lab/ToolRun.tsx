"use client";

import Thinking, { type ThinkingLang, type ThinkingRow } from "@/components/ui/thinking";
import { activityKind, articleResult, hostOf, newsResults } from "@/lib/desk/activity";
import { useCalmMotion } from "./motion";
import type { RunScript } from "./run";
import { ScriptCode, scriptInfo } from "./ScriptCard";
import type { LabTool } from "./sessions";

/**
 * What Falcon AI did for a reply, between its paragraphs: each run of tool calls and code (calls made
 * together, rounds with no text between them) is one trace (components/ui/thinking.tsx), its variant
 * picked by lib/desk/activity.ts:
 *   Steps   data lookups as commands, e.g. "/quote NVDA", "/history NVDA 1y", "/filings NVDA 8-K"
 *   Search  news calls only: the query ("News for NVDA"), then the headlines, each linking to its stored article or filing
 *   Coding  code execution (the files written and edited, the commands run), load_prices, event tests, audit_run
 * The header shimmers ("Working", "Running code") while the reply is still in that run, then settles
 * ("Ran 4 tools", "Ran 6 steps", "1 failed" in red). A row at work shows a spinner and its time; a finished
 * row opens to its raw result (pretty JSON) or its code; a filing it read links to SEC. A call left still
 * loading (`pending`: the reply could not wait for it) is a neutral row, never a failure, and is hidden
 * once the same command ran again (`superseded`). Stored replies load settled and folded.
 */

type Tool = LabTool;

/** The command for rows saved before the route sent one: read back from the label (lib/desk/tools deskToolLabel). */
function fromLabel(label: string): string {
  const rules: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^Look(?:ing|ed) up (\S+) quote$/, (m) => `/quote ${m[1]}`],
    [/^Load(?:ing|ed) (\S+) (\S+) price history$/, (m) => `/history ${m[1]} ${m[2]}`],
    [/^Read(?:ing)? (\S+) fundamentals from SEC filings$/, (m) => `/fundamentals ${m[1]}`],
    [/^Check(?:ing|ed) (\S+) earnings record$/, (m) => `/earnings ${m[1]}`],
    [/^Check(?:ing|ed) (\S+) insider trades$/, (m) => `/insiders ${m[1]}`],
    [/^Search(?:ing|ed) (\S+) (?:(\S+) )?filings for (".*")$/, (m) => `/filings ${m[1]}${m[2] ? ` ${m[2]}` : ""} ${m[3]}`],
    [/^List(?:ing|ed) (\S+) (?:(\S+) )?filings$/, (m) => `/filings ${m[1]}${m[2] ? ` ${m[2]}` : ""}`],
    [/^Read(?:ing)? (.+)$/, (m) => `/filing ${m[1]}`],
    [/^(?:Running|Ran) (\w+)/, (m) => (/code_execution|python/.test(m[1]!) ? "/run python" : `/${m[1]}`)],
  ];
  for (const [re, f] of rules) {
    const m = re.exec(label);
    if (m) return f(m);
  }
  return label;
}

/** A filing's form and date from an earlier filings result in the same reply that listed its URL. */
function findFiling(ref: string, all: Tool[]): { ticker?: string; form: string; date: string } | null {
  for (const t of all) {
    if (!t.result || !t.result.includes(ref)) continue;
    let hit: { form: string; date: string } | null = null;
    const walk = (v: unknown): void => {
      if (hit || !v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      const o = v as Record<string, unknown>;
      if (o.url === ref && typeof o.form === "string" && typeof o.date === "string") hit = { form: o.form, date: o.date };
      else Object.values(o).forEach(walk);
    };
    try {
      walk(JSON.parse(t.result));
    } catch {
      continue;
    }
    if (hit) {
      const ticker = /^\/filings (\S+)/.exec(t.cmd ?? fromLabel(t.label))?.[1];
      return { ...(hit as { form: string; date: string }), ticker };
    }
  }
  return null;
}

export function toolCommand(t: Tool, all: Tool[] = []): string {
  const cmd = t.cmd ?? fromLabel(t.label);
  if (t.ref && cmd.startsWith("/filing ")) {
    const f = findFiling(t.ref, all);
    if (f) {
      const ticker = f.ticker ?? /^\/filing ([A-Z][A-Z.-]{0,9})(?:\s|$)/.exec(cmd)?.[1];
      const query = /\s(".*")$/.exec(cmd)?.[1];
      return ["/filing", ticker, f.form, f.date, query].filter(Boolean).join(" ");
    }
  }
  return cmd;
}

/** A row left still loading that a later call of the same command replaced (it shows the outcome instead). */
export function superseded(t: Tool, all: Tool[]): boolean {
  if (!t.pending) return false;
  const at = all.indexOf(t);
  const cmd = toolCommand(t, all);
  return all.some((u, i) => i > at && toolCommand(u, all) === cmd);
}

/** Pretty JSON when it parses, else the text as it came. */
function pretty(result: string): string {
  try {
    return JSON.stringify(JSON.parse(result), null, 2);
  } catch {
    return result;
  }
}

/** The `error` of a failed call's result, shortened. */
function errorText(result: string): string | null {
  try {
    const e = (JSON.parse(result) as { error?: unknown }).error;
    return typeof e === "string" ? (e.length > 120 ? `${e.slice(0, 120)}…` : e) : null;
  } catch {
    return null;
  }
}

const secs = (ms: number) => (ms < 100 ? `${(ms / 1000).toFixed(2)}s` : ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`);

/**
 * When each call was first seen at work (this page visit), by id: the timer
 * keeps counting through a re-render or remount, and a call made again after a
 * resume hop counts from the still-loading row it replaces.
 */
const STARTED = new Map<string, number>();

function startedAt(t: Tool, all: Tool[], cmd: string): number {
  let at = STARTED.get(t.id);
  if (at === undefined) {
    const k = all.indexOf(t);
    const before = all.find((u, i) => i < k && u.pending === true && STARTED.has(u.id) && toolCommand(u, all) === cmd);
    at = before ? STARTED.get(before.id)! : Date.now();
    STARTED.set(t.id, at);
  }
  return at;
}

/** When a trace was first seen working, and how long it worked once it settled (this page visit), by its first item. */
const TRACE_START = new Map<string, number>();
const TRACE_MS = new Map<string, number>();

export type ActivityItem = { tool: Tool } | { script: RunScript };

const WORDS = {
  en: { running: "Running", ran: "Ran", failed: "Failed", loading: "Loading", creating: "Creating", created: "Created", editing: "Editing", edited: "Edited", unfinished: "Did not finish", stillLoading: "Still loading when the reply was written", newsFor: (s: string) => `News for ${s}`, latest: "Latest news", lines: (n: number) => `${n} lines`, exit: (rc: number) => `exit ${rc}` },
  tr: { running: "Çalışıyor", ran: "Çalıştı", failed: "Başarısız", loading: "Yükleniyor", creating: "Oluşturuluyor", created: "Oluşturuldu", editing: "Düzenleniyor", edited: "Düzenlendi", unfinished: "Tamamlanmadı", stillLoading: "Yanıt yazılırken hâlâ yükleniyordu", newsFor: (s: string) => `${s} haberleri`, latest: "Son haberler", lines: (n: number) => `${n} satır`, exit: (rc: number) => `çıkış kodu ${rc}` },
} as const;

function RawResult({ text }: { text: string }) {
  return (
    <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line/[0.08] bg-well px-3 py-2 font-mono text-fs-11.5 leading-fs-16 text-fore-3">{pretty(text)}</pre>
  );
}

/** The rows a tool call adds to the trace (a news list adds its query and its headlines). */
function toolRows(t: Tool, all: Tool[], live: boolean, variant: "steps" | "search" | "coding", w: (typeof WORDS)[ThinkingLang]): { rows: ThinkingRow[]; more: number } {
  const running = t.state === "running";
  // Left still loading (the reply could not wait): at work while the reply is still coming, then a neutral row.
  const loading = !running && t.pending === true;
  const cmd = toolCommand(t, all);
  const failed = (!running && !loading && t.ok === false) || (running && !live);
  const status: ThinkingRow["status"] = failed ? "failed" : (running || loading) && live ? "running" : loading ? "waiting" : "done";
  const error = failed ? (t.result ? errorText(t.result) : null) ?? w.unfinished : null;
  const progress = (running || loading) && t.progress ? `${t.progress.loaded}/${t.progress.total}` : "";
  const clock = !running && !loading && typeof t.ms === "number" && t.ms > 0 ? secs(t.ms) : "";
  const meta = [progress, clock].filter(Boolean).join(" · ") || undefined;
  const canOpen = !running && !loading && !!t.result;
  const href = t.ref && /^https?:\/\//.test(t.ref) ? t.ref : undefined;
  const common: Partial<ThinkingRow> = {
    status,
    ...(meta ? { meta } : {}),
    ...(progress ? { metaTitle: `${t.progress!.loaded} of ${t.progress!.total} loaded` } : {}),
    ...(status === "running" ? { startedAt: startedAt(t, all, cmd) } : {}),
    ...(error ? { note: error, noteTone: "error" as const } : loading && !live ? { note: w.stillLoading, noteTone: "quiet" as const } : {}),
    ...(canOpen ? { detail: <RawResult text={t.result!} /> } : {}),
  };

  if (variant === "search") {
    if (/^\/news(\s|$)/.test(cmd)) {
      const subject = cmd.replace(/^\/news\s*/, "").trim();
      const query: ThinkingRow = { id: t.id, kind: "query", label: subject ? w.newsFor(subject) : w.latest, ...common };
      if (status !== "done" || !t.result) return { rows: [query], more: 0 };
      const { items, count } = newsResults(t.result);
      const shown = items.slice(0, 6);
      // A filing's link is in the result; an article's comes beside it (`links`: its stored link in Falcon's news store, by id).
      const rows = shown.map((n): ThinkingRow => {
        const href = n.url ?? t.links?.[n.id];
        return { id: `${t.id}:${n.id}`, kind: "result", label: n.headline, secondary: n.kind === "filing" && href ? (hostOf(href) ?? n.publisher) : n.publisher, ...(href ? { href } : {}) };
      });
      return { rows: [query, ...rows], more: Math.max(0, (count ?? items.length) - shown.length) };
    }
    const a = status === "done" && t.result ? articleResult(t.result) : null;
    const host = a?.url ? hostOf(a.url) : null;
    return {
      rows: [{ id: t.id, kind: "result", label: a?.headline ?? cmd, ...(a ? {} : { mono: true }), ...(host || a?.publisher ? { secondary: (host ?? a?.publisher)! } : {}), ...common, ...(a?.url ? { href: a.url } : {}) }],
      more: 0,
    };
  }

  if (variant === "coding") {
    const verb = status === "running" ? (loading ? w.loading : w.running) : status === "failed" ? w.failed : status === "waiting" ? w.loading : w.ran;
    return { rows: [{ id: t.id, label: verb, secondary: cmd, secondaryMono: true, ...common, ...(href ? { href } : {}) }], more: 0 };
  }

  return { rows: [{ id: t.id, label: cmd, mono: true, ...common, ...(href ? { href } : {}) }], more: 0 };
}

function scriptRow(s: RunScript, w: (typeof WORDS)[ThinkingLang]): ThinkingRow {
  const i = scriptInfo(s);
  const verb =
    s.kind === "command" || s.kind === "falcon"
      ? i.busy ? w.running : w.ran
      : s.kind === "edited"
        ? i.writing ? w.editing : w.edited
        : i.writing ? w.creating : w.created;
  return {
    id: `script:${s.key}`,
    label: verb,
    secondary: i.command || i.name,
    secondaryMono: true,
    ...(i.added ? { add: i.added } : {}),
    ...(i.removed ? { del: i.removed } : {}),
    ...(s.kind === "falcon" ? { meta: w.lines(i.lines) } : {}),
    status: i.failedRc !== null ? "failed" : i.busy ? "running" : "done",
    ...(i.failedRc !== null ? { note: w.exit(i.failedRc), noteTone: "error" as const } : {}),
    detail: <ScriptCode s={s} />,
    // The code shows while it is written and run, as the cards did.
    autoOpen: i.busy,
  };
}

/**
 * One trace for a run of tool calls and code. `working`: the reply is still in this run (it streams and
 * nothing came after it yet). `all`: every tool of the reply (a filing's form and date come from an earlier list).
 */
export function Activity({ items, all, live, working, lang }: { items: ActivityItem[]; all: Tool[]; live: boolean; working: boolean; lang: ThinkingLang }) {
  const still = useCalmMotion();
  const w = WORDS[lang];
  const cmds = items.flatMap((x) => ("tool" in x ? [toolCommand(x.tool, all)] : []));
  const scripts = items.filter((x) => "script" in x).length;
  const variant = activityKind(cmds, scripts);
  const rows: ThinkingRow[] = [];
  let more = 0;
  for (const x of items) {
    if ("script" in x) rows.push(scriptRow(x.script, w));
    else {
      const r = toolRows(x.tool, all, live, variant, w);
      rows.push(...r.rows);
      more += r.more;
    }
  }

  const first = items[0] ? ("tool" in items[0] ? items[0].tool.id : `script:${items[0].script.key}`) : "";
  const busy = working || rows.some((r) => r.status === "running");
  if (busy && first && !TRACE_START.has(first)) {
    const starts = items.flatMap((x) => ("tool" in x && STARTED.has(x.tool.id) ? [STARTED.get(x.tool.id)!] : []));
    TRACE_START.set(first, starts.length ? Math.min(...starts) : Date.now());
  }
  // Settled after working here: how long it took (kept for this page visit; a stored reply shows none).
  if (!busy && TRACE_START.has(first) && !TRACE_MS.has(first)) TRACE_MS.set(first, Date.now() - TRACE_START.get(first)!);
  const elapsed = !busy ? TRACE_MS.get(first) : undefined;

  if (!rows.length) return null;
  return (
    <Thinking
      variant={variant}
      status={busy ? "working" : "done"}
      rows={rows}
      more={more}
      lang={lang}
      startedAt={busy ? TRACE_START.get(first) : undefined}
      {...(elapsed ? { elapsedMs: elapsed } : {})}
      reducedMotion={still}
    />
  );
}
