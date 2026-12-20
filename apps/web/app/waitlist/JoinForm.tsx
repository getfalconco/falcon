"use client";

import { motion, useReducedMotion } from "framer-motion";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const SANS = "var(--font-inter), sans-serif";
/** Entrance: heading, text, then the form rise in from below, like the home page hero. */
const RISE = [0.22, 1, 0.36, 1] as const;
const rise = (reduced: boolean, delay: number) => ({
  initial: reduced ? false : { opacity: 0, y: 28 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.9, ease: RISE, delay },
});

/** The waitlist form. Not wired to anything yet: submitting keeps the visitor on the page. */
export default function JoinForm() {
  const reduced = useReducedMotion() ?? false;
  return (
    <div className="w-full max-w-[460px]">
      <motion.h1
        {...rise(reduced, 0.1)}
        className="text-[30px] leading-[1.15] md:text-[clamp(28px,2.8vw,40px)]"
        style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)", letterSpacing: "-0.01em" }}
      >
        Join the first 100.
      </motion.h1>
      <motion.p {...rise(reduced, 0.25)} className="mt-4 text-[14px] leading-[23px] md:text-[15px] md:leading-[25px]" style={{ fontFamily: SERIF, color: "rgb(58, 56, 56)" }}>
        In March, 100 active investors will help us test Falcon. Half will use it and half won&apos;t, chosen at random. Leave your email to apply, or just to get the results.
      </motion.p>
      <motion.form {...rise(reduced, 0.4)} className="mt-7 flex gap-2" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="join-email" className="sr-only">
          Email address
        </label>
        <input
          id="join-email"
          type="email"
          required
          autoComplete="email"
          placeholder="Email address"
          className="h-10 min-w-0 flex-1 rounded-md border border-[rgba(29,27,27,0.2)] bg-white px-3 text-[14px] text-[#1d1b1b] outline-none placeholder:text-[#8a8a8a] focus:border-[rgba(29,27,27,0.45)]"
          style={{ fontFamily: SANS }}
        />
        <button
          type="submit"
          className="flex h-10 shrink-0 items-center gap-2 rounded-md bg-[#6f6f6c] px-4 text-[14px] text-white transition-colors hover:bg-[#575754]"
          style={{ fontFamily: SANS }}
        >
          Apply
          <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M2 7h10M8 3l4 4-4 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </motion.form>
    </div>
  );
}
