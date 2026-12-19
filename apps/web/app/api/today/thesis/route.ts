import { guard, json, preflight } from "@/lib/strategy/guard";
import { logSystemError } from "@/lib/system-errors";
import { feedThread, officeDb, postFeedItem, replyToFeedItem, saveThesis, type Db, type FeedItem } from "@/lib/office/server";
import { itemView } from "@/lib/office/feed-view";
import { confirmLine, MAX_ANSWER_CHARS, proposalData, proposalFromData, proposeThesis, savedLine, saveConfirmedThesis } from "../../../../../../packages/engine/src/office/handlers/thesis.ts";
import { memberMeta, noteSettingsOf, type NoteLang } from "../../../../../../packages/engine/src/office/handlers/notes.ts";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
/** Netlify's synchronous function limit (60 s). */
export const maxDuration = 60;

/**
 * The thesis talk under Meet Falcon (spec 7E). The member answers "why did
 * you buy it?"; Falcon turns the answer into their thesis and the one
 * condition it will watch, and asks in one sentence: "I'll watch this: if
 * ..., I'll tell you. Right?" Only the member's yes saves the rule.
 *
 *   POST /api/today/thesis { step: "propose", ticker, text, question? }
 *     -> 200 { thread }   the member's answer and Falcon's confirmation as
 *        replies under the Meet Falcon item (created on the first answer),
 *        the reason saved to user_theses at once (no rule yet)
 *   POST /api/today/thesis { step: "confirm", replyId }
 *     -> 200 { thread }   thesis + rule saved (user_theses, watch_rules), Falcon's "Saved" line
 *   POST /api/today/thesis { step: "change", replyId, text }
 *     -> 200 { thread }   the member's correction, a new proposal from the answer and the correction
 *
 * One Haiku call per proposal (office_runs, about $0.001), checked in code:
 * every figure in the thesis or rule must be in the member's own words.
 * The dev preview (no member) gets the thread back without storing
 * anything (its call is logged without a member). 400, 401, 404, 429, 503.
 */

const UUID = /^[0-9a-f-]{36}$/i;
const TICKER = /^[A-Z0-9.\-]{1,12}$/;

export function OPTIONS(request: Request) {
  return preflight(request);
}

/** The member's Meet Falcon item, created with the question on their first answer. */
async function meetItem(db: Db, userId: string, ticker: string, question: string): Promise<FeedItem> {
  const r = await postFeedItem(db, { userId, kind: "first_message", title: "Meet Falcon", body: question || `Why did you buy ${ticker}?`, data: { ticker }, dedupeKey: "first_message" });
  return r.item;
}

/** The thread holding a reply of the member's, or null. */
async function threadOfReply(db: Db, userId: string, replyId: string) {
  const r = await db.query<{ reply_to: string | null }>("select reply_to from public.feed_items where user_id = $1 and id = $2 and kind = 'reply'", [userId, replyId]);
  const parent = r.rows[0]?.reply_to;
  return parent ? feedThread(db, userId, parent) : null;
}

export async function POST(request: Request) {
  const g = await guard(
    request,
    "today-thesis",
    [
      ["min", 6, 60_000, true],
      ["hour", 30, 3_600_000, true],
      ["day", 80, 86_400_000, true],
    ],
    12_000,
  );
  if (!g.ok) return g.response;
  const db = officeDb();
  if (!db) return json({ error: "The office is not configured on this server." }, 503, g.origin);
  const b = g.body;
  const step = b.step;
  const text = typeof b.text === "string" ? b.text.trim().slice(0, MAX_ANSWER_CHARS) : "";
  try {
    const lang: NoteLang = g.userId ? noteSettingsOf(await memberMeta(db, g.userId)).language : b.lang === "tr" ? "tr" : "en";
    if (step === "propose") {
      const ticker = typeof b.ticker === "string" ? b.ticker.trim().toUpperCase() : "";
      if (!TICKER.test(ticker) || !text) return json({ error: "Send the ticker and your answer." }, 400, g.origin);
      const question = typeof b.question === "string" ? b.question.trim().slice(0, 600) : "";
      return json({ thread: await propose(db, g.userId, ticker, text, text, question, lang, null) }, 200, g.origin);
    }
    const replyId = typeof b.replyId === "string" && UUID.test(b.replyId) ? b.replyId : null;
    if (!g.userId) {
      // The preview: no stored thread; the browser sends the proposal back.
      const p = b.proposal && typeof b.proposal === "object" ? proposalFromData({ thesisProposal: b.proposal }, lang) : null;
      if (!p) return json({ error: "Send the proposal." }, 400, g.origin);
      if (step === "confirm") return json({ saved: { body: savedLine(p, lang) }, preview: true }, 200, g.origin);
      if (step === "change" && text) return json({ thread: await propose(db, null, p.ticker, `${p.thesis}\n${text}`, text, "", lang, null) }, 200, g.origin);
      return json({ error: "Unknown step." }, 400, g.origin);
    }
    if (!replyId) return json({ error: "Send the reply's id." }, 400, g.origin);
    const thread = await threadOfReply(db, g.userId, replyId);
    const reply = thread?.replies.find((r) => r.id === replyId && r.author === "falcon");
    const p = reply ? proposalFromData(reply.data, lang) : null;
    if (!thread || !p) return json({ error: "That question is not in your feed." }, 404, g.origin);
    if (step === "confirm") {
      if (thread.replies[thread.replies.length - 1]?.id !== replyId) return json({ thread: itemView(thread) }, 200, g.origin);
      const saved = await saveConfirmedThesis(db, g.userId, p, "meet", replyId);
      await replyToFeedItem(db, g.userId, thread.id, "falcon", savedLine(p, lang), { thesisSaved: { ticker: p.ticker, thesisId: saved.thesis.id, ruleId: saved.rule?.id ?? null } });
      console.info("[api/today/thesis]", JSON.stringify({ step, saved: true, rule: Boolean(saved.rule), changed: saved.changed }));
      return json({ thread: itemView((await feedThread(db, g.userId, thread.id))!) }, 200, g.origin);
    }
    if (step === "change") {
      if (!text) return json({ error: "Send your correction." }, 400, g.origin);
      const answers = thread.replies.filter((r) => r.author === "member").map((r) => r.body);
      return json({ thread: await propose(db, g.userId, p.ticker, [...answers, text].join("\n"), text, "", lang, thread.id) }, 200, g.origin);
    }
    return json({ error: "Unknown step." }, 400, g.origin);
  } catch (err) {
    await logSystemError("api/today/thesis", err, { route: "/api/today/thesis" });
    return json({ error: "Falcon could not keep that right now. Try again in a minute." }, 503, g.origin);
  }
}

/**
 * The member's words as a reply, the reason kept at once, and Falcon's
 * confirmation sentence (with the proposal) as the next reply. The preview
 * gets the same thread shape, unstored.
 */
async function propose(db: Db, userId: string | null, ticker: string, answer: string, said: string, question: string, lang: NoteLang, threadId: string | null) {
  const started = Date.now();
  const { proposal, costUsd, problems } = await proposeThesis(db, { userId, ticker, answer, lang, signal: AbortSignal.timeout(40_000) });
  console.info("[api/today/thesis]", JSON.stringify({ step: "propose", member: Boolean(userId), written: proposal.written, condition: Boolean(proposal.condition), costUsd: Number(costUsd.toFixed(6)), problems: problems.length, ms: Date.now() - started }));
  if (!userId) {
    const now = new Date().toISOString();
    return {
      id: "preview-meet",
      kind: "message",
      title: "Meet Falcon",
      body: question,
      at: now,
      read: true,
      label: null,
      tickers: [ticker],
      level: null,
      url: null,
      notify: false,
      replies: [
        { id: `preview-a-${started}`, author: "member", body: said, createdAt: now, proposal: null, saved: false },
        { id: `preview-p-${started}`, author: "falcon", body: proposal.confirm || confirmLine(proposal, lang), createdAt: now, proposal: { ticker, thesis: proposal.thesis, condition: proposal.condition }, saved: false },
      ],
    };
  }
  const parent = threadId ?? (await meetItem(db, userId, ticker, question)).id;
  const mine = await replyToFeedItem(db, userId, parent, "member", said, { ticker });
  // The reason is kept now; the rule waits for the member's yes.
  await saveThesis(db, { userId, ticker, thesis: proposal.thesis, sellRule: null, source: "meet", sourceRef: mine.id, confirmedAt: null }).catch(() => undefined);
  await replyToFeedItem(db, userId, parent, "falcon", proposal.confirm, proposalData(proposal, mine.id));
  return itemView((await feedThread(db, userId, parent))!);
}
