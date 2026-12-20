import LandingDesktopPreview from "./LandingDesktopPreview";
import GetStartedButton from "./GetStartedButton";
import HeroDemoCard from "./HeroDemoCard";

const HEADING_FONT = "var(--font-libre-baskerville), Georgia, serif";

export default function Hero({
  heading = (
    <>
      <span className="block [text-wrap:balance]">
        Wall Street has analysts.
      </span>
      <span className="block [text-wrap:balance]">Now you do too.</span>
    </>
  ),
  subline = "Connect your portfolio. Falcon reads the filings, news and earnings behind every stock you own and tells you what matters before the market opens.",
  showDemo = true,
  showCta = true,
  showGlass = true,
  preview,
  topPaddingClass = "pt-[9rem]",
  glass = "teal",
}: {
  heading?: React.ReactNode;
  /** null drops the line under the heading. */
  subline?: string | null;
  /** The "Get started" block on the right of the heading. */
  showCta?: boolean;
  /** The shader panel under the heading. */
  showGlass?: boolean;
  /** The "See the chain" card floating over the glass. */
  showDemo?: boolean;
  /** An app screenshot floating over the glass instead — served as-is, so
      the original resolution is what reaches the screen. */
  preview?: {
    src: string;
    srcSet?: string;
    alt: string;
    width: number;
    height: number;
  };
  /** Clears the fixed header by default; tighten it when something sits above. */
  topPaddingClass?: string;
  /** Shader behind the demo: the home page uses the orange "silk". */
  glass?: "silk" | "teal";
}) {
  return (
    <section className={`${topPaddingClass} pb-12`}>
      <div
        className={`mx-auto ${showCta ? "max-w-6xl" : "max-w-7xl"} px-6 sm:px-10 lg:px-16`}
      >
        {/* Top row: heading on the left, CTA block on the right */}
        <div className="flex flex-col gap-10 lg:flex-row lg:items-start lg:justify-between">
          <h1
            className={showCta ? "max-w-2xl" : "max-w-[760px]"}
            style={{
              fontFamily: HEADING_FONT,
              fontWeight: 400,
              // Without the CTA it reads like a lab page: smaller, two lines.
              fontSize: showCta ? "48px" : "clamp(30px, 3.6vw, 40px)",
              lineHeight: showCta ? "54px" : "1.2",
              color: "rgb(29, 27, 27)",
            }}
          >
            {heading}
          </h1>

          {showCta ? (
            <div className="flex flex-col items-start gap-3 lg:items-end">
              <p
                style={{
                  fontFamily: "var(--font-geist-mono), monospace",
                  fontWeight: 400,
                  fontStyle: "normal",
                  color: "rgb(161, 161, 161)",
                  fontSize: "12px",
                  lineHeight: "17px",
                }}
                className="lg:text-right"
              >
                START WITH FALCON TODAY
                <br />
                AND SEE THE NEXT MOVE FIRST
              </p>

              <GetStartedButton />
            </div>
          ) : null}
        </div>

        {/* Subline */}
        {subline ? (
          <p
            className={showCta ? "mt-16 text-center lg:mt-24" : "mt-8 max-w-xl"}
            style={{
              fontFamily: HEADING_FONT,
              fontWeight: 400,
              color: showCta ? "rgb(29, 27, 27)" : "rgb(58, 56, 56)",
              fontSize: showCta ? "20px" : "17px",
              lineHeight: showCta ? "28px" : "27px",
            }}
          >
            {subline}
          </p>
        ) : null}
      </div>

      {showGlass ? (
        <div
          className={`relative mx-auto max-w-[1180px] ${subline ? "" : "mt-16 lg:mt-24"}`}
        >
          <LandingDesktopPreview glass={glass} />
          {showDemo ? (
            <div className="absolute inset-0 flex items-center justify-center px-4 sm:px-8">
              <HeroDemoCard />
            </div>
          ) : null}
          {preview ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 sm:px-10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview.src}
                // 1x screens get a copy downscaled with a proper filter (sharper
                // than the browser's own), 2x screens get the original.
                srcSet={preview.srcSet}
                sizes={
                  preview.srcSet
                    ? "(min-width: 1280px) 1120px, 93vw"
                    : undefined
                }
                alt={preview.alt}
                width={preview.width}
                height={preview.height}
                className="h-auto w-[93%] max-w-[1120px] rounded-[10px] shadow-[0_24px_60px_rgba(2,18,24,0.45),0_2px_8px_rgba(2,18,24,0.25)]"
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
