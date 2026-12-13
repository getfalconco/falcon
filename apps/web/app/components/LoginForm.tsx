"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { Loader2, Mail } from "lucide-react";
import type { AuthError, EmailOtpType } from "@supabase/supabase-js";
import { EASE } from "@meridian/ui";
import {
  continueWithEmailPassword,
  lookupEmailExists,
  requestPasswordReset,
  type VerifyOtpResult,
} from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { AUTH } from "@/lib/marketing-copy";
import { PASSWORD_MAX, SIGNUP_PASSWORD_RULES, meetsSignupPasswordRules } from "@/lib/password-rules";
import {
  FloatingField,
  InfoTip,
  LockedEmailField,
  PasswordChecklist,
  PasswordField,
} from "./AuthFields";
import {
  ICON_STROKE,
  SEARCH_FIELD_LG,
  SEARCH_FIELD_ICON,
  SEARCH_FIELD_INPUT,
} from "@/components/ui/field-styles";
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

/**
 * The email-first step decides the layout: a new email gets names, a password
 * and its checklist; an existing account gets a plain password field.
 */
type Stage = "email" | "signup" | "signin";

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
  const [stage, setStage] = useState<Stage>("email");
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  // Dev only: ?preview=signup or ?preview=signin skips the account lookup so
  // both layouts can be checked without a real account or a real sign-up.
  const searchParams = useSearchParams();
  const devPreview =
    process.env.NODE_ENV === "development" ? searchParams.get("preview") : null;

  const emailValid = EMAIL_RE.test(email.trim());
  const canContinue =
    stage === "signup"
      ? firstName.trim().length > 0 && lastName.trim().length > 0 && meetsSignupPasswordRules(password)
      : password.length > 0;
  const showForgotPassword = failedAttempts >= FAILED_ATTEMPTS_BEFORE_FORGOT;

  async function handleEmailContinue(e: FormEvent) {
    e.preventDefault();
    if (!emailValid || loading) return;
    setError(null);
    if (devPreview === "signup" || devPreview === "signin") {
      setStage(devPreview);
      return;
    }
    setLoading(true);
    try {
      // A failed lookup falls back to the plain password field, which still
      // signs a new email up (without names), as the form always has.
      const exists = isSupabaseConfigured ? await lookupEmailExists(email) : true;
      setStage(exists === false ? "signup" : "signin");
    } finally {
      setLoading(false);
    }
  }

  function changeEmail() {
    setError(null);
    setPassword("");
    setFailedAttempts(0);
    setStage("email");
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
      const fullName =
        stage === "signup" ? `${firstName.trim()} ${lastName.trim()}` : undefined;
      const result = await continueWithEmailPassword(client, { email, password, fullName });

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

  const subtitle =
    stage === "signup"
      ? "Add your name and choose a password."
      : stage === "signin"
        ? "Enter your password to log in."
        : AUTH.loginSubtitle;
  const tooLong = stage === "signup" && password.length > PASSWORD_MAX;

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

          {stage === "email" ? (
            <form className="mt-8" onSubmit={handleEmailContinue} noValidate>
              {/* The workspace sidebar's Search field (components/ui/field-styles), with a mail icon. */}
              <label className={SEARCH_FIELD_LG}>
                <Mail width={18} height={18} strokeWidth={ICON_STROKE} className={SEARCH_FIELD_ICON} aria-hidden />
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  spellCheck={false}
                  placeholder="Enter email address"
                  aria-label="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={SEARCH_FIELD_INPUT}
                />
              </label>

              {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

              <GetStartedButton
                type="submit"
                disabled={!emailValid || loading}
                className="mt-3 h-11 w-full pl-4 pr-3.5"
                label={
                  <>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Continue
                  </>
                }
              />
            </form>
          ) : (
            <motion.form
              key={stage}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: EASE }}
              className="mt-8"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void handleContinue();
              }}
            >
              {/* Lets password managers pair the password with this email. */}
              <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
              <LockedEmailField email={email.trim()} onChange={changeEmail} />

              {stage === "signup" ? (
                <div className="mt-4 grid grid-cols-2 gap-4">
                  <FloatingField
                    id="first-name"
                    name="given-name"
                    autoComplete="given-name"
                    autoFocus
                    required
                    label="First name"
                    maxLength={100}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    adornment={<InfoTip text="Shown on your account" />}
                  />
                  <FloatingField
                    id="last-name"
                    name="family-name"
                    autoComplete="family-name"
                    required
                    label="Last name"
                    maxLength={100}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    adornment={<InfoTip text="Shown on your account" />}
                  />
                </div>
              ) : null}

              <PasswordField
                id="password"
                name="password"
                autoComplete={stage === "signup" ? "new-password" : "current-password"}
                autoFocus={stage === "signin"}
                required={stage === "signup"}
                label={stage === "signup" ? "Choose a password" : "Password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-4"
              />

              {stage === "signup" ? (
                <PasswordChecklist rules={SIGNUP_PASSWORD_RULES} password={password} />
              ) : null}
              {tooLong ? (
                <p className="mt-1 text-xs text-red-600">Use {PASSWORD_MAX} characters or fewer.</p>
              ) : null}

              {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

              <GetStartedButton
                type="submit"
                disabled={!canContinue || loading}
                className="mt-5 h-12 w-full pl-4 pr-3.5"
                label={
                  <>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    {stage === "signup" ? "Create account" : "Log in"}
                  </>
                }
              />

              {showForgotPassword ? (
                <div className="mt-4 flex flex-col items-center gap-2 text-xs">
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
                </div>
              ) : null}
            </motion.form>
          )}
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
