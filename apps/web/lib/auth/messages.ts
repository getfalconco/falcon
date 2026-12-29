/** What the sign-in pages say when something fails. No text tells whether an email address has an account. */

export const MIN_PASSWORD = 8;
/** What the password hash can take. */
const MAX_PASSWORD_BYTES = 72;

export const MESSAGES = {
  wrong: "Wrong email or password.",
  unconfirmed: "Confirm your email first.",
  code: "Wrong or expired code. Check it, or ask for a new one.",
  codeMissing: "Enter the 6-digit code from the email.",
  tooMany: "Too many tries. Wait a few minutes and try again.",
  offline: "No connection. Check your internet and try again.",
  unavailable: "We could not reach the sign-in service. Try again in a moment.",
  email: "Enter a valid email address.",
  emailNotSent: "We could not send the email. Try again later.",
  closed: "New accounts are closed right now.",
  noAccount: "We could not create an account with these details. If you already have one, sign in.",
  passwordMissing: "Enter your password.",
  passwordShort: `Use at least ${MIN_PASSWORD} characters.`,
  passwordLong: "Use a shorter password, 72 characters at most.",
  passwordWeak: "Use an uppercase letter, a lowercase letter and a number.",
  passwordLeaked: "This password is known from a data leak. Choose another one.",
  passwordSame: "This is already your password. Choose another one.",
  passwordWrong: "Wrong password.",
  ticks: "Tick both boxes to go on.",
  notKept: "We could not save this. Try again in a moment.",
  deleteWord: "Type DELETE to go on.",
  notDeleted: "We could not delete your account. Nothing was deleted. Try again in a moment.",
  expired: "This link has expired or was already used.",
  other: "Something went wrong on our side. Try again later.",
} as const;

export type Problem = keyof typeof MESSAGES;

/** The parts of a Supabase Auth error that count here. */
export type AuthFailure = { name?: string; code?: string; status?: number; message?: string; reasons?: string[] };

/** The service did not answer, or not properly: nothing is known about the user. */
export const isOutage = ({ name, status, code }: AuthFailure) =>
  name === "AuthRetryableFetchError" || name === "AuthUnknownError" || status === 0 || status === 429 || (status !== undefined && status >= 500) || code === "request_timeout";

/** One email a minute to an address: the one before it is still good. */
export const isJustSent = ({ message }: AuthFailure) => /only request this after/i.test(message ?? "");

/** Wrong, expired, used, or for an address without an account: the service does not tell which, and neither do we. */
export function codeProblem(error: AuthFailure): Problem {
  const problem = problemOf(error);
  return problem === "expired" || (problem === "other" && !isOutage(error)) ? "code" : problem;
}

export function problemOf(error: AuthFailure): Problem {
  switch (error.code) {
    case "invalid_credentials":
    case "user_not_found":
      return "wrong";
    case "email_not_confirmed":
      return "unconfirmed";
    case "over_request_rate_limit":
      return "tooMany";
    case "over_email_send_rate_limit":
    case "email_address_not_authorized":
      return "emailNotSent";
    case "email_address_invalid":
      return "email";
    case "signup_disabled":
    case "email_provider_disabled":
      return "closed";
    case "user_already_exists":
    case "email_exists":
      return "noAccount";
    case "weak_password":
      return error.reasons?.includes("pwned") ? "passwordLeaked" : error.reasons?.includes("characters") ? "passwordWeak" : "passwordShort";
    case "same_password":
      return "passwordSame";
    case "otp_expired":
    case "session_not_found":
    case "session_expired":
    case "reauthentication_needed":
      return "expired";
  }
  if (error.name === "AuthSessionMissingError") return "expired";
  if (error.status === 429) return "tooMany";
  if (error.name === "AuthRetryableFetchError") return "unavailable";
  return "other";
}

/** Trimmed, or null when it cannot be an address. The service checks the rest. */
export function readEmail(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** As long as the codes in our emails: Supabase's "Email OTP length", and the boxes in the templates. */
export const CODE_LENGTH = 6;

/** What was typed or pasted, like "482 915", cut to its digits. */
export const codeDigits = (value: unknown) => (typeof value === "string" ? value.replace(/\D/g, "").slice(0, CODE_LENGTH) : "");

/** What the service asks of a new password as well. Asked here first when it would only refuse those that may have an account. */
export const isMixed = (password: string) => /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);

/** For a new password. An old account may have a shorter one, so signing in does not ask for this. */
export function passwordProblem(password: unknown): Problem | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return "passwordShort";
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES ? "passwordLong" : null;
}
