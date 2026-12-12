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
 * edge when that background is white (and, in the dark theme, near black). With `tile` (the stock page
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

type BoxTone = "white" | "dark" | null;

/** The loaded image's box colour from its corners: near white or near black (each needs a hairline edge in one theme), else null. */
function readBoxTone(img: HTMLImageElement): BoxTone {
  try {
    const n = 16;
    const canvas = document.createElement("canvas");
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    const corners = [
      [0, 0],
      [n - 1, 0],
      [0, n - 1],
      [n - 1, n - 1],
    ].map(([x, y]) => {
      const i = (y! * n + x!) * 4;
      return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!] as const;
    });
    const opaque = corners.filter((c) => c[3] > 200);
    if (opaque.length < 3) return null;
    if (opaque.every((c) => c[0] > 235 && c[1] > 235 && c[2] > 235)) return "white";
    if (opaque.every((c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 48)) return "dark";
    return null;
  } catch {
    return null;
  }
}

const SILHOUETTE = "opacity-80 [filter:brightness(0)]";
/** The edge over a full-bleed box: white boxes in both themes, near-black ones in the dark theme only. */
const HAIRLINE: Record<"white" | "dark", string> = {
  white: "pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]",
  dark: "pointer-events-none absolute inset-0 hidden rounded-[inherit] ring-1 ring-inset ring-white/[0.08] dark:block",
};

type State = { url: string | null; stage: Stage; look: LogoLook | null; colorBoxed: boolean; tile: string | null; tone: BoxTone };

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
  const fresh: State = { url: color, stage: "color", look: null, colorBoxed: false, tile: null, tone: null };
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
      const tone = readBoxTone(e.currentTarget);
      if (tone !== current.tone) setState({ ...current, tone });
      return;
    }
    const look = readLook(e.currentTarget) ?? { background: false, dark: false, light: false };
    if (stage === "color") {
      // A boxed colour logo is drawn full-bleed; only a white box gives way to the mono mark, which reads better in both themes.
      const tone = look.background ? readBoxTone(e.currentTarget) : null;
      if (!look.background) go({ look });
      else if (tone === "white" && mono) go({ stage: "mono", colorBoxed: true });
      else go({ stage: "tile", colorBoxed: true, tile: color, tone });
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

  // A boxed logo fills its box, the tile when there is one, clipped by the radius; white boxes get a hairline edge, near-black ones in the dark theme.
  if (boxed) {
    const px = tile?.size ?? size;
    return (
      <span aria-hidden className="relative block shrink-0 overflow-hidden" style={{ width: px, height: px, borderRadius: tile ? tile.radius : "22%" }}>
        {image(px)}
        {current.tone ? <span className={HAIRLINE[current.tone]} /> : null}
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
