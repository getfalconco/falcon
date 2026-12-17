import Link from "next/link";

/** The page's own minimal header: the Falcon mark and "Falcon Fund", no landing navigation. */
export default function FundHeader() {
  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-[#ececec] bg-[#fdfdfd]/95 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-7xl items-center justify-between px-5 sm:h-14 sm:px-10">
        <Link href="/hedgefund" className="flex items-center gap-3" aria-label="Falcon Fund, top of the page">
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
          <span className="text-[15px] font-medium tracking-[-0.01em] text-[#111]">Falcon Fund</span>
        </Link>
        <span className="text-[11px] uppercase tracking-[0.08em] text-[#9a9a9a]" style={{ fontFamily: "var(--font-geist-mono), ui-monospace, monospace" }}>
          Paper money
        </span>
      </div>
    </header>
  );
}
