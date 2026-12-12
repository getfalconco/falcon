"use client";

import { useState } from "react";
import { logoLook, logoUrl, type LogoLook } from "@/lib/logo";
import { monogram } from "@/lib/workspace/positions-view";

/**
 * A holding's logo through Falcon's own /api/logo route (lib/logo.ts: never a
 * third-party URL in the browser), on its own: no tile, fill or border when
 * the logo allows it.
 *
 * In order: the brand-colour logo, shown as it is (full-bleed when it sits on
 * its own coloured box); when it has none, or it sits on a white box, the
 * light mono mark drawn as a dark silhouette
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
 *
 * A boxed logo (it brings its own opaque background) is drawn full-bleed:
 * cover-fitted to the whole box and clipped by its radius, with a hairline
 * edge only when that background is white. With `tile` (the stock page
 * header), a free-standing logo sits at `size` on a neutral rounded tile of
 * `tile.size`, and a boxed one fills the tile itself instead.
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

/** The loaded image's corners are near white (a white box, which needs a hairline edge on light surfaces). */
function readWhiteBox(img: HTMLImageElement): boolean {
  try {
    const n = 16;
    const canvas = document.createElement("canvas");
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    const corner = (x: number, y: number) => {
      const i = (y * n + x) * 4;
      return d[i + 3]! > 200 && d[i]! > 235 && d[i + 1]! > 235 && d[i + 2]! > 235;
    };
    return [corner(0, 0), corner(n - 1, 0), corner(0, n - 1), corner(n - 1, n - 1)].filter(Boolean).length >= 3;
  } catch {
    return false;
  }
}

const SILHOUETTE = "opacity-80 [filter:brightness(0)]";
const HAIRLINE = "pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]";

type State = { url: string | null; stage: Stage; look: LogoLook | null; colorBoxed: boolean; tile: string | null; white: boolean };

export function PositionLogo({
  row,
  size = 18,
  tile,
}: {
  row: { kind: string; ticker: string | null; symbol: string; label: string };
  size?: number;
  /** A rounded tile around the logo (px size and corner radius); a boxed logo fills it. */
  tile?: { size: number; radius: number };
}) {
  const color = logoUrl(row, "color");
  const mono = logoUrl(row, "mono");
  // Per source URL, so a different row never inherits another's stage.
  const fresh: State = { url: color, stage: "color", look: null, colorBoxed: false, tile: null, white: false };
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
    if (stage === "tile") {
      const white = readWhiteBox(e.currentTarget);
      if (white !== current.white) setState({ ...current, white });
      return;
    }
    const look = readLook(e.currentTarget) ?? { background: false, dark: false, light: false };
    if (stage === "color") {
      // A boxed colour logo is drawn full-bleed; only a white box gives way to the mono mark, which reads better in both themes.
      const white = look.background && readWhiteBox(e.currentTarget);
      if (!look.background) go({ look });
      else if (white && mono) go({ stage: "mono", colorBoxed: true });
      else go({ stage: "tile", colorBoxed: true, tile: color, white });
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

  const boxed = stage === "tile" && src !== null;
  let className = boxed ? "object-cover" : "object-contain";
  if (boxed) {
    // Full-bleed: no filters, the box is the logo.
  } else if (!current.look) className += " opacity-0";
  else if (stage === "mono") className += ` ${SILHOUETTE} dark:opacity-100 dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.35))]`;
  else if (current.look.light) className += ` ${SILHOUETTE} dark:opacity-100 dark:[filter:none]`;
  else if (current.look.dark) className += " dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.55))]";

  const image = (px: number) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here.
      <img
        key={src}
        src={src}
        alt=""
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        onLoad={onLoad}
        onError={onError}
        className={className}
        style={{ width: px, height: px }}
      />
    ) : (
      <span className="text-[9.5px] font-semibold tracking-[0.02em] text-faint" style={px > 32 ? { fontSize: Math.round(px * 0.34) } : undefined}>
        {monogram(row.label)}
      </span>
    );

  // A boxed logo fills its box, the tile when there is one, clipped by the radius; white boxes get a hairline edge.
  if (boxed) {
    const px = tile?.size ?? size;
    return (
      <span aria-hidden className="relative block shrink-0 overflow-hidden" style={{ width: px, height: px, borderRadius: tile ? tile.radius : "22%" }}>
        {image(px)}
        {current.white ? <span className={HAIRLINE} /> : null}
      </span>
    );
  }
  if (tile) {
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center bg-surface-2 ring-1 ring-inset ring-line/[0.06]" style={{ width: tile.size, height: tile.size, borderRadius: tile.radius }}>
        <span className="flex items-center justify-center" style={{ width: size, height: size }}>
          {image(size)}
        </span>
      </span>
    );
  }
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {image(size)}
    </span>
  );
}
