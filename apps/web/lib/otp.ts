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
 * Seconds the code screen waits before Resend can be pressed again. Matches
 * Supabase's per-email guard (one code a minute), so the button never asks
 * for an email Supabase would refuse.
 */
export const RESEND_COOLDOWN_SECONDS = 60;

/**
 * How long Resend stays off after Supabase's project-wide email limit
 * ("Email rate limit exceeded"). Every user shares that limit, so pressing
 * again sooner only uses up what others need to sign up.
 */
export const RATE_LIMIT_COOLDOWN_SECONDS = 180;

/** The wait Supabase names in its one-minute guard ("after 42 seconds"), if any. */
export function resendWaitSeconds(error: SendError): number | null {
  const match = /only request this after (\d+) second/i.exec(error?.message ?? "");
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, RESEND_COOLDOWN_SECONDS) : null;
}

function isEmailRateLimit(error: SendError): boolean {
  return error?.code === "over_email_send_rate_limit" || error?.status === 429 || /rate limit/i.test(error?.message ?? "");
}

/**
 * A failed code email: the readable message, plus `retryAfter` (seconds) when
 * Supabase refused because of a limit, so the code screen can keep Resend off
 * until then instead of sending more requests that are bound to fail.
 */
export class SendCodeError extends Error {
  readonly retryAfter: number | null;

  constructor(message: string, retryAfter: number | null) {
    super(message);
    this.name = "SendCodeError";
    this.retryAfter = retryAfter;
  }
}

export function sendCodeError(error: SendError): SendCodeError {
  let retryAfter: number | null = null;
  if (isResendCooldown(error)) retryAfter = resendWaitSeconds(error) ?? RESEND_COOLDOWN_SECONDS;
  else if (isEmailRateLimit(error)) retryAfter = RATE_LIMIT_COOLDOWN_SECONDS;
  return new SendCodeError(sendErrorMessage(error), retryAfter);
}

/** "0:42" for the Resend button's countdown. */
export function formatCooldown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * A readable reason for a failed code email. Supabase answers
 * "Error sending confirmation email" (and the like) when its mail provider
 * rejects the message, and a rate limit error when too many went out.
 */
export function sendErrorMessage(error: SendError): string {
  const message = error?.message ?? "";
  if (isResendCooldown(error)) return "A code was just sent. Wait a minute before asking for another.";
  if (isEmailRateLimit(error)) {
    return "Too many codes were requested. Please try again in a few minutes.";
  }
  if (/error sending/i.test(message)) {
    return "We couldn't send the verification email. Please try again in a few minutes.";
  }
  return message || "We couldn't send the verification email. Please try again.";
}
