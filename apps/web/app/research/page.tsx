import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../components/Navbar";
import ArenaChart from "./ArenaChart";

export const metadata: Metadata = {
  title: "Research",
};

const SERIF = "var(--font-libre-baskerville), Georgia, serif";

export default function ResearchPage() {
  return (
    <div className="min-h-screen bg-[#fdfdfd] text-[#111111]">
      <Navbar />
      {/* Same container as the header, so the title lines up under the logo. */}
      <main className="mx-auto max-w-[1440px] px-6 pt-28 sm:px-8 sm:pt-32 lg:px-10">
        {/* Top padding takes up the size step down, so the title's bottom-left corner stays where it was. */}
        <h1
          className="pt-[calc(4px*1.15)] text-[30px] leading-[1.15] md:pt-[calc((clamp(36px,3vw,46px)-clamp(32px,2.6vw,40px))*1.15)] md:text-[clamp(32px,2.6vw,40px)]"
          style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)", letterSpacing: "-0.01em" }}
        >
          Research
        </h1>

        {/* Experiments: picture left, title and summary right. Placeholder copy for now. */}
        <article className="mt-12 pb-24 md:mt-16">
          <Link href="/research/kestrel" className="group grid items-center gap-6 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-10">
          <ArenaChart />
          <div className="max-w-[520px]">
            <h2
              className="text-[30px] leading-[1.15] decoration-1 underline-offset-[6px] group-hover:underline md:text-[clamp(32px,2.6vw,42px)]"
              style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)", letterSpacing: "-0.01em" }}
            >
              Kestrel
            </h2>
            <p
              className="mt-4 line-clamp-2 text-[15px] leading-[1.7]"
              style={{ fontFamily: SERIF, color: "#6b6b6b" }}
            >
              Can a team of AI agents manage a portfolio better than a single model, or than simply holding the S&amp;P 500? Three approaches trade on live data for six months, with the same model, the same information and the same starting capital. Pre-registered. Starts January 2027.
            </p>
            <p className="mt-4 text-[13px]" style={{ fontFamily: SERIF, color: "rgb(29, 27, 27)" }}>
              Kuzey Kovalak
            </p>
          </div>
          </Link>
        </article>
      </main>
    </div>
  );
}
