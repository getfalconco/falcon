"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import GetStartedButton from "./GetStartedButton";

/**
 * The pieces /sign-in (LoginForm) and /sign-up (SignupForm) share: the
 * form column, the Libre Baskerville title block, the 44px submit button, the
 * error line and the small text links.
 */

/** Small underlined text link or button in the auth forms. */
export const AUTH_TEXT_LINK =
  "rounded-sm text-[#767676] underline underline-offset-2 outline-none transition hover:text-[#1d1b1b] focus-visible:ring-2 focus-visible:ring-line/20";

/**
 * The form column. Its top is anchored (not centred on the content), so the
 * title sits at the same y on every step and a longer form grows downwards
 * instead of shifting the fields up. The top padding keeps the form clear of
 * the corner logo on short screens.
 */
export function AuthFormFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center px-8 pb-16 pt-[max(4rem,calc(50vh-15rem))]">
        <div className="w-full max-w-[460px]">{children}</div>
      </div>
    </div>
  );
}

/**
 * Every step's title block: the heading, left-aligned, plus a two-line
 * subtitle slot. It takes the same height with or without a subtitle, so the
 * first field starts at the same y on every step.
 */
export function AuthHeading({ children, subtitle }: { children: ReactNode; subtitle?: ReactNode }) {
  return (
    <header className="min-h-[98px]">
      <h1 className="whitespace-nowrap text-left font-baskerville text-[2rem] font-medium leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
        {children}
      </h1>
      {subtitle ? <p className="mt-3 text-sm leading-relaxed text-[#767676]">{subtitle}</p> : null}
    </header>
  );
}

export function AuthFormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-center text-xs text-red-600">
      {children}
    </p>
  );
}

/** The dark 44px submit button, with a spinner while `loading`. */
export function AuthSubmitButton({
  children,
  loading,
  disabled,
  className = "mt-4",
}: {
  children: ReactNode;
  loading: boolean;
  disabled: boolean;
  className?: string;
}) {
  return (
    <GetStartedButton
      type="submit"
      disabled={disabled || loading}
      className={`${className} h-11 w-full pl-4 pr-3.5`}
      label={
        <>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {children}
        </>
      }
    />
  );
}

/**
 * Href to the other auth page, keeping this page's query (`next` and the
 * like) so a deep link survives the switch between /sign-in and /sign-up.
 */
export function useAuthHref(path: "/sign-in" | "/sign-up"): string {
  const query = useSearchParams()?.toString();
  return query ? `${path}?${query}` : path;
}

/** "Already have an account? Sign in" and its /sign-up twin, under the form. */
export function AuthSwitchLink({ prompt, label, to }: { prompt: string; label: string; to: "/sign-in" | "/sign-up" }) {
  const href = useAuthHref(to);
  return (
    <p className="mt-6 text-center text-xs text-[#8a8a8a]">
      {prompt}{" "}
      <Link href={href} className={AUTH_TEXT_LINK}>
        {label}
      </Link>
    </p>
  );
}
