/**
 * The feedback form's shared constants, safe for the client bundle (no zod).
 * lib/feedback.ts holds the server side and re-exports these.
 */

export const FEEDBACK_CATEGORIES = ["bug", "idea", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const MESSAGE_MIN = 5;
export const MESSAGE_MAX = 2000;
/** The app version the form sends (not shown to the user). Bump with releases. */
export const APP_VERSION = "web 0.1.0";
export const FEEDBACK_UNAVAILABLE = "Feedback isn't available yet.";

/** Attachments: at most this many files... */
export const MAX_FILES = 4;
/**
 * ...and this many bytes together (4.5 MB). Netlify's synchronous functions
 * take a request body of about 6 MB, and Discord takes about 10 MB per
 * message on an unboosted server; 4.5 MB keeps the multipart request under
 * both with room for the form fields.
 */
export const MAX_TOTAL_BYTES = 4_500_000;
export const MAX_TOTAL_LABEL = "4.5 MB";
/** The accepted types and the extension each is sent to Discord with. */
export const ATTACH_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
} as const;
export type AttachType = keyof typeof ATTACH_TYPES;
export const isAttachType = (t: string): t is AttachType => Object.prototype.hasOwnProperty.call(ATTACH_TYPES, t);
export const VIDEO_TOO_LARGE = `Video is too large (max ${MAX_TOTAL_LABEL}). Try a shorter clip.`;
export const FILES_TOO_LARGE = `Attachments are too large together (max ${MAX_TOTAL_LABEL}).`;
export const TOO_MANY_FILES = `You can attach up to ${MAX_FILES} files.`;
export const WRONG_TYPE = "Attach images (PNG, JPG, WebP, GIF) or videos (MP4, MOV, WebM).";
