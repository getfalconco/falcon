"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Loader2, Mail } from "lucide-react";
import type { AuthError, EmailOtpType } from "@supabase/supabase-js";
import { EASE } from "@meridian/ui";
import {
  continueWithEmailPassword,
  requestPasswordReset,
  type VerifyOtpResult,
} from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { PasswordField, SearchStyleField } from "./AuthFields";
import { AUTH_TEXT_LINK, AuthFormError, AuthFormFrame, AuthHeading, AuthSubmitButton, AuthSwitchLink } from "./AuthFormParts";
import GetStartedButton from "./GetStartedButton";
import OtpForm from "./OtpForm";
import SetPasswordForm from "./SetPasswordForm";

/** Wrong password, or no account for the email: one answer for both. */
const WRONG_CREDENTIALS = "Incorrect email or password.";

const inputClass =
  "w-full rounded-lg border border-black/10 bg-transparent px-4 py-3 text-sm text-[#1d1b1b] outline-none transition placeholder:text-[#9a9a9a] focus:border-black/30";

type Step =
  | { name: "login" }
  | { name: "otp"; email: string; otpType: EmailOtpType; title: string; subtitle: string }
  | { name: "set_password" }
  | { name: "forgot" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  // Email first; Continue only opens the password step (it never asks whether
  // the email has an account), then the email is locked until "Use a different email".
  const [atPassword, setAtPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reducedMotion = useReducedMotion() ?? false;
  const emailValid = EMAIL_RE.test(email.trim());
  const canSubmit = atPassword ? emailValid && password.length > 0 : emailValid;

  function changeEmail() {
    setAtPassword(false);
    setPassword("");
    setError(null);
    requestAnimationFrame(() => document.getElementById("email")?.focus());
  }

  function openForgot() {
    setError(null);
    setStep({ name: "forgot" });
  }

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

  async function handleSubmit() {
    if (!canSubmit || loading) return;
    setError(null);

    if (!atPassword) {
      setAtPassword(true);
      return;
    }

    setLoading(true);
    try {
      if (!isSupabaseConfigured) {
        setError(WRONG_CREDENTIALS);
        return;
      }

      const result = await continueWithEmailPassword(requireSupabase(), { email, password, signInOnly: true });

      if (result.type === "invalid_credentials") {
        setError(WRONG_CREDENTIALS);
        return;
      }

      if (result.type === "confirm_email") {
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
        finishProductSignIn();
        return;
      }

      if (result.type === "waitlist") onWaitlist(email);
    } catch (err) {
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

  const reveal = {
    initial: { height: 0, opacity: 0 },
    animate: { height: "auto", opacity: 1 },
    exit: { height: 0, opacity: 0 },
    transition: { duration: reducedMotion ? 0 : 0.28, ease: EASE },
  };

  return (
    <AuthFormFrame>
      <AuthHeading align="left">Welcome Back!</AuthHeading>

      <form
        className="mt-8"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
      >
        <SearchStyleField
          icon={Mail}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          autoFocus
          placeholder="Enter email address"
          aria-label="Email address"
          locked={atPassword}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />

        <AnimatePresence initial={false}>
          {atPassword ? (
            <motion.div key="password" {...reveal} className="-mx-1 overflow-hidden px-1">
              {/* The clipped box reaches 4px past the field each side so its focus ring shows. */}
              <div className="pt-3">
                <PasswordField
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  autoFocus
                  placeholder="Enter password"
                  aria-label="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <div className="mt-3 flex items-center justify-between text-xs">
                  <button type="button" onClick={changeEmail} className={AUTH_TEXT_LINK}>
                    Use a different email
                  </button>
                  <button type="button" onClick={openForgot} className={AUTH_TEXT_LINK}>
                    Reset password
                  </button>
                </div>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {error ? <AuthFormError>{error}</AuthFormError> : null}

        <AuthSubmitButton loading={loading} disabled={!canSubmit}>
          {atPassword ? "Sign in to Falcon" : "Continue"}
        </AuthSubmitButton>
      </form>

      <AuthSwitchLink prompt="New to Falcon?" label="Create an account" to="/sign-up" />
    </AuthFormFrame>
  );
}
