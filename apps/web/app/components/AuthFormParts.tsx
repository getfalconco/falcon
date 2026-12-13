"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import GetStartedButton from "./GetStartedButton";

/**
 * The pieces /login (LoginForm) and /signup (SignupForm) share: the centred
 * column with the terms line under it, the Libre Baskerville heading, the
 * 44px submit button, the error line and the small text links.
 */

/** Small underlined text link or button in the auth forms. */
export const AUTH_TEXT_LINK =
  "rounded-sm text-[#767676] underline underline-offset-2 outline-none transition hover:text-[#1d1b1b] focus-visible:ring-2 focus-visible:ring-line/20";

/** The form column, centred, with the terms line at the bottom of the screen. */
export function AuthFormFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* py-16 keeps the form clear of the corner logo on short screens; it is
          symmetric, so the centring does not move. */}
      <div className="flex flex-1 flex-col items-center justify-center px-8 py-16">
        <div className="w-full max-w-[460px]">{children}</div>
      </div>

      <footer className="shrink-0 px-6 pb-8 text-center text-xs leading-relaxed text-[#8a8a8a]">
        By continuing you agree to the{" "}
        <a href="/terms" className="text-[#6f6f6f] underline underline-offset-2">
          Terms of Service
        </a>{" "}
        and acknowledge the{" "}
        <a href="/privacy" className="text-[#6f6f6f] underline underline-offset-2">
          Privacy Policy
        </a>
        .
      </footer>
    </div>
  );
}

export function AuthHeading({ children, align = "center" }: { children: ReactNode; align?: "center" | "left" }) {
  return (
    <h1
      className={`whitespace-nowrap font-baskerville text-[2rem] font-medium leading-[1.25] tracking-[0.01em] text-[#1d1b1b] ${
        align === "left" ? "text-left" : "text-center"
      }`}
    >
      {children}
    </h1>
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
 * like) so a deep link survives the switch between /login and /signup.
 */
export function useAuthHref(path: "/login" | "/signup"): string {
  const query = useSearchParams()?.toString();
  return query ? `${path}?${query}` : path;
}

/** "Already have an account? Log in" and its /signup twin, under the form. */
export function AuthSwitchLink({ prompt, label, to }: { prompt: string; label: string; to: "/login" | "/signup" }) {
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
