/**
 * The chat's office job card and "How I found this" links: what an office
 * tool's done line carries (lib/desk/tools/office.ts), the routes the card
 * reads and drives, and the plain words it shows. Pure and client-safe (type
 * imports only from the engine).
 *
 * Routes (interim runner, apps/web/lib/office/README.md):
 *   POST /api/office/job/step   { jobId }  -> { job: JobView }   runs one step of a queued or running job
 *   GET  /api/office/job/status?id=        -> { job: JobView }   reads it
 *   GET  /api/office/doc?id=               -> { doc, chain, hidden }  a document and its input chain
 */

import type { JobStep, JobView, Queue } from "../../../../packages/engine/src/office/types.ts";

/** A job as the chat shows it: the member's view of it, how long it should take, and whether it was already there (free). */
export type OfficeJobRef = JobView & { existing?: boolean; expectedMinutes: number | null };

/** A document Falcon read: the "How I found this" link under the reply opens its chain. */
export type OfficeDocRef = { id: string; title: string; kind: string };

export const OFFICE_JOB_STEP_URL = "/api/office/job/step";
export const officeJobStatusUrl = (id: string) => `/api/office/job/status?id=${encodeURIComponent(id)}`;
export const officeDocUrl = (id: string) => `/api/office/doc?id=${encodeURIComponent(id)}`;

const JOB_STATES: readonly JobView["state"][] = ["queued", "running", "done", "failed", "no_credit", "refused"];
const STEP_STATES: readonly JobStep["state"][] = ["pending", "running", "done", "failed", "skipped"];
const QUEUE_NAMES: readonly Queue[] = ["data", "research", "quant", "macro", "risk", "thesis", "twin", "morning", "alert", "compliance"];

/** Still moving: the card keeps driving and reading it. Pure. */
export function isLiveJob(state: JobView["state"]): boolean {
  return state === "queued" || state === "running";
}

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : null);

function cleanSteps(v: unknown): JobStep[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 20)
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => ({
      key: str(s.key, 40) ?? "",
      label: str(s.label, 160) ?? "",
      state: STEP_STATES.includes(s.state as JobStep["state"]) ? (s.state as JobStep["state"]) : "pending",
      at: str(s.at, 40),
    }))
    .filter((s) => s.label);
}

/** A job view as sent by a route or kept in session storage, checked; null when it is not one. Pure. */
export function cleanJobView(v: unknown): JobView | null {
  const j = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!j || typeof j.id !== "string" || !/^[0-9a-f-]{36}$/i.test(j.id)) return null;
  const state = JOB_STATES.includes(j.state as JobView["state"]) ? (j.state as JobView["state"]) : null;
  const queue = QUEUE_NAMES.includes(j.queue as Queue) ? (j.queue as Queue) : null;
  if (!state || !queue) return null;
  return {
    id: j.id,
    queue,
    tickers: Array.isArray(j.tickers) ? j.tickers.filter((t): t is string => typeof t === "string" && /^[A-Z0-9.\-^=]{1,12}$/.test(t)).slice(0, 10) : [],
    state,
    steps: cleanSteps(j.steps),
    resultDocId: str(j.resultDocId, 80),
    docIds: Array.isArray(j.docIds) ? j.docIds.filter((d): d is string => typeof d === "string").slice(0, 20) : [],
    note: str(j.note, 300),
    createdAt: str(j.createdAt, 40) ?? "",
    finishedAt: str(j.finishedAt, 40),
  };
}

/** The job on a tool's done line or in storage, checked. Pure. */
export function cleanJobRef(v: unknown): OfficeJobRef | null {
  const view = cleanJobView(v);
  if (!view) return null;
  const r = v as Record<string, unknown>;
  const minutes = typeof r.expectedMinutes === "number" && Number.isFinite(r.expectedMinutes) && r.expectedMinutes > 0 ? Math.min(60, r.expectedMinutes) : null;
  return { ...view, expectedMinutes: minutes, ...(r.existing === true ? { existing: true } : {}) };
}

/** A document reference on a tool's done line or in storage, checked. Pure. */
export function cleanDocRef(v: unknown): OfficeDocRef | null {
  const d = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!d || typeof d.id !== "string" || !/^[A-Za-z0-9_\-]{3,80}$/.test(d.id)) return null;
  return { id: d.id, title: str(d.title, 300) ?? "", kind: str(d.kind, 40) ?? "" };
}

export type CardLang = "en" | "tr";

const KIND_WORDS: Record<CardLang, Record<string, string>> = {
  en: { research: "Research", quant: "Test", risk: "Risk check", macro: "Macro view" },
  tr: { research: "araştırması", quant: "testi", risk: "Risk kontrolü", macro: "Makro görünüm" },
};

/** The card's title: "Research on MP", "MP araştırması". Pure. */
export function jobTitle(queue: Queue, tickers: readonly string[], lang: CardLang): string {
  const t = tickers.slice(0, 3).join(", ");
  const w = KIND_WORDS[lang][queue] ?? (lang === "tr" ? "İş" : "Job");
  if (lang === "tr") {
    if (queue === "research" || queue === "quant") return t ? `${t} ${w}` : queue === "research" ? "Araştırma" : "Test";
    return w;
  }
  return t && (queue === "research" || queue === "quant") ? `${w} on ${t}` : w;
}

const STATE_WORDS: Record<CardLang, Record<JobView["state"], string>> = {
  en: { queued: "Waiting to start", running: "Working", done: "Done", failed: "Did not finish", no_credit: "Paused", refused: "Not started" },
  tr: { queued: "Sırada", running: "Çalışıyor", done: "Bitti", failed: "Tamamlanmadı", no_credit: "Durdu", refused: "Başlamadı" },
};

export function jobStateWord(state: JobView["state"], lang: CardLang): string {
  return STATE_WORDS[lang][state];
}

/** The plain note for a job that did not finish, in the card's language (the library's English note otherwise). Pure. */
export function jobNote(job: Pick<JobView, "state" | "note">, lang: CardLang): string | null {
  if (lang !== "tr") return job.note;
  if (job.state === "no_credit") return "Ofisin şu an model kredisi yok. Günlük limitinden düşülmedi; daha sonra tekrar dene.";
  if (job.state === "failed") return "Bu iş tamamlanmadı. Falcon tekrar deneyebilir.";
  if (job.state === "refused") return job.note?.includes("research jobs") ? "Bugünkü araştırma hakkını kullandın. New York saatiyle gece yarısı yenilenir." : "Ofis bugün bu tür iş için limitine ulaştı. Yarın tekrar dene.";
  return job.note;
}

/** "About 2 minutes", "Yaklaşık 2 dakika". Pure. */
export function aboutMinutes(n: number | null, lang: CardLang): string | null {
  if (!n) return null;
  if (lang === "tr") return `Yaklaşık ${n} dakika`;
  return `About ${n} minute${n === 1 ? "" : "s"}`;
}

/**
 * The message the chat sends on the member's behalf when a job it watched
 * finishes: `label` is what the thread shows (one muted line), `text` is
 * what Falcon reads. Pure.
 */
export function jobDoneMessage(job: Pick<JobView, "id" | "queue" | "tickers">, lang: CardLang): { label: string; text: string } {
  const title = jobTitle(job.queue, job.tickers, lang);
  if (lang === "tr") return { label: `${title} bitti`, text: `${title} bitti (iş ${job.id}). Sonucu office_job ile oku ve bana kendi sözlerinle kısaca özetle.` };
  return { label: `${title} finished`, text: `${title} finished (job ${job.id}). Read the result with office_job and summarize it for me briefly, in your own words.` };
}

/** Document kinds in plain words, for the chain. */
export const DOC_KIND_WORDS: Record<CardLang, Record<string, string>> = {
  en: {
    data_pack: "Data pack",
    event_note: "Analyst note",
    test_report: "Test report",
    macro_view: "Macro view",
    risk_brief: "Risk brief",
    thesis_check: "Thesis check",
    twin_trade: "Paper trade",
    morning_note: "Morning note",
    alert: "Alert",
    answer: "Answer",
  },
  tr: {
    data_pack: "Veri paketi",
    event_note: "Analist notu",
    test_report: "Test raporu",
    macro_view: "Makro görünüm",
    risk_brief: "Risk özeti",
    thesis_check: "Tez kontrolü",
    twin_trade: "Kağıt üzerinde işlem",
    morning_note: "Sabah notu",
    alert: "Uyarı",
    answer: "Cevap",
  },
};

export function docKindWord(kind: string, lang: CardLang): string {
  return DOC_KIND_WORDS[lang][kind] ?? kind;
}
