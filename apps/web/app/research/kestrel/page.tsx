import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../../components/Navbar";
import ArenaChart from "../ArenaChart";
import PendingLink from "../PendingLink";

export const metadata: Metadata = {
  title: "Kestrel",
};

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const INK = "rgb(29, 27, 27)";
/** The page's sections, listed in the contents on the left. */
const SECTIONS = ["Overview"];

export default function KestrelPage() {
  return (
    <div className="min-h-screen bg-[#fdfdfd] text-[#111111]">
      <Navbar />
      <main className="px-6 pb-28 pt-28 sm:px-8 sm:pt-32 lg:px-10">
        <div className="mx-auto max-w-[600px]">
          <nav
            aria-label="Breadcrumb"
            className="text-[13px]"
            style={{ fontFamily: SERIF }}
          >
            <Link
              href="/research"
              className="text-[#6b6b6b] transition-colors hover:text-[#1d1b1b]"
            >
              Research
            </Link>
            <span aria-hidden className="mx-3 text-[#9a9a9a]">
              /
            </span>
            <span aria-current="page" style={{ color: INK }}>
              Kestrel
            </span>
          </nav>

          <h1
            className="mt-6 text-[30px] leading-[1.1] md:mt-8 md:text-[clamp(32px,2.8vw,42px)]"
            style={{
              fontFamily: SERIF,
              fontWeight: 400,
              color: INK,
              letterSpacing: "-0.015em",
            }}
          >
            Kestrel
          </h1>

          {/* The paper is not out yet: the link is in place but goes nowhere for now. */}
          <PendingLink className="mt-3 inline-flex items-center gap-1.5 text-[14px] underline-offset-4 hover:underline">
            <span style={{ fontFamily: SERIF, color: INK }}>
              Read the full paper
            </span>
            <span aria-hidden style={{ color: INK }}>
              &rarr;
            </span>
          </PendingLink>
        </div>

        <div className="mx-auto mt-8 max-w-[800px] md:mt-10">
          <ArenaChart />
        </div>

        {/* Contents on the left (lined up with the logo, wide screens only), text in the title's column. */}
        <div className="mx-auto mt-12 grid max-w-[1440px] md:mt-16 lg:grid-cols-[minmax(0,1fr)_600px_minmax(0,1fr)] lg:gap-10">
          <nav aria-label="Contents" className="hidden lg:block">
            <ol
              className="sticky top-8 w-[184px] border-t border-[#e4e4e0]"
              style={{ fontFamily: SERIF }}
            >
              {SECTIONS.map((label, i) => (
                <li key={label} className="border-b border-[#e4e4e0]">
                  <a
                    href={`#${label.toLowerCase()}`}
                    className="flex items-baseline gap-3 py-[11px] text-[13px] transition-colors"
                    style={{ color: i === 0 ? INK : "#6b6b6b" }}
                  >
                    <span className="tabular-nums">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span>{label}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div
            id="overview"
            className="mx-auto w-full max-w-[600px] scroll-mt-8 space-y-6 text-[15px] leading-[1.95] lg:mx-0"
            style={{ fontFamily: SERIF, color: INK }}
          >
            <p>
              Ask ChatGPT or Claude what to do with your portfolio, and you will
              get a confident answer. Ask again tomorrow, and you may get a
              different one. Put the same model inside a system that works through
              large datasets, checks its own numbers and cites its sources, and the
              answer changes again. But does it get better?
            </p>
            <p>
              That is the question behind Kestrel. Most comparisons of AI
              investing pit one model against another. We think the more useful
              question is what happens around the model. So for six months,
              starting in January 2027, three approaches will manage paper
              portfolios on live data. One simply holds the S&amp;P 500. One is
              a single language model. One is the same model inside
              Falcon&apos;s full system. Same model, same information, same
              starting capital.
            </p>
            <p>
              The design is registered before the first trade, and we will
              publish what we find, whichever way it goes.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
