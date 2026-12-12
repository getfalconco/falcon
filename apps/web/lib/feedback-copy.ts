/**
 * The feedback form's shared constants, safe for the client bundle (no zod).
 * lib/feedback.ts holds the server side and re-exports these.
 */

export const FEEDBACK_CATEGORIES = ["bug", "idea", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const MESSAGE_MIN = 5;
export const MESSAGE_MAX = 2000;
/** What the form shows and sends as the app version. Bump with releases. */
export const APP_VERSION = "web 0.1.0";
export const FEEDBACK_UNAVAILABLE = "Feedback isn't available yet.";
