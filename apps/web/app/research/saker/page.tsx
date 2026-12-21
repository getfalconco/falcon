import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../../components/Navbar";
import HormuzChart from "../HormuzChart";
import PendingLink from "../PendingLink";

export const metadata: Metadata = {
  title: "Saker",
};

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const INK = "rgb(29, 27, 27)";
/** The page's sections, listed in the contents on the left. */
const SECTIONS = ["Overview"];

export default function SakerPage() {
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
              Saker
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
            Saker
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
          <HormuzChart />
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
              In early March 2026, public ship-tracking data showed traffic through the Strait of Hormuz almost disappearing. Within days, the daily count of ships crossing fell close to zero. But the ships hadn&apos;t all stopped. Many had simply switched off their transponders. In some weeks, most tanker crossings happened in the dark, invisible to the public data that investors and analysts rely on.
            </p>
            <p>
              We had already tested that public data. Across seven years and 28 chokepoints, the published counts told us almost nothing about the stocks most exposed to them. By the time the numbers came out, prices had already moved, and when ships went dark, the numbers were wrong as well.
            </p>
            <p>
              Saker asks what happens with better data. We count crossings ourselves, as they happen, starting with Hormuz and Bab el-Mandeb. When a ship goes dark, we look for it on the other side of the strait, so a crossing still counts even if the transponder was off in between. Then we test whether that live, corrected count tells you anything about tanker, shipping and oil stocks before prices do.
            </p>
            <p>
              Data collection starts in January 2027 and runs for six months. The design is registered before the first count, and we will publish the result, whichever way it goes.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
