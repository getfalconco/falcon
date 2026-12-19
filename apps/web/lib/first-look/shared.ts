/**
 * Falcon's first message to a member (Today's "Here's what I found" card):
 * what the browser and the route (/api/office/first-look) share. Pure, no
 * server imports, so the card can import it.
 *
 * When the member's office setup run ends (today/office-run.tsx), the route
 * computes candidate findings from Falcon's own data (./candidates.ts: shared
 * suppliers and customers in the filing graph, the holdings' return against
 * the member's benchmark in their currency, events in the next 14 days,
 * concentration, material news and filings of the last 7 days). One Sonnet
 * call picks up to three and writes them (./write.ts); every figure in the
 * text is a fact code computed, checked before it is shown. Nothing notable:
 * no model call, one line.
 */

export type FindingKind = "overlap" | "return" | "event" | "concentration" | "news";

/** Something the finding was built from: a filing, a price series, a story, a calendar row. */
export type LineageSource = { kind: string; label: string; url?: string; quote?: string; asOf: string };

/** A computed figure as the lineage shows it (value already formatted). */
export type LineageFact = { label: string; value: string; source: string; asOf: string };

export type LineageCheck = { ok: boolean; text: string };

/** How one finding was found: what was read, what code computed, the test it passed, the checks on its text. */
export type Lineage = { sources: LineageSource[]; facts: LineageFact[]; analysis: string[]; test: string; checks: LineageCheck[] };

export type Finding = {
  id: string;
  kind: FindingKind;
  tickers: string[];
  /** One bold line, figures rendered. */
  title: string;
  /** One or two plain sentences, figures rendered. */
  body: string;
  /** The key number with its source and time. */
  key: LineageFact;
  lineage: Lineage;
};

export type FirstLook = {
  version: 1;
  /** When it was computed (ISO). */
  at: string;
  /** Up to three; empty when nothing was notable. */
  findings: Finding[];
  /** The closing question about the largest holding; null without a valued holding. */
  question: { ticker: string; text: string } | null;
  /** The member's morning note time ("16:30"). */
  morningNote: string;
  /** "model": Sonnet picked and wrote them; "code": code's own wording (nothing notable, the sample run, or the call failed). */
  written: "model" | "code";
  model: string | null;
  costUsd: number;
};

/** The one line shown when nothing is notable. */
export const nothingLine = (morningNote: string) => `Nothing surprising yet. Your first morning note arrives tomorrow at ${morningNote}.`;

/** The line the card shrinks to after the member answers. */
export const morningLine = (morningNote: string) => `First morning note: tomorrow ${morningNote}.`;

/** What a signed-in member's user_metadata keeps of the first look (small: user_metadata rides in the access token). */
export type FirstLookRecord = { version: 1; at: string; costUsd: number; model: string | null; findings: { kind: FindingKind; title: string; tickers: string[] }[]; answered: boolean };

/** A member's reason for holding a name, kept as user_metadata.analyst_theses_v1[ticker] (asked by the first look or by Meet Falcon, lib/today/meet.ts). */
export type Thesis = { text: string; at: string; from: "first_look" | "meet" };

export const MAX_THESIS_CHARS = 600;

export function recordOf(look: FirstLook, answered: boolean): FirstLookRecord {
  return { version: 1, at: look.at, costUsd: look.costUsd, model: look.model, findings: look.findings.map((f) => ({ kind: f.kind, title: f.title.slice(0, 160), tickers: f.tickers.slice(0, 6) })), answered };
}

/** The Falcon AI prompt that carries this conversation on: the findings, the question and the member's answer. */
export function chatPrompt(look: FirstLook, answer: string): string {
  const lines = ["Falcon's first look at my portfolio:"];
  for (const f of look.findings) lines.push(`- ${f.title}: ${f.body}`);
  if (!look.findings.length) lines.push(`- ${nothingLine(look.morningNote)}`);
  if (look.question) lines.push("", `Falcon asked: ${look.question.text}`);
  lines.push("", `My answer: ${answer.trim()}`);
  if (look.question) lines.push("", `Keep this as my reason for holding ${look.question.ticker}, and tell me what you will watch because of it.`);
  return lines.join("\n");
}
