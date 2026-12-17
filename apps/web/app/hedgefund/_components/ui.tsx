"use client";

import { createContext, useContext, type ReactNode } from "react";
import { HEADING, MONO, tidyMoney } from "./format";

export function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p className={`text-[11px] uppercase tracking-[0.08em] text-[#9a9a9a] ${className}`} style={{ fontFamily: MONO }}>
      {children}
    </p>
  );
}

export function Section({ id, label, title, intro, children, aside }: { id: string; label: string; title: string; intro?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-[104px] border-t border-[#ececec] py-16 sm:py-20">
      <div className="mb-8 flex flex-col gap-4 sm:mb-10 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <Label>{label}</Label>
          <h2 id={`${id}-title`} className="mt-3 text-[28px] leading-[1.15] text-[#111] sm:text-[34px]" style={{ fontFamily: HEADING }}>
            {title}
          </h2>
          {intro ? <div className="mt-3 text-[15px] leading-relaxed text-[#555]">{intro}</div> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Card({ children, className = "", as: As = "div" }: { children: ReactNode; className?: string; as?: "div" | "article" | "li" }) {
  return <As className={`rounded-xl border border-[#ececec] bg-white ${className}`}>{children}</As>;
}

const STATUS_STYLE: Record<string, { dot: string; text: string; label: string }> = {
  working: { dot: "bg-[#e8692c] animate-pulse", text: "text-[#b54a17]", label: "Working" },
  waiting: { dot: "bg-[#d9a400]", text: "text-[#8a6a00]", label: "Waiting" },
  idle: { dot: "bg-[#2f9e5b]", text: "text-[#23794a]", label: "Idle" },
  sleeping: { dot: "bg-[#c4c4c4]", text: "text-[#8a8a8a]", label: "Sleeping" },
  later: { dot: "bg-[#e2e2e2]", text: "text-[#9a9a9a]", label: "Starts later" },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.sleeping!;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${s.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "bad" | "warn" | "accent" }) {
  const tones = {
    neutral: "bg-[#f3f3f3] text-[#555]",
    good: "bg-[#e9f6ee] text-[#23794a]",
    bad: "bg-[#fbecea] text-[#b23a2c]",
    warn: "bg-[#fbf3dc] text-[#8a6a00]",
    accent: "bg-[#fdeee6] text-[#b54a17]",
  } as const;
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${tones[tone]}`} style={{ fontFamily: MONO }}>
      {children}
    </span>
  );
}

export function Signed({ value, children }: { value: number | null | undefined; children: ReactNode }) {
  const c = value === null || value === undefined || value === 0 ? "text-[#111]" : value > 0 ? "text-[#23794a]" : "text-[#b23a2c]";
  return <span className={c}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#e2e2e2] px-5 py-8 text-center text-[14px] text-[#8a8a8a]">{children}</p>;
}

/** Document titles by id, so agent text that cites a document shows its title (FundPage provides it). */
export const DocTitles = createContext<ReadonlyMap<string, string>>(new Map());

const DOC_ID = /(doc_[a-z0-9_]+)/;

/** Agent text for places that cannot hold links (inside buttons): document ids become their titles, old money formats tidied. */
export function plainText(text: string, titles: ReadonlyMap<string, string>): string {
  return tidyMoney(text).replace(/doc_[a-z0-9_]+/g, (id) => (titles.get(id) ?? id));
}

/** Long text with paragraphs kept; cited documents show as linked titles. */
export function Prose({ text, className = "" }: { text: string; className?: string }) {
  const titles = useContext(DocTitles);
  const parts = tidyMoney(text)
    .split(/\n{2,}|\n(?=\s*\S)/)
    .filter((p) => p.trim());
  return (
    <div className={`space-y-3 text-[14px] leading-relaxed text-[#333] ${className}`}>
      {parts.map((p, i) => (
        <p key={i}>
          {p.split(DOC_ID).map((bit, k) =>
            /^doc_[a-z0-9_]+$/.test(bit) ? (
              <a key={k} href={`#doc-${bit}`} className="text-[#333] underline decoration-[#ccc] underline-offset-2 hover:text-[#111]">
                {titles.get(bit) ?? bit}
              </a>
            ) : (
              bit
            ),
          )}
        </p>
      ))}
    </div>
  );
}
