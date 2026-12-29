import type { ReactNode } from "react";
import { TERMS_VERSION } from "@/lib/terms";
import Navbar from "./Navbar";
import SiteFooter from "./SiteFooter";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const INK = "rgb(29, 27, 27)";

/** Something only a person can decide. It stays on the page like this until somebody has; docs/tasks/check-list-terms.md lists them. */
export function Check({ children }: { children: string }) {
  return <mark className="rounded-[3px] bg-[#e9e9e4] px-1 text-inherit">[CHECK: {children}]</mark>;
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5 marker:text-[#9a9a9a]">{children}</ul>;
}

export function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="underline decoration-[#c4c4be] underline-offset-4 transition-colors hover:decoration-current">
      {children}
    </a>
  );
}

export const Mail = () => <A href="mailto:hello@getfalcon.co">hello@getfalcon.co</A>;

export type Part = { title: string; body: ReactNode };

/** /terms and /privacy: one column of numbered parts, in the look of the research pages. */
export default function LegalPage({ title, intro, parts }: { title: string; intro: ReactNode; parts: Part[] }) {
  return (
    <div className="min-h-screen bg-[#fdfdfd] text-[#111111]">
      <Navbar />
      <main className="mx-auto max-w-[648px] px-6 pt-28 sm:pt-32" style={{ fontFamily: SERIF, color: INK }}>
        <h1 className="text-[30px] leading-[1.1] md:text-[clamp(32px,2.8vw,42px)]" style={{ fontWeight: 400, letterSpacing: "-0.015em" }}>
          {title}
        </h1>
        <p className="mt-4 text-[13px] text-[#6b6b6b]">Version of {new Date(TERMS_VERSION).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}</p>
        <div className="mt-8 space-y-4 text-[15px] leading-[1.85]">{intro}</div>
        {parts.map((part, i) => (
          <section key={part.title} className="mt-11">
            <h2 className="text-[18px] leading-[1.4]" style={{ fontWeight: 400 }}>
              {i + 1}. {part.title}
            </h2>
            <div className="mt-3 space-y-4 text-[15px] leading-[1.85]">{part.body}</div>
          </section>
        ))}
      </main>
      <SiteFooter />
    </div>
  );
}
