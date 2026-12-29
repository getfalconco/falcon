import Link from "next/link";
import Logo from "./Logo";

const SANS = "var(--font-inter), sans-serif";
const SERIF = "var(--font-libre-baskerville), Georgia, serif";

/**
 * Light site footer: the mark at the far right, the copyright line with the two legal pages, and a giant wordmark running off the bottom of the page.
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
            <Logo size={28} />
          </Link>
        </div>

        {/* Darker than the line: they are there to be read. */}
        <p className="mt-28 flex gap-5 text-[13px] text-[#a3a39f]">
          <span>&copy; 2026 Falcon</span>
          <Link href="/terms" className="text-[#6b6b6b] transition-colors hover:text-[#1d1b1b]">
            Terms
          </Link>
          <Link href="/privacy" className="text-[#6b6b6b] transition-colors hover:text-[#1d1b1b]">
            Privacy
          </Link>
        </p>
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
