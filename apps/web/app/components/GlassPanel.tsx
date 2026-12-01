"use client";

import dynamic from "next/dynamic";

const ShaderBackground = dynamic(
  () => import("./ui/fluted-glass-folds").then((m) => m.ShaderBackground),
  { ssr: false },
);

// The site's Turkish blue, same stops as the hero glass.
export const TURKISH_BLUE: [number, number, number][] = [
  [0.31, 0.847, 0.902], // #4fd8e6
  [0.059, 0.49, 0.573], // #0f7d92
  [0.02, 0.149, 0.184], // #05262f
  [0.435, 0.867, 0.933], // #6fddee
];

/**
 * The fluted glass in the primary button's color (#1c1917, PRIMARY_BUTTON_CLASS):
 * warm near-blacks with stone highlights on the flutes, same stop order as the
 * Turkish blue (highlight, mid, shadow, light).
 */
export const BUTTON_DARK: [number, number, number][] = [
  [0.341, 0.325, 0.306], // #57534e
  [0.11, 0.098, 0.09], // #1c1917
  [0.047, 0.039, 0.035], // #0c0a09
  [0.471, 0.443, 0.424], // #78716c
];

/**
 * A framed slab of the fluted glass, for pages that want it beside their copy
 * rather than under the hero. Children float on top (a screenshot, later).
 */
export default function GlassPanel({
  className = "",
  glassClassName = "inset-0",
  shader = true,
  colors = TURKISH_BLUE,
  frameClassName = "rounded-xl bg-[#05262f]",
  children,
}: {
  className?: string;
  /**
   * Where the glass sits inside the frame. Give it a fixed size to let the
   * frame resize (animate) around it without the shader ever resizing.
   */
  glassClassName?: string;
  /** False keeps the frame but never mounts the WebGL canvas. */
  shader?: boolean;
  /** The shader's color stops (linear 0-1 RGB). Defaults to the Turkish blue. */
  colors?: [number, number, number][];
  /** Corners and the fill shown before the shader paints; match it to `colors`. */
  frameClassName?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`relative overflow-hidden ${frameClassName} ${className}`}
    >
      {shader ? (
        <div className={`absolute ${glassClassName}`}>
          <ShaderBackground
            className="absolute inset-0"
            colors={colors}
            colorCount={colors.length}
          />
        </div>
      ) : null}
      {children ? (
        <div className="absolute inset-0 flex items-center justify-center">
          {children}
        </div>
      ) : null}
    </div>
  );
}
