import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../../components/Navbar";
import LannerChart from "../LannerChart";
import PendingLink from "../PendingLink";

export const metadata: Metadata = {
  title: "Lanner",
};

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const INK = "rgb(29, 27, 27)";
/** The page's sections, listed in the contents on the left. */
const SECTIONS = ["Overview"];

export default function LannerPage() {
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
              Lanner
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
            Lanner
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
          <LannerChart />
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
              Most research on AI and investing tests the AI. It asks whether a
              model can pick stocks, read a filing or beat an index. Lanner
              tests the person.
            </p>
            <p>
              In March 2027, 100 people who actively invest their own money will
              join the study. A coin flip decides who gets Falcon. Half will use
              it for three months. The other half will invest the way they
              always have, and get Falcon when the study ends. Nobody chooses
              their group, so any difference between the two comes from Falcon,
              not from who signed up.
            </p>
            <p>
              We won&apos;t judge Falcon by returns alone. Three months is too
              short and markets are too noisy for that to mean much with 100
              people. Instead, we look at the habits that research has linked to
              poor results for years: trading too often, buying whatever is in
              the news, holding too few stocks, selling in a panic when prices
              fall. If Falcon changes any of these, we&apos;ll see it. If it
              doesn&apos;t, we&apos;ll see that too.
            </p>
            <p>
              Falcon&apos;s version is frozen for the whole study, so the people
              in it use the same system from start to finish. The design is
              registered before anyone joins, and the results will be published,
              whichever way they go.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
