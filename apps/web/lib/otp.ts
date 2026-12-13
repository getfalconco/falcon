import type { EmailOtpType } from "@supabase/supabase-js";

/** Digits in the emailed code (Supabase "Email OTP length"; the templates show 6 boxes). */
export const OTP_LENGTH = 6;

/** The code as typed or pasted ("482 915", "482-915", "Code: 482915") cut to its digits. */
export function normalizeOtpCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

/**
 * The OTP types to verify a code with, in order. A signup confirmation is
 * tried as "signup" then "email" (Supabase accepts either for that code);
 * recovery and email change codes only verify as their own type.
 */
export function otpTypesToTry(type: EmailOtpType): EmailOtpType[] {
  if (type === "recovery" || type === "email_change") return [type];
  return [type, "signup", "email"].filter((t, i, all) => all.indexOf(t) === i) as EmailOtpType[];
}

type SendError = { message?: string; code?: string; status?: number } | null | undefined;

/**
 * Supabase refused a resend because one went out under a minute ago
 * ("For security purposes, you can only request this after 42 seconds").
 * The earlier code is still valid, so the code step can open anyway.
 */
export function isResendCooldown(error: SendError): boolean {
  return /only request this after/i.test(error?.message ?? "");
}

/**
 * A readable reason for a failed code email. Supabase answers
 * "Error sending confirmation email" (and the like) when its mail provider
 * rejects the message, and a rate limit error when too many went out.
 */
export function sendErrorMessage(error: SendError): string {
  const message = error?.message ?? "";
  if (isResendCooldown(error)) return "A code was just sent. Wait a minute before asking for another.";
  if (error?.code === "over_email_send_rate_limit" || error?.status === 429 || /rate limit/i.test(message)) {
    return "Too many codes were requested. Please try again in a few minutes.";
  }
  if (/error sending/i.test(message)) {
    return "We couldn't send the verification email. Please try again in a few minutes.";
  }
  return message || "We couldn't send the verification email. Please try again.";
}
