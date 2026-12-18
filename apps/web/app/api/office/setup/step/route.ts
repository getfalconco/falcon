import { corsHeaders, guard, json, preflight } from "@/lib/strategy/guard";
import { liveQuotes } from "@/lib/portfolio-prices";
import { SETUP_RUN_CAP_USD, type PriorWork, type StepResult, type WireEvent } from "@/lib/office-setup/shared";
import {
  DEPARTMENT_NAME,
  MACRO_SYMBOLS,
  SCHEMAS,
  SECTOR_ETF,
  agentForKey,
  buildBook,
  buildPlan,
  cleanBrief,
  cleanMarketFacts,
  cleanSetup,
  codeChecks,
  kindOf,
  marketFactsFrom,
  mockAnswer,
  mockThinking,
  rawOf,
  renderSections,
  sectionsOf,
  showText,
  systemFor,
  userFor,
  withMarketFacts,
  type StepInput,
} from "@/lib/office-setup/steps";
import { anthropicStream, ceilingOf, claimStep, signRun, tokenSecret, verifyRun, type StreamModel } from "@/lib/office-setup/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s, fixed; docs.netlify.com/build/functions/configuration). */
export const maxDuration = 60;

/**
 * One agent of a member's office setup run (lib/office-setup/shared.ts):
 * the step the signed token says is next, streamed as NDJSON lines
 * (WireEvent): start, the agent's thinking as it arrives, then done (the
 * answer with figures rendered, code's compliance notes, its cost and the
 * next token), failed (the run goes on without it) or stopped (the cap).
 *
 *   POST /api/office/setup/step { token, brief, setup, prior: [{ key, raw }], marketFacts? }
 *     -> 200 application/x-ndjson
 *     -> 400 bad or expired token, 401, 409 step already run, 429, 503
 *
 * The cap: the token carries what the run has spent; before the call the
 * route adds the call's ceiling (ceilingOf: the whole output budget, every
 * input character priced as a cache write) and stops cleanly if the sum
 * would pass SETUP_RUN_CAP_USD. A failed call is charged its ceiling. One
 * request per agent keeps each well inside the function's time limit; the
 * model gets what is left of DEADLINE_MS.
 */

const DEADLINE_MS = 50_000;
const QUOTES_MS = 5_000;

export function OPTIONS(request: Request) {
  return preflight(request);
}

function cleanPrior(raw: unknown, done: readonly string[]): PriorWork[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 20)
    .flatMap((x): PriorWork[] => {
      const p = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
      return typeof p.key === "string" && done.includes(p.key) && typeof p.raw === "string" ? [{ key: p.key, raw: p.raw.slice(0, 4000) }] : [];
    });
}

/** The sample run's model: canned answers, thinking in a few pieces, nothing spent. */
const mockModel =
  (x: StepInput): StreamModel =>
  async (c) => {
    const kind = kindOf(x.key)!;
    for (const piece of mockThinking(kind)) c.onThinking(piece);
    return { json: mockAnswer(kind, x), thinking: mockThinking(kind).join(""), usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0, costUsd: 0 }, stopReason: "end_turn", model: `${c.agent.model} (sample)` };
  };

async function quotesWithin(symbols: string[], ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Record<string, never>>((resolve) => {
    timer = setTimeout(() => resolve({}), ms);
  });
  try {
    return await Promise.race([liveQuotes(symbols), late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const arrived = Date.now();
  const g = await guard(
    request,
    "office-setup-step",
    [
      ["min", 30, 60_000, true],
      ["hour", 150, 3_600_000, true],
      ["instance", 1500, 3_600_000, false],
    ],
    200_000,
  );
  if (!g.ok) return g.response;
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const secret = tokenSecret(apiKey);
  const st = verifyRun(g.body.token, secret, g.userId);
  if (!st) return json({ error: "This setup run has expired. Start it again." }, 400, g.origin);
  if (st.n >= st.p.length) return json({ error: "This setup run is finished." }, 409, g.origin);
  if (!st.m && !apiKey) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  if (!claimStep(st.r, st.n)) return json({ error: "This step already ran." }, 409, g.origin);

  const key = st.p[st.n]!;
  const kind = kindOf(key);
  if (!kind) return json({ error: "Unknown step." }, 400, g.origin);
  const brief = cleanBrief(g.body.brief);
  const profile = cleanSetup(g.body.setup);
  const book = buildBook(brief);
  let facts = [...book.facts, ...cleanMarketFacts(g.body.marketFacts, book.facts)];
  let market: typeof facts = [];
  const input = (): StepInput => ({ key, brief, profile, book, facts, prior: cleanPrior(g.body.prior, st.p.slice(0, st.n)), plan: st.p, runAt: new Date(arrived).toISOString() });
  const next = (spent: number) => signRun({ ...st, n: st.n + 1, s: spent }, secret, g.userId);
  const headers = { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(g.origin) };
  const lines = (events: WireEvent[]) => new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { status: 200, headers });

  // A slot with nothing to read (no stocks for the analysts): a line, no call.
  const skipped = buildPlan(brief, profile.watch).find((p) => p.key === key)?.skipped ?? (key === "research:none" ? "Nothing to cover yet." : undefined);
  const agent = agentForKey(key);
  if (skipped || !agent) {
    const note = skipped ?? "No agent for this step.";
    const result: StepResult = { key, sections: [{ label: "Note", text: note }], reasoning: "", raw: note, compliance: [], costUsd: 0, model: "none" };
    return lines([{ t: "start", key }, { t: "done", result, token: next(st.s), spentUsd: st.s }]);
  }

  if (kind === "macro") {
    const sectors = [...new Set(book.rows.map((r) => r.sector).filter((s): s is string => Boolean(s)))];
    const quotes = await quotesWithin([...MACRO_SYMBOLS, ...sectors.map((s) => SECTOR_ETF[s]).filter((s): s is string => Boolean(s))], QUOTES_MS);
    market = withMarketFacts(book.facts, marketFactsFrom(quotes, sectors, new Date().toISOString())).slice(book.facts.length);
    facts = [...book.facts, ...market];
  }

  const x = input();
  const system = systemFor(kind, agent);
  const user = userFor(kind, x);
  const schema = SCHEMAS[kind];
  const ceiling = st.m ? 0 : ceilingOf(agent, system.length + user.length + JSON.stringify(schema).length);
  if (st.s + ceiling > SETUP_RUN_CAP_USD) {
    const note = `Stopped before ${DEPARTMENT_NAME[kind]}: the next call could pass this run's limit of $${SETUP_RUN_CAP_USD.toFixed(2)}.`;
    console.info("[api/office/setup/step]", JSON.stringify({ run: st.r, key, stopped: "cap", spent: st.s, ceiling }));
    return lines([{ t: "stopped", key, note, spentUsd: st.s }]);
  }

  const call = st.m ? mockModel(x) : anthropicStream(apiKey!);
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: WireEvent) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
        } catch {
          open = false;
        }
      };
      const ctrl = new AbortController();
      const onGone = () => ctrl.abort();
      request.signal.addEventListener("abort", onGone);
      const budget = Math.max(5_000, DEADLINE_MS - (Date.now() - arrived));
      const timer = setTimeout(() => ctrl.abort(), budget);
      send({ t: "start", key });
      try {
        const a = await call({ agent, system, user, schema, onThinking: (d) => send({ t: "thinking", d }), signal: ctrl.signal, timeoutMs: budget });
        const spent = st.s + a.usage.costUsd;
        const body = a.json && typeof a.json === "object" ? (a.json as Record<string, unknown>) : null;
        console.info("[api/office/setup/step]", JSON.stringify({ run: st.r, key, model: a.model, stop: a.stopReason, costUsd: a.usage.costUsd, spent, ms: Date.now() - arrived }));
        if (!body) {
          const note = a.stopReason === "max_tokens" ? "The answer was cut off before it was complete." : a.stopReason === "refusal" ? "The model declined this step." : "The answer could not be read.";
          send({ t: "failed", key, note, token: next(spent), spentUsd: spent });
          return;
        }
        const sections = sectionsOf(kind, body);
        const raw = rawOf(sections);
        const reasoning = typeof body.reasoning === "string" ? body.reasoning : "";
        const result: StepResult = {
          key,
          sections: renderSections(sections, facts),
          reasoning: showText(reasoning, facts),
          raw,
          compliance: codeChecks(key, `${raw}\n${reasoning}`, facts, book, profile.watch),
          costUsd: a.usage.costUsd,
          model: a.model,
          ...(market.length ? { facts: market } : {}),
        };
        send({ t: "done", result, token: next(spent), spentUsd: spent });
      } catch (error) {
        const spent = st.s + ceiling;
        const late = ctrl.signal.aborted && !request.signal.aborted;
        console.error("[api/office/setup/step]", JSON.stringify({ run: st.r, key, error: error instanceof Error ? error.name : "unknown", late }));
        send({ t: "failed", key, note: late ? "Did not finish in time." : "Could not reach the model.", token: next(spent), spentUsd: spent });
      } finally {
        clearTimeout(timer);
        request.signal.removeEventListener("abort", onGone);
        if (open) controller.close();
      }
    },
  });
  return new Response(stream, { status: 200, headers });
}
