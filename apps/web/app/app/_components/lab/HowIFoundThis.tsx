"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { docKindWord, type CardLang, type OfficeDocRef } from "@/lib/office/job-card";
import { readOfficeDoc, type DocRead } from "./office-client";

/**
 * "How I found this" under a reply that used an office document (office_doc,
 * or office_job once done; lib/desk/tools/office.ts): opens the document's
 * evidence chain, read from /api/office/doc when first opened, in two folds
 * (Fold): the figures with their source and time, then the documents it rests
 * on, nearest first. Inputs the member may not read are only counted.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

/** One fold of the evidence chain, in the app's theme colors. */
function Fold({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="group border-t border-line/[0.08] py-3" open={open}>
      <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-medium text-fore [&::-webkit-details-marker]:hidden">
        {title}
        <span className="text-fore-4 transition-transform group-open:rotate-45" aria-hidden>
          +
        </span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** "Dec 18, 2026" for a date, "Dec 18, 2026, 4:00 PM" for a time, in the member's zone and language. */
function when(iso: string, lang: CardLang): string {
  const locale = lang === "tr" ? "tr-TR" : "en-US";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString(locale, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

const WORDS: Record<CardLang, { link: string; figures: (n: number) => string; inputs: (n: number) => string; hidden: (n: number) => string; loading: string; failed: string; none: string; written: string }> = {
  en: {
    link: "How I found this",
    figures: (n) => `Figures and their sources (${n})`,
    inputs: (n) => `What it rests on (${n})`,
    hidden: (n) => `${n} more source document${n === 1 ? "" : "s"} not shown here (raw data or another member's).`,
    loading: "Opening the evidence",
    failed: "The evidence could not be opened right now.",
    none: "It rests on no other document.",
    written: "Written",
  },
  tr: {
    link: "Bunu nasıl buldum",
    figures: (n) => `Rakamlar ve kaynakları (${n})`,
    inputs: (n) => `Dayandığı belgeler (${n})`,
    hidden: (n) => `${n} kaynak belge burada gösterilmiyor (ham veri ya da başka bir üyenin belgesi).`,
    loading: "Kanıt açılıyor",
    failed: "Kanıt şu an açılamadı.",
    none: "Başka bir belgeye dayanmıyor.",
    written: "Yazıldı",
  },
};

function Chain({ read, lang }: { read: DocRead; lang: CardLang }) {
  const w = WORDS[lang];
  const { doc, chain, hidden } = read;
  return (
    <div className="mt-2 rounded-lg border border-line/[0.08] px-3 pb-1 pt-3 text-fs-12.5 leading-fs-18 text-quiet">
      <p className="text-fs-12 text-fore-4">
        {docKindWord(doc.kind, lang)}
        {doc.tickers.length ? `, ${doc.tickers.join(", ")}` : ""}. {w.written} {when(doc.day, lang)}.{doc.label ? ` ${doc.label}.` : ""}
      </p>
      <p className="mt-1 text-fs-13 font-medium leading-fs-20 text-fore">{doc.title}</p>
      {doc.summary ? <p className="mt-1 text-fs-12.5 leading-fs-18 text-fore-3">{doc.summary}</p> : null}
      <div className="mt-3 [&>details:first-child]:border-t">
        {doc.figures.length ? (
          <Fold title={w.figures(doc.figures.length)}>
            <ul className="space-y-1.5">
              {doc.figures.map((f) => (
                <li key={f.id}>
                  <span className="text-fore-3">{f.label}: </span>
                  <span className="font-medium tabular-nums text-fore">{f.value}</span>
                  <span className="ml-1.5 text-fs-11.5 text-fore-4">
                    {f.source}, {when(f.asOf, lang)}
                  </span>
                </li>
              ))}
            </ul>
          </Fold>
        ) : null}
        <Fold title={w.inputs(chain.length)} open={!doc.figures.length}>
          {chain.length ? (
            <ol className="space-y-2.5">
              {chain.map((c) => (
                <li key={c.id} style={{ paddingLeft: `${Math.min(3, c.depth - 1) * 12}px` }}>
                  <span className="text-fs-11.5 text-fore-4">
                    {docKindWord(c.kind, lang)}, {when(c.day, lang)}
                  </span>
                  <p className="text-fore">{c.title}</p>
                  {c.summary ? <p className="mt-0.5 border-l-2 border-line/[0.12] pl-2 text-fs-12 text-fore-3">{c.summary}</p> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p>{w.none}</p>
          )}
          {hidden ? <p className="mt-2 text-fs-12 text-fore-4">{w.hidden(hidden)}</p> : null}
        </Fold>
      </div>
    </div>
  );
}

/** One link and its panel. `label` names the document when a reply links more than one. */
export function HowIFoundThis({ doc, lang, label }: { doc: OfficeDocRef; lang: CardLang; label?: string }) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<DocRead | "loading" | "failed" | null>(null);
  const id = useId();
  // Read once, the first time it opens (a failed read is tried again on the next open).
  // Set again on mount: React's development double mount runs the cleanup once in between.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next || (read !== null && read !== "failed")) return;
    setRead("loading");
    void readOfficeDoc(doc.id).then((r) => {
      if (mounted.current) setRead(r && "doc" in r ? r : "failed");
    });
  };
  const w = WORDS[lang];
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className={`rounded text-fs-12.5 text-fore-3 underline decoration-line/30 underline-offset-2 transition-colors hover:text-fore hover:decoration-fore ${FOCUS}`}
      >
        {w.link}{label ? <span className="text-fore-4">: {label}</span> : null}
      </button>
      <div id={id} hidden={!open}>
        {open ? (
          read === "loading" || read === null ? (
            <p className="mt-2 text-fs-12.5 text-fore-4" role="status">
              {w.loading}
            </p>
          ) : read === "failed" ? (
            <p className="mt-2 text-fs-12.5 text-fore-4">{w.failed}</p>
          ) : (
            <Chain read={read} lang={lang} />
          )
        ) : null}
      </div>
    </div>
  );
}

/** The links under a reply: one per office document it read, in order. */
export function HowIFoundThisLinks({ docs, lang }: { docs: OfficeDocRef[]; lang: CardLang }) {
  const unique = docs.filter((d, i) => docs.findIndex((x) => x.id === d.id) === i);
  if (!unique.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {unique.map((d) => (
        <HowIFoundThis key={d.id} doc={d} lang={lang} label={unique.length > 1 ? d.title.slice(0, 70) : undefined} />
      ))}
    </div>
  );
}
