import { MessageSquareText } from "lucide-react";

/**
 * The Falcon AI mark: lucide `MessageSquareText`, the same neutral glyph as the
 * top bar's Assistant button (never a sparkle), stroked in the text colour so
 * it follows the light and dark themes, at the app's 1.75 stroke. The left
 * rail, the Falcon AI page header and the "Ask Falcon AI" buttons use the same
 * glyph. `FalconBadge` is the assistant's avatar in the chat and on the empty
 * state: the Falcon AI logo in a circle.
 */

export const ASSISTANT_NAME = "Falcon AI";

export function FalconMark({ size = 16, strokeWidth = 1.75, className = "" }: { size?: number; strokeWidth?: number; className?: string }) {
  return <MessageSquareText width={size} height={size} strokeWidth={strokeWidth} aria-hidden className={`shrink-0 ${className}`} />;
}

/** The Falcon AI logo (public/brand/falcon-ai.webp, 1024px; this 128px copy covers avatars up to 64px at 2x): its mark is centred in the square. */
export const FALCON_AI_SRC = "/brand/falcon-ai-128.webp";

export function FalconBadge({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a 1 KB static logo; next/image adds nothing here.
    <img
      src={FALCON_AI_SRC}
      alt=""
      aria-hidden
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      className={`shrink-0 select-none rounded-full object-cover ring-1 ring-line/[0.08] ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
