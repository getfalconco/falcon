"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, Mail, User } from "lucide-react";
import type { AuthError, EmailOtpType } from "@supabase/supabase-js";
import { EASE } from "@meridian/ui";
import {
  continueWithEmailPassword,
  requestPasswordReset,
  type VerifyOtpResult,
} from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { AUTH } from "@/lib/marketing-copy";
import { PASSWORD_MAX, SIGNUP_PASSWORD_RULES, meetsSignupPasswordRules } from "@/lib/password-rules";
import { PasswordChecklist, PasswordField, SearchStyleField } from "./AuthFields";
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
  // Email and password first. When the password sign-in says the credentials
  // are wrong, the new-account fields open under them (`creating`).
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const emailValid = EMAIL_RE.test(email.trim());
  // Signing in needs only email and password; creating an account also needs the names.
  const namesMissing = creating && (!firstName.trim() || !lastName.trim());
  const canContinue = creating
    ? emailValid && !namesMissing && meetsSignupPasswordRules(password)
    : emailValid && password.length > 0;
  const showForgotPassword = !creating && failedAttempts >= FAILED_ATTEMPTS_BEFORE_FORGOT;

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
      const result = creating
        ? await continueWithEmailPassword(client, {
            email,
            password,
            fullName: `${firstName.trim()} ${lastName.trim()}`,
          })
        : await continueWithEmailPassword(client, { email, password, signInOnly: true });

      if (result.type === "invalid_credentials") {
        setCreating(true);
        return;
      }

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

  const subtitle = creating ? "New to Falcon? Choose a password to create your account." : AUTH.loginSubtitle;
  const tooLong = creating && password.length > PASSWORD_MAX;
  const reveal = {
    initial: { height: 0, opacity: 0 },
    animate: { height: "auto", opacity: 1 },
    exit: { height: 0, opacity: 0 },
    transition: { duration: 0.28, ease: EASE },
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* py-16 keeps the form clear of the corner logo on short screens; it is
          symmetric, so the centring does not move. */}
      <div className="flex flex-1 flex-col items-center justify-center px-8 py-16">
        <div className="w-full max-w-[460px]">
          <header className="text-center">
            <h1 className="whitespace-nowrap font-baskerville text-[2rem] font-medium leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
              Create Account
            </h1>
            <p className="mt-3 text-sm text-[#767676]">{subtitle}</p>
          </header>

          <form
            className="mt-8"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleContinue();
            }}
          >
            {/* Not needed to sign in: only an account being created uses them. */}
            <div className="grid grid-cols-2 gap-3">
              <SearchStyleField
                icon={User}
                id="first-name"
                name="given-name"
                autoComplete="given-name"
                autoFocus
                maxLength={100}
                placeholder="Name"
                aria-label="Name"
                aria-describedby={namesMissing ? "name-needed" : undefined}
                invalid={namesMissing}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
              <SearchStyleField
                icon={User}
                id="last-name"
                name="family-name"
                autoComplete="family-name"
                maxLength={100}
                placeholder="Surname"
                aria-label="Surname"
                aria-describedby={namesMissing ? "name-needed" : undefined}
                invalid={namesMissing}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
            {namesMissing ? (
              <p id="name-needed" role="alert" className="mt-1.5 text-xs text-red-600">
                Enter your name to create an account
              </p>
            ) : null}

            <div className="mt-3">
              <SearchStyleField
                icon={Mail}
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="Enter email address"
                aria-label="Email address"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  // A different email may well have an account: sign in first again.
                  if (creating) setCreating(false);
                }}
              />
            </div>

            <div className="mt-3">
              <PasswordField
                id="password"
                name="password"
                autoComplete={creating ? "new-password" : "current-password"}
                placeholder={creating ? "Choose a password *" : "Enter password"}
                aria-label="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <AnimatePresence initial={false}>
              {creating ? (
                <motion.div key="create" {...reveal} className="overflow-hidden">
                  <div className="pt-2">
                    <PasswordChecklist rules={SIGNUP_PASSWORD_RULES} password={password} />
                    {tooLong ? (
                      <p className="mt-1 text-xs text-red-600">Use {PASSWORD_MAX} characters or fewer.</p>
                    ) : null}
                  </div>
                  <p className="mt-3 text-xs text-[#8a8a8a]">
                    Already have an account? Check your password or{" "}
                    <button
                      type="button"
                      onClick={openForgot}
                      className="text-[#767676] underline underline-offset-2 transition hover:text-[#1d1b1b]"
                    >
                      reset it
                    </button>
                    .
                  </p>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

            <GetStartedButton
              type="submit"
              disabled={!canContinue || loading}
              className="mt-4 h-11 w-full pl-4 pr-3.5"
              label={
                <>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {creating ? "Create account" : "Continue"}
                </>
              }
            />

            {showForgotPassword ? (
              <div className="mt-4 flex flex-col items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={openForgot}
                  className="text-[#767676] underline underline-offset-2 transition hover:text-[#1d1b1b]"
                >
                  Forgot password?
                </button>
              </div>
            ) : null}
          </form>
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
