/**
 * The document store (office_docs, read through office_doc_index with the
 * fund's analysis documents). Agents write drafts; Compliance (code checks
 * here, then the agent hook B2 plugs in) clears or blocks each one before a
 * member can see it; a correction is a new document that supersedes the old.
 * Members see cleared documents only: shared ones, and their own.
 */

import { lookAheadIssues, textIssues } from "../fund/compliance.ts";
import { renderFacts } from "../fund/facts.ts";
import type { Db } from "./db.ts";
import { cleanTickers, newId, nyDay } from "./keys.ts";
import { docFromRow, summaryOf, type Row } from "./rows.ts";
import { SHARED_KINDS, USER_KINDS, type ComplianceIssue, type DocDraft, type DocKind, type DocStatus, type DocSummary, type OfficeDoc, type Viewer } from "./types.ts";

/* ------------------------------------------------------------------ drafts */

/** Keys a shared document's body may never carry: they would put a member's portfolio, theses or costs into shared work. */
export const PRIVATE_KEYS = /^(user_?id|email|positions|holdings|portfolio|cost_?basis|costs?|avg_?cost|shares_?held|quantity|thesis|theses|sell_?rule|watch_?rules?|account|broker)$/i;

function privateKeysIn(v: unknown, path = "body"): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => privateKeysIn(x, `${path}[${i}]`));
  if (!v || typeof v !== "object") return [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => (PRIVATE_KEYS.test(k) ? [`${path}.${k}`] : privateKeysIn(x, `${path}.${k}`)));
}

/** What is wrong with a draft before it is stored. Pure. */
export function draftProblems(d: DocDraft): string[] {
  const out: string[] = [];
  if (!d.title.trim()) out.push("title is empty");
  if (d.title.length > 300) out.push("title is over 300 characters");
  if (d.scope === "shared" && d.userId) out.push("a shared document has no member");
  if (d.scope === "user" && !d.userId) out.push("a user document needs its member");
  if (SHARED_KINDS.includes(d.kind) && d.scope !== "shared") out.push(`${d.kind} is always shared`);
  if (USER_KINDS.includes(d.kind) && d.scope !== "user") out.push(`${d.kind} is always a member's own`);
  if (!Number.isFinite(Date.parse(d.knownAt))) out.push("knownAt is not a time");
  else if (Date.parse(d.knownAt) > Date.now() + 60_000) out.push("knownAt is in the future");
  for (const f of d.facts ?? []) if (!f.asOf) out.push(`fact ${f.id} has no asOf`);
  if (d.scope === "shared") for (const k of privateKeysIn(d.body ?? {})) out.push(`${k} would put member data in a shared document`);
  if (d.kind === "twin_trade" && (d.body ?? {}).paperNotAdvice !== true) out.push("a twin_trade document must carry paperNotAdvice: true");
  return out;
}

/** Stores a draft. Throws on a bad draft (draftProblems) or a rule the database holds (immutability, private inputs). */
export async function writeDraft(db: Db, d: DocDraft): Promise<OfficeDoc> {
  const problems = draftProblems(d);
  if (problems.length) throw new Error(`office draft refused: ${problems.join("; ")}`);
  const id = d.id ?? newId("od");
  const r = await db.query<{ r: Row }>(
    `insert into public.office_docs (id, kind, scope, user_id, tickers, inputs, facts, title, summary, body, agent, run_id, job_id, cost_usd, day, known_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16)
     returning to_jsonb(office_docs) || jsonb_build_object('origin', 'office') as r`,
    [
      id,
      d.kind,
      d.scope,
      d.scope === "user" ? d.userId : null,
      cleanTickers(d.tickers),
      [...new Set(d.inputs ?? [])],
      JSON.stringify(d.facts ?? []),
      d.title.trim(),
      d.summary ?? "",
      JSON.stringify(d.body ?? {}),
      d.agent,
      d.runId ?? null,
      d.jobId ?? null,
      Math.max(0, d.costUsd ?? 0),
      d.day ?? nyDay(Date.now()),
      d.knownAt,
    ],
  );
  return docFromRow(r.rows[0]!.r);
}

/* ------------------------------------------------------------------ compliance */

const SKIP_KEY = /^(id|url|urls|source|sources|asOf|at|day|known_?at|ticker|tickers|inputs|kind|unit)$|Ids?$/;

/** Every string a member could read in a document: title, summary and the body's text fields (ids, urls and times left out). Pure. */
export function docTexts(d: Pick<OfficeDoc, "title" | "summary" | "body">): string[] {
  const out: string[] = [d.title, d.summary];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!SKIP_KEY.test(k)) walk(x);
  };
  walk(d.body);
  return out.filter((s) => s.trim().length > 0);
}

/**
 * Compliance by code (spec section 10): no fact or input known after the
 * run started (look-ahead), no figure without a fact or quoted source, no
 * cited fact that does not exist, no member data in a shared document, the
 * Twin's paper label, and the copy rules (a flag). `sourceTexts` are the
 * texts quotes may come from. Pure.
 */
export function codeReview(d: OfficeDoc, runStartedAt: string, sourceTexts: readonly string[] = []): ComplianceIssue[] {
  const subject = d.id;
  const out: ComplianceIssue[] = [];
  out.push(...lookAheadIssues(d.facts.map((f) => ({ kind: "doc" as const, id: f.id, label: f.label, asOf: f.asOf })), runStartedAt, subject));
  if (Date.parse(d.knownAt) > Date.parse(runStartedAt) + 60_000) out.push({ rule: "look_ahead", severity: "halt", subject, detail: `known at ${d.knownAt}, after the run started at ${runStartedAt}` });
  for (const i of textIssues(docTexts(d).join("\n"), d.facts, sourceTexts, subject)) {
    // A figure without a source never passes (spec section 10); copy slips stay a flag for the reviewer.
    out.push(i.rule === "unsourced_number" || i.rule === "unknown_fact" ? { ...i, severity: "halt" } : i);
  }
  if (d.scope === "shared") for (const k of privateKeysIn(d.body)) out.push({ rule: "data", severity: "halt", subject, detail: `${k} would put member data in a shared document` });
  if (d.kind === "twin_trade" && d.body.paperNotAdvice !== true) out.push({ rule: "shape", severity: "halt", subject, detail: "the paper, not advice label is missing" });
  return out;
}

export type ComplianceVerdict = { status: "cleared" | "blocked"; reviewer: string; issues: ComplianceIssue[]; reason?: string };

/** The Compliance agent's review (B2): reads the draft and the code's issues; may block more, never fewer. */
export type ComplianceHook = (doc: OfficeDoc, codeIssues: readonly ComplianceIssue[]) => Promise<ComplianceVerdict>;

/** A hook that clears whatever code passes (code-only documents, tests). */
export const codeOnlyCompliance: ComplianceHook = async (_doc, issues) =>
  issues.some((i) => i.severity === "halt") ? { status: "blocked", reviewer: "code", issues: [...issues], reason: "code checks" } : { status: "cleared", reviewer: "code", issues: [...issues] };

/** The verdict that stands: blocked when code found a halt, whatever the hook said. Pure. */
export function finalVerdict(code: readonly ComplianceIssue[], hook: ComplianceVerdict): ComplianceVerdict {
  const halts = code.filter((i) => i.severity === "halt");
  if (halts.length && hook.status === "cleared") return { status: "blocked", reviewer: `code+${hook.reviewer}`, issues: [...code, ...hook.issues], reason: halts.map((h) => h.detail).join("; ").slice(0, 400) };
  return { ...hook, issues: [...code, ...hook.issues] };
}

/** Moves a document's status (draft -> cleared/blocked, cleared -> superseded/blocked); the database refuses any other move. */
export async function setDocStatus(db: Db, id: string, status: Exclude<DocStatus, "draft">, reason: string | null = null, supersededBy: string | null = null): Promise<OfficeDoc> {
  const r = await db.query<{ r: Row }>(
    `update public.office_docs set status = $2, status_reason = $3, superseded_by = coalesce($4, superseded_by)
     where id = $1 returning to_jsonb(office_docs) || jsonb_build_object('origin', 'office') as r`,
    [id, status, reason ? reason.slice(0, 500) : null, supersededBy],
  );
  if (!r.rows[0]) throw new Error(`office document ${id} not found`);
  return docFromRow(r.rows[0].r);
}

/**
 * Reviews a draft: code checks, then the hook; clears or blocks it. Returns
 * the document as stored and the verdict (issues are for the run's notes,
 * never shown to members).
 */
export async function reviewDoc(db: Db, doc: OfficeDoc, runStartedAt: string, hook: ComplianceHook = codeOnlyCompliance, sourceTexts: readonly string[] = []): Promise<{ doc: OfficeDoc; verdict: ComplianceVerdict }> {
  if (doc.status !== "draft") throw new Error(`office document ${doc.id} is ${doc.status}, not a draft`);
  const code = codeReview(doc, runStartedAt, sourceTexts);
  const verdict = finalVerdict(code, await hook(doc, code));
  const stored = await setDocStatus(db, doc.id, verdict.status, verdict.status === "blocked" ? verdict.reason ?? "blocked by compliance" : null);
  return { doc: stored, verdict };
}

/** Writes the correcting document (as a draft) and marks the old one superseded by it. The new draft still needs review. */
export async function supersedeDoc(db: Db, oldId: string, replacement: DocDraft, reason: string): Promise<{ old: OfficeDoc; next: OfficeDoc }> {
  const next = await writeDraft(db, { ...replacement, inputs: [...new Set([...(replacement.inputs ?? []), oldId])] });
  const old = await setDocStatus(db, oldId, "superseded", reason, next.id);
  return { old, next };
}

/* ------------------------------------------------------------------ reads */

export type DocQuery = {
  viewer: Viewer;
  tickers?: string[];
  kinds?: DocKind[];
  /** created_at bounds, ISO date or time, inclusive. */
  from?: string;
  to?: string;
  /** One New York day. */
  day?: string;
  /** Words in the title or summary. */
  text?: string;
  /** Only the viewer's own documents. */
  ownOnly?: boolean;
  /** Leave the shared layer out. */
  noShared?: boolean;
  /** System viewers only: statuses to include (default cleared). */
  statuses?: DocStatus[];
  limit?: number;
};

/** The search's WHERE clause and values. Pure. */
export function docQuerySql(q: DocQuery): { where: string; values: unknown[] } {
  const w: string[] = [];
  const v: unknown[] = [];
  const add = (sql: string, val: unknown) => {
    v.push(val);
    w.push(sql.replace("?", `$${v.length}`));
  };
  const viewerId = q.viewer.userId;
  if (q.viewer.system) {
    add("status = any(?::text[])", q.statuses?.length ? q.statuses : ["cleared"]);
    if (q.ownOnly && viewerId) add("user_id = ?::uuid", viewerId);
  } else {
    w.push("status = 'cleared'");
    if (q.ownOnly) {
      if (!viewerId) w.push("false");
      else add("user_id = ?::uuid", viewerId);
    } else if (viewerId) add("(scope = 'shared' or user_id = ?::uuid)", viewerId);
    else w.push("scope = 'shared'");
  }
  if (q.noShared) w.push("scope = 'user'");
  const tickers = cleanTickers(q.tickers);
  if (tickers.length) add("tickers && ?::text[]", tickers);
  if (q.kinds?.length) add("kind = any(?::text[])", q.kinds);
  if (q.from) add("created_at >= ?::timestamptz", q.from);
  if (q.to) add("created_at <= ?::timestamptz", /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? `${q.to}T23:59:59.999Z` : q.to);
  const text = q.text?.trim().slice(0, 100);
  if (text) {
    v.push(`%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    w.push(`(title ilike $${v.length} or summary ilike $${v.length})`);
  }
  if (q.day) add("day = ?::date", q.day);
  return { where: w.length ? w.join(" and ") : "true", values: v };
}

/** office_docs: summaries and ids, newest first (no facts or body). Free; the first place Falcon looks. */
export async function searchDocs(db: Db, q: DocQuery): Promise<DocSummary[]> {
  const { where, values } = docQuerySql(q);
  const limit = Math.max(1, Math.min(50, q.limit ?? 20));
  const r = await db.query<{ r: Row }>(`select to_jsonb(x) as r from public.office_doc_index x where ${where} order by created_at desc limit ${limit}`, values);
  return r.rows.map((x) => summaryOf(docFromRow(x.r), q.viewer.userId));
}

/** Whether a viewer may read a document. Pure. */
export function visibleTo(d: Pick<OfficeDoc, "status" | "scope" | "userId">, viewer: Viewer): boolean {
  if (viewer.system) return true;
  if (d.status !== "cleared") return false;
  return d.scope === "shared" || (viewer.userId !== null && d.userId === viewer.userId);
}

export type DocWithChain = {
  doc: OfficeDoc;
  /** The documents it rests on, nearest first (depth 1 = its own inputs), only those the viewer may read. */
  chain: (DocSummary & { depth: number })[];
  /** Inputs the viewer may not read or that no longer exist (counted, never named). */
  hidden: number;
};

/** office_doc: the whole document, its facts and its input chain ("How I found this"). Null when missing or not visible. */
export async function readDoc(db: Db, id: string, viewer: Viewer, depth = 3): Promise<DocWithChain | null> {
  const r = await db.query<{ r: Row }>("select to_jsonb(x) as r from public.office_doc_index x where id = $1", [id]);
  if (!r.rows[0]) return null;
  const doc = docFromRow(r.rows[0].r);
  if (!visibleTo(doc, viewer)) return null;
  const c = await db.query<{ r: Row; depth: number }>(
    `with recursive chain(id, depth, path) as (
       select i, 1, array[$1::text] from public.office_doc_index d, unnest(d.inputs) i where d.id = $1
       union all
       select i, c.depth + 1, c.path || c.id from chain c join public.office_doc_index d on d.id = c.id, unnest(d.inputs) i
       where c.depth < $2 and not (c.id = any(c.path))
     ), nearest as (select id, min(depth) as depth from chain group by id)
     select to_jsonb(x) as r, n.depth from nearest n left join public.office_doc_index x on x.id = n.id order by n.depth, x.created_at desc nulls last`,
    [id, Math.max(1, Math.min(6, depth))],
  );
  let hidden = 0;
  const chain: DocWithChain["chain"] = [];
  for (const row of c.rows) {
    if (!row.r) {
      hidden++;
      continue;
    }
    const d = docFromRow(row.r);
    if (!visibleTo(d, viewer)) hidden++;
    else chain.push({ ...summaryOf(d, viewer.userId), depth: row.depth });
  }
  return { doc, chain, hidden };
}

/** The document as a member reads it: every {F3} replaced by its computed value. Pure. */
export function renderDoc(d: OfficeDoc): OfficeDoc & { missingFacts: string[] } {
  const missing = new Set<string>();
  const render = (s: string) => {
    const x = renderFacts(s, d.facts);
    x.unknown.forEach((u) => missing.add(u));
    return x.text;
  };
  const walk = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") return SKIP_KEY.test(key) ? v : render(v);
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return { ...d, title: render(d.title), summary: render(d.summary), body: walk(d.body) as Record<string, unknown>, missingFacts: [...missing] };
}

/** Today's cleared documents of a kind on a ticker (the "already researched today" check before office_run). */
export async function todaysDocs(db: Db, viewer: Viewer, ticker: string, kinds: DocKind[], day: string = nyDay(Date.now())): Promise<DocSummary[]> {
  return searchDocs(db, { viewer, tickers: [ticker], kinds, day, limit: 10 });
}
