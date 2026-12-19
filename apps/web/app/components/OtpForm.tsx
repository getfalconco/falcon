"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, KeyRound } from "lucide-react";
import type { EmailOtpType } from "@supabase/supabase-js";
import { resendOtpForType, verifyEmailOtp } from "@/lib/auth";
import { OTP_LENGTH, RESEND_COOLDOWN_SECONDS, SendCodeError, formatCooldown, normalizeOtpCode } from "@/lib/otp";
import { requireSupabase } from "@/lib/supabase";
import { SearchStyleField } from "./AuthFields";
import { AuthFormFrame, AuthHeading, AuthSubmitButton } from "./AuthFormParts";
import { BUTTON_TEXT_STYLE, SECONDARY_BUTTON_CLASS } from "./GetStartedButton";

/**
 * Which flow asked for the code:
 * - signup: right after /sign-up;
 * - signin: /sign-in with the right password on an unconfirmed account;
 * - recovery: /sign-in's "Reset password".
 * Sign-in and recovery add the support line under the form; only sign-in offers "Trust this device".
 */
export type OtpVariant = "signup" | "signin" | "recovery";

type Props = {
  email: string;
  otpType: EmailOtpType;
  variant: OtpVariant;
  newEmail?: string;
  onVerified: (result: Awaited<ReturnType<typeof verifyEmailOtp>>) => void;
  onBack: () => void;
};

const TRUST_KEY_PREFIX = "falcon.trust-device";

function trustKey(email: string): string {
  return `${TRUST_KEY_PREFIX}:${email.trim().toLowerCase()}`;
}

function readTrust(email: string): boolean {
  try {
    return localStorage.getItem(trustKey(email)) === "1";
  } catch {
    return false;
  }
}

// TODO(trust-device): only remembered in this browser for now; nothing reads it.
// Decide what trusting a device should do (e.g. skip the code here for 30 days)
// before anything relies on it.
function saveTrust(email: string, trusted: boolean): void {
  try {
    if (trusted) localStorage.setItem(trustKey(email), "1");
    else localStorage.removeItem(trustKey(email));
  } catch {
    // Storage blocked: the choice just is not remembered.
  }
}

function authMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

export default function OtpForm({ email, otpType, variant, newEmail, onVerified, onBack }: Props) {
  const [value, setValue] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const resendingRef = useRef(false);
  const [trusted, setTrusted] = useState(() => (variant === "signin" ? readTrust(email) : false));
  const verifyingRef = useRef(false);
  const complete = value.length === OTP_LENGTH;
  const purpose = variant === "recovery" ? "reset your password" : "verify your account";

  async function handleVerify() {
    if (!complete || loading || verifyingRef.current) return;
    verifyingRef.current = true;
    setErrorMessage(undefined);
    setLoading(true);
    try {
      if (variant === "signin") saveTrust(email, trusted);
      const result = await verifyEmailOtp(requireSupabase(), { email, token: value, type: otpType });
      onVerified(result);
    } catch (err) {
      setErrorMessage(authMessage(err));
      setValue("");
    } finally {
      setLoading(false);
      verifyingRef.current = false;
    }
  }

  // A code was just sent when this screen opens, so Resend starts on its
  // countdown, and every send (or refusal) starts it again: the button can
  // never fire requests faster than Supabase takes them.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function handleResend() {
    if (resendingRef.current || resending || loading || cooldown > 0) return;
    resendingRef.current = true;
    setErrorMessage(undefined);
    setResent(false);
    setResending(true);
    try {
      await resendOtpForType(requireSupabase(), { email, type: otpType, newEmail });
      setValue("");
      setResent(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setErrorMessage(authMessage(err));
      if (err instanceof SendCodeError && err.retryAfter) setCooldown(err.retryAfter);
    } finally {
      setResending(false);
      resendingRef.current = false;
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <button
        type="button"
        onClick={onBack}
        disabled={loading}
        aria-label="Back"
        className="absolute left-8 top-14 z-50 flex h-8 w-8 items-center justify-center rounded-lg text-black/35 transition hover:bg-black/[0.05] hover:text-black/70 disabled:opacity-50"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
      </button>

      <AuthFormFrame>
        <AuthHeading
          subtitle={
            <>
              We&apos;ve sent a verification code to <span className="text-[#1d1b1b]">{email}</span>. Enter the code to{" "}
              {purpose}.
            </>
          }
        >
          {variant === "recovery" ? "Reset your password" : "Verify your account"}
        </AuthHeading>

        <form
          className="mt-8"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void handleVerify();
          }}
        >
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SearchStyleField
                icon={KeyRound}
                id="otp"
                name="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                // No maxLength: a pasted "123 456" is cut to its digits below.
                placeholder="Enter verification code"
                aria-label={`${OTP_LENGTH}-digit verification code`}
                aria-describedby={errorMessage ? "otp-error" : undefined}
                invalid={Boolean(errorMessage)}
                disabled={loading}
                value={value}
                onChange={(e) => {
                  setValue(normalizeOtpCode(e.target.value));
                  if (errorMessage) setErrorMessage(undefined);
                  if (resent) setResent(false);
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => void handleResend()}
              disabled={resending || loading || cooldown > 0}
              className={`${SECONDARY_BUTTON_CLASS} h-11 shrink-0 px-4 tabular-nums disabled:cursor-not-allowed disabled:opacity-50`}
              style={BUTTON_TEXT_STYLE}
            >
              {resending ? "Sending" : cooldown > 0 ? `Resend in ${formatCooldown(cooldown)}` : "Resend"}
            </button>
          </div>

          {errorMessage ? (
            <p id="otp-error" role="alert" className="mt-2 text-xs text-red-600">
              {errorMessage}
            </p>
          ) : resent ? (
            <p role="status" className="mt-2 text-xs text-[#767676]">
              Code sent again.
            </p>
          ) : null}

          {variant === "signin" ? (
            <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-xs text-[#4a4a4a]">
              <input
                type="checkbox"
                checked={trusted}
                onChange={(e) => setTrusted(e.target.checked)}
                className="h-3.5 w-3.5 cursor-pointer accent-[#1d1b1b]"
              />
              Trust this device
            </label>
          ) : null}

          <AuthSubmitButton loading={loading} disabled={!complete}>
            Verify
          </AuthSubmitButton>
        </form>

        {variant !== "signup" ? (
          <p className="mt-6 text-center text-xs text-[#8a8a8a]">
            If you still need help,{" "}
            <button
              type="button"
              // TODO(support): open the support channel once there is one.
              onClick={() => {}}
              className="rounded-sm font-medium text-[#1d1b1b] underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-line/20"
            >
              contact support
            </button>
            .
          </p>
        ) : null}
      </AuthFormFrame>
    </div>
  );
}
