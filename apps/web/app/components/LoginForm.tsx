"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import type { AuthError, EmailOtpType } from "@supabase/supabase-js";
import { EASE } from "@meridian/ui";
import { continueWithEmailPassword, requestPasswordReset, type VerifyOtpResult } from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { AUTH } from "@/lib/marketing-copy";
import GetStartedButton from "./GetStartedButton";
import OtpForm from "./OtpForm";
import SetPasswordForm from "./SetPasswordForm";

const FAILED_ATTEMPTS_BEFORE_FORGOT = 3;

const inputClass =
  "w-full rounded-lg border border-black/10 bg-transparent px-4 py-3 text-sm text-[#1d1b1b] outline-none transition placeholder:text-[#9a9a9a] focus:border-black/30";

type Step =
  | { name: "login" }
  | { name: "otp"; email: string; otpType: EmailOtpType; title: string; subtitle: string }
  | { name: "set_password" }
  | { name: "forgot" };

type Props = {
  onSuccess: () => void;
  onWaitlist: (email?: string) => void;
};

function authMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

export default function LoginForm({ onSuccess, onWaitlist }: Props) {
  const [step, setStep] = useState<Step>({ name: "login" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);

  const showPasswordField = email.trim().length > 0;
  const canContinue = email.trim().length > 0 && password.trim().length > 0;
  const showForgotPassword = failedAttempts >= FAILED_ATTEMPTS_BEFORE_FORGOT;

  function finishProductSignIn() {
    onSuccess();
  }

  function handleOtpVerified(result: VerifyOtpResult) {
    if (result.type === "set_password") {
      setStep({ name: "set_password" });
      return;
    }
    if (result.type === "waitlist") {
      onWaitlist(email);
      return;
    }
    void finishProductSignIn();
  }

  async function handleContinue() {
    if (!canContinue || loading) return;

    setError(null);
    setLoading(true);

    try {
      if (!isSupabaseConfigured) {
        setError("Invalid email or password.");
        setFailedAttempts((n) => n + 1);
        return;
      }

      const client = requireSupabase();
      const result = await continueWithEmailPassword(client, { email, password });

      if (result.type === "confirm_email") {
        setFailedAttempts(0);
        setStep({
          name: "otp",
          email: result.email,
          otpType: "signup",
          title: "Check your email",
          subtitle: "Enter the 6-digit code we sent to confirm your account.",
        });
        return;
      }

      if (result.type === "signed_in") {
        setFailedAttempts(0);
        await finishProductSignIn();
        return;
      }

      if (result.type === "waitlist") {
        setFailedAttempts(0);
        onWaitlist(email);
      }
    } catch (err) {
      setFailedAttempts((n) => n + 1);
      setError(authMessage(err as AuthError));
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    const trimmed = email.trim();
    if (!trimmed || loading) return;

    setError(null);

    if (!isSupabaseConfigured) {
      setError("Supabase is not configured.");
      return;
    }

    setLoading(true);
    try {
      const client = requireSupabase();
      await requestPasswordReset(client, trimmed);
      setStep({
        name: "otp",
        email: trimmed,
        otpType: "recovery",
        title: "Reset your password",
        subtitle: "Enter the 6-digit code we sent to your email.",
      });
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setLoading(false);
    }
  }

  if (step.name === "otp") {
    return (
      <OtpForm
        email={step.email}
        otpType={step.otpType}
        title={step.title}
        subtitle={step.subtitle}
        onVerified={handleOtpVerified}
        onBack={() => {
          setError(null);
          setStep({ name: "login" });
        }}
      />
    );
  }

  if (step.name === "set_password") {
    return (
      <SetPasswordForm
        onSuccess={() => {
          void finishProductSignIn();
        }}
        onWaitlist={onWaitlist}
      />
    );
  }

  if (step.name === "forgot") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center px-8">
          <div className="w-full max-w-[420px]">
            <header className="text-center">
              <h1 className="font-serif text-[2rem] font-normal leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
                Forgot password
              </h1>
              <p className="mt-3 text-sm text-[#767676]">
                We will email you a one-time code to reset your password.
              </p>
            </header>

            <form
              className="mt-8"
              onSubmit={(e) => {
                e.preventDefault();
                void handleForgotPassword();
              }}
            >
              <input
                id="email-request"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="Enter email address"
                aria-label="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />

              {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

              <GetStartedButton
                type="submit"
                disabled={!email.trim() || loading}
                className="mt-3 h-11 w-full pl-4 pr-3.5"
                showArrow={false}
                label={
                  <>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Send code
                  </>
                }
              />
            </form>

            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep({ name: "login" });
              }}
              className="mt-6 w-full text-center text-xs text-[#8a8a8a] transition hover:text-[#555555]"
            >
              Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-8">
        <div className="w-full max-w-[420px]">
          <header className="text-center">
            <h1 className="font-baskerville text-[2rem] font-normal leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
              Welcome to
              <br />
              Falcon
            </h1>
            <p className="mt-3 text-sm text-[#767676]">{AUTH.loginSubtitle}</p>
          </header>

          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="Enter email address"
            aria-label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`mt-8 ${inputClass}`}
          />

          <AnimatePresence initial={false}>
            {showPasswordField ? (
              <motion.div
                key="password-field"
                initial={{ height: 0, opacity: 0, marginTop: 0 }}
                animate={{ height: "auto", opacity: 1, marginTop: 12 }}
                exit={{ height: 0, opacity: 0, marginTop: 0 }}
                transition={{ duration: 0.28, ease: EASE }}
                className="overflow-hidden"
              >
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter password"
                  aria-label="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleContinue();
                  }}
                  className={inputClass}
                />
                <p className="mt-2 text-center text-[11px] leading-relaxed text-[#9a9a9a]">
                  New account? Use 6+ characters with an uppercase letter, a
                  lowercase letter and a number.
                </p>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

          <GetStartedButton
            type="button"
            disabled={!canContinue || loading}
            onClick={() => void handleContinue()}
            className="mt-3 h-11 w-full pl-4 pr-3.5"
            label={
              <>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Continue
              </>
            }
          />

          <div className="mt-4 flex flex-col items-center gap-2 text-xs">
            {showForgotPassword ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep({ name: "forgot" });
                }}
                className="text-[#767676] underline underline-offset-2 transition hover:text-[#1d1b1b]"
              >
                Forgot password?
              </button>
            ) : null}
          </div>
        </div>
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
