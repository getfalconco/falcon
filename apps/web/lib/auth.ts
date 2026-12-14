import type { EmailOtpType, Session, SupabaseClient, User } from "@supabase/supabase-js";
import { isResendCooldown, normalizeOtpCode, otpTypesToTry, sendErrorMessage } from "./otp";

type ContinueParams = {
  email: string;
  password: string;
  /** "First Last" from the new-account fields; saved as user_metadata.full_name. */
  fullName?: string;
  /**
   * Stop after the password sign-in: wrong credentials answer
   * `invalid_credentials` instead of signing the email up. The login form
   * then shows the new-account fields and calls again without it.
   */
  signInOnly?: boolean;
};

export type ContinueResult =
  | { type: "signed_in"; session: Session }
  | { type: "confirm_email"; email: string }
  | { type: "invalid_credentials" };

export type VerifyOtpResult =
  | { type: "signed_in"; session: Session }
  | { type: "set_password"; session: Session };

/**
 * A signed-in user whose email is confirmed: the only gate on the app and its
 * APIs. Every account that signed up and entered the emailed code passes.
 */
export function isVerified(user: User | null | undefined): boolean {
  return Boolean(user?.email_confirmed_at);
}

function isEmailNotConfirmed(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "email_not_confirmed") return true;
  const msg = (error.message ?? "").toLowerCase();
  return msg.includes("email not confirmed") || msg.includes("not confirmed");
}

/** Existing account → sign in. First-time email → sign up; may require OTP confirm. */
export async function continueWithEmailPassword(
  client: SupabaseClient,
  { email, password, fullName, signInOnly = false }: ContinueParams,
): Promise<ContinueResult> {
  const trimmedEmail = email.trim();
  const name = fullName?.trim() || undefined;

  const { data: signInData, error: signInError } = await client.auth.signInWithPassword({
    email: trimmedEmail,
    password,
  });

  if (!signInError && signInData.session) {
    return { type: "signed_in", session: signInData.session };
  }

  // Right password, unconfirmed email: the owner proves the address with the
  // emailed code (the OTP step). Nothing confirms an email without that.
  if (signInError && isEmailNotConfirmed(signInError)) {
    // resend() reports failure in `error` instead of throwing: without this
    // check a failed send still opened the code step for an email that never came.
    const { error: resendError } = await client.auth.resend({ type: "signup", email: trimmedEmail });
    if (resendError && !isResendCooldown(resendError)) throw new Error(sendErrorMessage(resendError));
    return { type: "confirm_email", email: trimmedEmail };
  }

  if (signInOnly) {
    if (signInError?.code === "invalid_credentials" || /invalid login credentials/i.test(signInError?.message ?? "")) {
      return { type: "invalid_credentials" };
    }
    throw signInError ?? new Error("Something went wrong. Please try again.");
  }

  const created = await signUpNewAccount(client, trimmedEmail, password, name);
  // The email already has an account: stay vague about which half is wrong.
  if (created.type === "account_exists") throw new Error("Invalid email or password.");
  return created;
}

type SignUpParams = { email: string; password: string; fullName?: string };

export type SignUpResult = ContinueResult | { type: "account_exists" };

/**
 * /sign-up: create the account straight away, no sign-in attempt first.
 * `account_exists` when Supabase says the email is taken; with email
 * confirmation on (this project) that is the empty-identities user it answers
 * instead of an error, so the form says no more than the API already does.
 */
export async function signUpWithEmailPassword(
  client: SupabaseClient,
  { email, password, fullName }: SignUpParams,
): Promise<SignUpResult> {
  return signUpNewAccount(client, email.trim(), password, fullName?.trim() || undefined);
}

async function signUpNewAccount(
  client: SupabaseClient,
  trimmedEmail: string,
  password: string,
  name: string | undefined,
): Promise<SignUpResult> {
  const { data: signUpData, error: signUpError } = await client.auth.signUp({
    email: trimmedEmail,
    password,
    options: {
      ...(name ? { data: { full_name: name } } : {}),
    },
  });

  if (signUpError) {
    const message = signUpError.message.toLowerCase();

    // The email already has an account (projects without email confirmation answer this).
    if (
      signUpError.code === "user_already_exists" ||
      message.includes("already registered") ||
      message.includes("already been registered")
    ) {
      return { type: "account_exists" };
    }

    // Supabase couldn't send the confirmation email (mail provider down or
    // rate-limited) and rolled the signup back: nothing was created.
    if (message.includes("sending") && message.includes("email")) {
      throw new Error("We couldn't create your account. Please try again in a moment.");
    }

    // Password rejected by the project's password policy: say so plainly
    // instead of blaming the email/password pair. The form only asks for
    // 12+ characters (lib/password-rules), so no case or digit rule here.
    if (signUpError.code === "weak_password" || message.includes("password should")) {
      throw new Error("This password was not accepted. Please choose a different one.");
    }

    // Anything else (invalid email format, signups disabled, rate limits…):
    // surface the real reason rather than a misleading credentials error.
    throw signUpError;
  }

  // Supabase returns a fake user with empty identities when the email already exists
  // (account enumeration protection). Do NOT send that user into the OTP loop.
  if (signUpData.user && (signUpData.user.identities?.length ?? 0) === 0) {
    return { type: "account_exists" };
  }

  if (signUpData.session) {
    return { type: "signed_in", session: signUpData.session };
  }

  return { type: "confirm_email", email: trimmedEmail };
}

export async function requestEmailOtp(client: SupabaseClient, email: string): Promise<void> {
  const { error } = await client.auth.signInWithOtp({
    email: email.trim(),
    options: { shouldCreateUser: false },
  });
  if (error) throw new Error(sendErrorMessage(error));
}

export async function requestPasswordReset(client: SupabaseClient, email: string): Promise<void> {
  const { error } = await client.auth.resetPasswordForEmail(email.trim());
  if (error) throw new Error(sendErrorMessage(error));
}

export async function resendSignupOtp(client: SupabaseClient, email: string): Promise<void> {
  const { error } = await client.auth.resend({
    type: "signup",
    email: email.trim(),
  });
  if (error) throw new Error(sendErrorMessage(error));
}

/**
 * Verifies an emailed code, trying the plausible OTP types in turn, and
 * returns the session it creates. Verifying a signup or email code is what
 * confirms the address. Does not decide where the user goes next.
 */
export async function verifyEmailCode(
  client: SupabaseClient,
  { email, token, type }: { email: string; token: string; type: EmailOtpType },
): Promise<{ session: Session; user: User | null; recovery: boolean }> {
  const trimmedEmail = email.trim();
  const code = normalizeOtpCode(token);

  let lastError: unknown = null;

  for (const tryType of otpTypesToTry(type)) {
    const result = await client.auth.verifyOtp({
      email: trimmedEmail,
      token: code,
      type: tryType,
    });
    if (!result.error && result.data.session) {
      return {
        session: result.data.session,
        user: result.data.user,
        recovery: tryType === "recovery",
      };
    }
    lastError = result.error;
  }

  const message =
    lastError instanceof Error ? lastError.message.toLowerCase() : String(lastError ?? "");
  if (message.includes("token") && (message.includes("expired") || message.includes("invalid"))) {
    throw new Error("Provided verification code is invalid");
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error("Verification succeeded but no session was created.");
}

export async function verifyEmailOtp(
  client: SupabaseClient,
  { email, token, type }: { email: string; token: string; type: EmailOtpType },
): Promise<VerifyOtpResult> {
  const verified = await verifyEmailCode(client, { email, token, type });
  if (verified.recovery) return { type: "set_password", session: verified.session };
  return { type: "signed_in", session: verified.session };
}

export async function updatePassword(client: SupabaseClient, password: string): Promise<void> {
  const { error } = await client.auth.updateUser({ password });
  if (error) throw error;
}

export async function requestEmailChange(client: SupabaseClient, newEmail: string): Promise<void> {
  const { error } = await client.auth.updateUser({ email: newEmail.trim() });
  if (error) throw error;
}

export async function resendOtpForType(
  client: SupabaseClient,
  {
    email,
    type,
    newEmail,
  }: {
    email: string;
    type: EmailOtpType;
    newEmail?: string;
  },
): Promise<void> {
  switch (type) {
    case "signup": {
      await resendSignupOtp(client, email);
      return;
    }
    case "invite":
      throw new Error("Ask your admin to resend the invitation.");
    case "email":
    case "magiclink":
      await requestEmailOtp(client, email);
      return;
    case "recovery":
      await requestPasswordReset(client, email);
      return;
    case "email_change":
      await requestEmailChange(client, newEmail ?? email);
      return;
    default:
      throw new Error("Unsupported OTP type for resend.");
  }
}
