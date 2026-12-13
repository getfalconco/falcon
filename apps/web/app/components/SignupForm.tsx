"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail, User } from "lucide-react";
import { signUpWithEmailPassword, type VerifyOtpResult } from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { PASSWORD_MAX, SIGNUP_PASSWORD_RULES, meetsSignupPasswordRules } from "@/lib/password-rules";
import { PasswordChecklist, PasswordField, SearchStyleField } from "./AuthFields";
import {
  AUTH_TEXT_LINK,
  AuthFormError,
  AuthFormFrame,
  AuthHeading,
  AuthSubmitButton,
  AuthSwitchLink,
  useAuthHref,
} from "./AuthFormParts";
import OtpForm from "./OtpForm";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Props = {
  onSuccess: () => void;
  onWaitlist: (email?: string) => void;
};

/**
 * /sign-up: names, email and a password that meets the checklist, then the
 * emailed code. No sign-in attempt first; /sign-in is its own page.
 */
export default function SignupForm({ onSuccess, onWaitlist }: Props) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Supabase says the email is taken: a neutral pointer to /login, nothing more.
  const [exists, setExists] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);
  const loginHref = useAuthHref("/sign-in");

  const emailValid = EMAIL_RE.test(email.trim());
  const namesFilled = Boolean(firstName.trim() && lastName.trim());
  const passwordOk = meetsSignupPasswordRules(password);
  const canSubmit = namesFilled && emailValid && passwordOk;
  // Only said once the names are the one thing missing, not on an empty form.
  const namesMissing = !namesFilled && emailValid && passwordOk;
  const tooLong = password.length > PASSWORD_MAX;

  async function handleSubmit() {
    if (!canSubmit || loading) return;
    setError(null);
    setExists(false);

    if (!isSupabaseConfigured) {
      setError("Sign up is not available right now.");
      return;
    }

    setLoading(true);
    try {
      const result = await signUpWithEmailPassword(requireSupabase(), {
        email,
        password,
        fullName: `${firstName.trim()} ${lastName.trim()}`,
      });
      if (result.type === "account_exists" || result.type === "invalid_credentials") {
        setExists(true);
      } else if (result.type === "confirm_email") {
        setConfirmEmail(result.email);
      } else if (result.type === "waitlist") {
        onWaitlist(email);
      } else {
        onSuccess();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleOtpVerified(result: VerifyOtpResult) {
    if (result.type === "waitlist") onWaitlist(email);
    else onSuccess();
  }

  if (confirmEmail) {
    return (
      <OtpForm
        email={confirmEmail}
        otpType="signup"
        title="Check your email"
        subtitle="Enter the 6-digit code we sent to confirm your account."
        onVerified={handleOtpVerified}
        onBack={() => setConfirmEmail(null)}
      />
    );
  }

  return (
    <AuthFormFrame>
      <AuthHeading>Create Account</AuthHeading>

      <form
        className="mt-8"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
      >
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
          <p id="name-needed" className="mt-1.5 text-xs text-red-600">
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
              setExists(false);
            }}
          />
        </div>

        <div className="mt-3">
          <PasswordField
            id="password"
            name="password"
            autoComplete="new-password"
            placeholder="Choose a password"
            aria-label="Password"
            aria-describedby="password-rules"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <div id="password-rules" className="pt-2">
          <PasswordChecklist rules={SIGNUP_PASSWORD_RULES} password={password} />
          {tooLong ? <p className="mt-1 text-xs text-red-600">Use {PASSWORD_MAX} characters or fewer.</p> : null}
        </div>

        {exists ? (
          <p role="status" className="mt-3 text-center text-xs text-[#8a8a8a]">
            If you already have an account,{" "}
            <Link href={loginHref} className={AUTH_TEXT_LINK}>
              log in instead
            </Link>
            .
          </p>
        ) : null}

        {error ? <AuthFormError>{error}</AuthFormError> : null}

        <AuthSubmitButton loading={loading} disabled={!canSubmit}>
          Create account
        </AuthSubmitButton>
      </form>

      <AuthSwitchLink prompt="Already have an account?" label="Log in" to="/sign-in" />
    </AuthFormFrame>
  );
}
