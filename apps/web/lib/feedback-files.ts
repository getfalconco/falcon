import { ATTACH_TYPES, FILES_TOO_LARGE, MAX_FILES, MAX_TOTAL_BYTES, TOO_MANY_FILES, WRONG_TYPE, type AttachType } from "./feedback-copy";

/**
 * Server-side checks for feedback attachments: the type comes from the file's
 * first bytes (never the name or the browser's claim) and must be one of
 * ATTACH_TYPES; count and total size are capped; JPEG and PNG lose their
 * metadata (EXIF, GPS, XMP, IPTC, text chunks) before they go to Discord.
 * WebP, GIF and video metadata is passed through as is (the form re-encodes
 * large photos to WebP or JPEG in the browser, which drops EXIF too).
 */

const ascii = (b: Uint8Array, at: number, text: string) => {
  if (b.length < at + text.length) return false;
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false;
  return true;
};

/** The file's type by its magic bytes, or null when it is not an accepted type. */
export function sniffType(b: Uint8Array): AttachType | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG\r\n\x1a\n")) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "image/gif";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  if (ascii(b, 4, "ftyp")) return ascii(b, 8, "qt  ") ? "video/quicktime" : "video/mp4";
  // Older QuickTime files start with one of these atoms instead of ftyp.
  if (ascii(b, 4, "moov") || ascii(b, 4, "mdat") || ascii(b, 4, "wide") || ascii(b, 4, "free")) return "video/quicktime";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    // EBML: WebM says so in its DocType near the start (Matroska says "matroska" and is not accepted).
    const head = b.subarray(0, Math.min(b.length, 64));
    for (let i = 0; i + 4 <= head.length; i++) if (ascii(head, i, "webm")) return "video/webm";
  }
  return null;
}

/**
 * A JPEG without its APP1 (EXIF, GPS, XMP) and APP13 (IPTC) segments; the
 * image data is untouched. Anything it cannot walk comes back unchanged.
 */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return b;
    const m = b[i + 1]!;
    if (m === 0xff) {
      i += 1;
      continue;
    }
    if (m === 0xda) {
      parts.push(b.subarray(i));
      return concat(parts);
    }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      parts.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2 || i + 2 + len > b.length) return b;
    if (m !== 0xe1 && m !== 0xed) parts.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return b;
}

const PNG_DROP = new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);

/** A PNG without its eXIf and text chunks. Anything it cannot walk comes back unchanged. */
export function stripPngMetadata(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
    const end = i + 12 + len;
    if (end > b.length) return b;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") return concat(parts);
  }
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export type CheckedFile = { type: AttachType; filename: string; data: Uint8Array };
export type FilesCheck = { ok: true; files: CheckedFile[] } | { ok: false; status: 400 | 413; code: "invalid_file" | "too_large"; error: string };

/** Count, total size and type of each file; returns them renamed (feedback-1.png, ...) and stripped. */
export function checkFiles(files: readonly Uint8Array[]): FilesCheck {
  if (files.length > MAX_FILES) return { ok: false, status: 400, code: "invalid_file", error: TOO_MANY_FILES };
  if (files.reduce((n, f) => n + f.length, 0) > MAX_TOTAL_BYTES) return { ok: false, status: 413, code: "too_large", error: FILES_TOO_LARGE };
  const out: CheckedFile[] = [];
  for (const [i, raw] of files.entries()) {
    const type = sniffType(raw);
    if (!type) return { ok: false, status: 400, code: "invalid_file", error: WRONG_TYPE };
    const data = type === "image/jpeg" ? stripJpegMetadata(raw) : type === "image/png" ? stripPngMetadata(raw) : raw;
    out.push({ type, filename: `feedback-${i + 1}.${ATTACH_TYPES[type]}`, data });
  }
  return { ok: true, files: out };
}
