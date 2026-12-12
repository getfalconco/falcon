"use client";

import { useState } from "react";
import { logoLook, logoUrl, type LogoLook } from "@/lib/logo";
import { monogram } from "@/lib/workspace/positions-view";

/**
 * A holding's logo through Falcon's own /api/logo route (lib/logo.ts: never a
 * third-party URL in the browser), on its own: no tile, fill or border when
 * the logo allows it.
 *
 * In order: the brand-colour logo, shown as it is; when it has none, or it
 * sits on its own opaque box, the light mono mark drawn as a dark silhouette
 * in the light theme (as it is in the dark one); when the mono mark is
 * missing too, or is itself an opaque box (a silhouette of a box is a black
 * square), the boxed logo as a small rounded tile, colour first; else muted
 * letters. Most listings outside the largest caps only have a boxed colour
 * logo (white or brand-colour backgrounds), so the tile keeps them from
 * falling to letters. A colour logo that is near white is drawn as a
 * silhouette in the light theme only, and a near-black one gets a faint glow
 * in the dark theme only, so neither vanishes. The look is read from the
 * image itself on a small canvas (same origin) once it loads; the image stays
 * hidden until then. Options use their underlying's logo, crypto its coin's.
 */

type Stage = "color" | "mono" | "tile" | "letters";

/** Reads the loaded image's look; null when it cannot be read. */
function readLook(img: HTMLImageElement): LogoLook | null {
  try {
    const n = 24;
    const canvas = document.createElement("canvas");
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, n, n);
    return logoLook(ctx.getImageData(0, 0, n, n).data, n, n);
  } catch {
    return null;
  }
}

const SILHOUETTE = "opacity-80 [filter:brightness(0)]";

type State = { url: string | null; stage: Stage; look: LogoLook | null; colorBoxed: boolean; tile: string | null };

export function PositionLogo({ row, size = 18 }: { row: { kind: string; ticker: string | null; symbol: string; label: string }; size?: number }) {
  const color = logoUrl(row, "color");
  const mono = logoUrl(row, "mono");
  // Per source URL, so a different row never inherits another's stage.
  const fresh: State = { url: color, stage: "color", look: null, colorBoxed: false, tile: null };
  const [state, setState] = useState<State>(fresh);
  const current = state.url === color ? state : fresh;
  const stage: Stage = !color ? "letters" : current.stage;
  const src = stage === "color" ? color : stage === "mono" ? mono : stage === "tile" ? current.tile : null;

  const go = (patch: Partial<State>) => setState({ ...current, look: null, ...patch });
  // The mono mark is missing or boxed: the boxed colour logo as a tile, else the boxed mono one, else letters.
  const fromMono = (monoBoxed: boolean) => {
    if (current.colorBoxed) go({ stage: "tile", tile: color });
    else if (monoBoxed) go({ stage: "tile", tile: mono });
    else go({ stage: "letters" });
  };

  const onLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (stage === "tile") return;
    const look = readLook(e.currentTarget) ?? { background: false, dark: false, light: false };
    if (stage === "color") {
      if (!look.background) go({ look });
      else if (mono) go({ stage: "mono", colorBoxed: true });
      else go({ stage: "tile", colorBoxed: true, tile: color });
    } else if (stage === "mono") {
      if (look.background) fromMono(true);
      else go({ look });
    }
  };
  const onError = () => {
    if (stage === "color") go(mono ? { stage: "mono" } : { stage: "letters" });
    else if (stage === "mono") fromMono(false);
    else go({ stage: "letters" });
  };

  let className = "object-contain";
  if (stage === "tile") className += " rounded-[22%]";
  else if (!current.look) className += " opacity-0";
  else if (stage === "mono") className += ` ${SILHOUETTE} dark:opacity-100 dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.35))]`;
  else if (current.look.light) className += ` ${SILHOUETTE} dark:opacity-100 dark:[filter:none]`;
  else if (current.look.dark) className += " dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.55))]";

  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a tiny same-origin icon; next/image adds nothing here.
        <img
          key={src}
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onLoad={onLoad}
          onError={onError}
          className={className}
          style={{ width: size, height: size }}
        />
      ) : (
        <span className="text-[9.5px] font-semibold tracking-[0.02em] text-faint" style={size > 32 ? { fontSize: Math.round(size * 0.34) } : undefined}>
          {monogram(row.label)}
        </span>
      )}
    </span>
  );
}
