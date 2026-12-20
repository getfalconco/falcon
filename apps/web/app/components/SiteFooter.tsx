import Link from "next/link";

const SANS = "var(--font-inter), sans-serif";
const SERIF = "var(--font-libre-baskerville), Georgia, serif";

/**
 * Light site footer: the mark at the far right, the copyright line, and a giant wordmark running off the bottom of the page.
 */
export default function SiteFooter({ background = "#fdfdfd" }: { background?: string }) {
  return (
    <footer
      className="relative overflow-hidden pt-24"
      style={{ fontFamily: SANS, background }}
    >
      <div className="mx-auto max-w-7xl px-6 sm:px-10">
        <div className="flex items-start justify-end">
          <Link href="/" aria-label="Falcon home" className="hidden shrink-0 sm:block">
            <span
              aria-hidden
              className="block h-7 w-7"
              style={{
                backgroundColor: "rgb(29, 27, 27)",
                WebkitMaskImage: "url(/brand/falcon-icon-on-light.png)",
                maskImage: "url(/brand/falcon-icon-on-light.png)",
                WebkitMaskSize: "contain",
                maskSize: "contain",
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
                WebkitMaskPosition: "center",
                maskPosition: "center",
              }}
            />
          </Link>
        </div>

        <p className="mt-28 text-[13px] text-[#a3a39f]">&copy; 2026 Falcon</p>
      </div>

      {/* The wordmark: huge, barely-there, and cut off by the bottom edge. */}
      <div aria-hidden className="relative mt-2 h-[clamp(110px,16vw,230px)] select-none">
        <span
          className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap leading-none text-[#ececea]"
          style={{
            fontFamily: SERIF,
            fontSize: "clamp(180px, 26vw, 380px)",
            letterSpacing: "-0.02em",
          }}
        >
          Falcon
        </span>
      </div>
    </footer>
  );
}
