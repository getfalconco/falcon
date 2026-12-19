import type { CSSProperties, ReactNode } from "react";

/**
 * The tilted tile lattice on the right of the Today top cards: square tiles
 * like app icons on one plane, laid back and turned, faded out on all four
 * sides into the card. Connect your brokerage fills it with broker app icons,
 * Make Falcon yours with small pieces of the setup wizard's own UI. Four
 * columns and four rows of 58px tiles; the top row sits under the fade.
 */

export type TiltedTile = {
  key: string;
  /** The tile's place on the plane, from 1 (four rows, four columns). */
  row: number;
  col: number;
  children?: ReactNode;
  /** Added to the tile's own classes (white with a faint edge, the app icon's corner). */
  className?: string;
  style?: CSSProperties;
};

/** Fades the cluster out on all four sides, screen-aligned (on the flat container, not the tilted plane): only the
 * middle tiles are fully visible. */
const CLUSTER_FADE =
  "linear-gradient(to right, transparent, #000 55%, #000 62%, transparent), linear-gradient(to bottom, transparent, rgba(0,0,0,0.3) 25%, #000 55%, #000 60%, transparent)";
/** Lets a little more through at the two bottom corner tiles (added on top of the fade, in the 300x176 cluster), so
 * their top edges show faintly; the middle tiles are outside both and keep their opacity. */
const CLUSTER_CORNERS = "radial-gradient(38px 30px at 106px 172px, rgba(0,0,0,0.28), transparent), radial-gradient(40px 40px at 276px 146px, rgba(0,0,0,0.3), transparent)";
const CLUSTER_MASK: CSSProperties = {
  maskImage: `${CLUSTER_CORNERS}, ${CLUSTER_FADE}`,
  maskComposite: "add, add, intersect",
  WebkitMaskImage: `${CLUSTER_CORNERS}, ${CLUSTER_FADE}`,
  WebkitMaskComposite: "source-over, source-over, source-in",
  perspective: 1000,
};
/** One plane for every tile, laid back and turned so every tile shares the same angle. */
const CLUSTER_PLANE: CSSProperties = {
  transform: "translate(-50%, -50%) rotateX(35deg) rotateZ(-40deg)",
  transformStyle: "flat",
  backfaceVisibility: "hidden",
};

/**
 * The lattice, pinned to the card's right edge (the card clips it). `show`
 * holds the classes that display it (it is hidden by default), so each card
 * hides it where it would run under its text.
 */
export function TiltedTiles({ tiles, show }: { tiles: TiltedTile[]; show: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-y-0 right-0 hidden w-[300px] ${show}`} style={CLUSTER_MASK}>
      <div className="absolute left-[43%] top-[31%] grid h-[277px] grid-cols-[repeat(4,58px)] auto-rows-[58px] gap-[15px]" style={CLUSTER_PLANE}>
        {tiles.map((t) => (
          // Flat tiles: no shadow, only a faint edge so white tiles keep their shape. Every cell placed by row and
          // column: empty cells stay empty, and the plane keeps its four-row size (so its angle and place stay put).
          <div
            key={t.key}
            className={`flex h-[58px] w-[58px] items-center justify-center overflow-hidden rounded-[22%] border border-black/[0.06] bg-white dark:border-white/[0.06] ${t.className ?? ""}`}
            style={{ gridRow: t.row, gridColumn: t.col, ...t.style }}
          >
            {t.children}
          </div>
        ))}
      </div>
    </div>
  );
}
