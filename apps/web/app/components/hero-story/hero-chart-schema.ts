/**
 * The shape of step 1's chart settings (hero-chart-config.ts): the type, each
 * number's range for the dev tuner (HeroTuner.tsx), a strict parser for what
 * the tuner sends, and the writer that turns a config back into the file's
 * source (app/api/dev/hero-chart).
 */

export type HeroChartConfig = {
  /** PRNG seed: a new seed, a new chart. */
  seed: number;
  /** Samples along the x axis. */
  samples: number;
  /** Stacked layers; the top one is the orange line. */
  layers: number;
  /** Price walk: upward drift per sample. */
  drift: number;
  /** The slow swing (rallies and sell-offs): size and speed (multiples of pi over the chart). */
  swingSize: number;
  swingSpeed: number;
  /** The fast swing. */
  swing2Size: number;
  swing2Speed: number;
  /** Random noise per sample. */
  noise: number;
  /** Chance of a gap per sample, and its largest size. */
  jumpChance: number;
  jumpSize: number;
  /** The chart's lowest height as a share of its tallest. */
  floor: number;
  /** How far from the left the layers fan out from one point, and the fan's curve. */
  fanWidth: number;
  fanCurve: number;
  /** Each layer's thickness walk: roughness and how much it varies. */
  layerWobble: number;
  layerSpread: number;
  /** The summit's height as a share of the box. */
  height: number;
  /** Dots on the top line and on each other line. */
  topDots: number;
  lineDots: number;
  /** Vertical scatter of the top line's and the other lines' dots. */
  topBlur: number;
  lineBlur: number;
  /** Dot radius in px, desktop and mobile. */
  dotSize: number;
  dotSizeMobile: number;
  /** Desktop canvas box: height and gap under it, in svh. */
  boxHeight: number;
  boxBottom: number;
  /** The top line's color and the other lines' colors (bottom up), as #rrggbb. */
  topColor: string;
  lineColors: string[];
};

export type NumberKey = { [K in keyof HeroChartConfig]: HeroChartConfig[K] extends number ? K : never }[keyof HeroChartConfig];

export type NumberField = { key: NumberKey; label: string; min: number; max: number; step: number; int?: boolean };

/** Every number, in the tuner's order, grouped. */
export const HERO_CHART_GROUPS: { title: string; fields: NumberField[] }[] = [
  {
    title: "Shape",
    fields: [
      { key: "seed", label: "Seed", min: 0, max: 999999, step: 1, int: true },
      { key: "samples", label: "Points", min: 40, max: 600, step: 1, int: true },
      { key: "layers", label: "Layers", min: 2, max: 16, step: 1, int: true },
      { key: "height", label: "Height", min: 0.3, max: 1, step: 0.01 },
    ],
  },
  {
    title: "Price",
    fields: [
      { key: "drift", label: "Drift", min: -0.02, max: 0.03, step: 0.0001 },
      { key: "swingSize", label: "Swing size", min: 0, max: 0.3, step: 0.001 },
      { key: "swingSpeed", label: "Swing speed", min: 0, max: 40, step: 0.1 },
      { key: "swing2Size", label: "Fast swing size", min: 0, max: 0.3, step: 0.001 },
      { key: "swing2Speed", label: "Fast swing speed", min: 0, max: 80, step: 0.1 },
      { key: "noise", label: "Noise", min: 0, max: 0.4, step: 0.001 },
      { key: "jumpChance", label: "Jumps", min: 0, max: 0.3, step: 0.005 },
      { key: "jumpSize", label: "Jump size", min: 0, max: 1, step: 0.005 },
    ],
  },
  {
    title: "Fan",
    fields: [
      { key: "fanWidth", label: "Fan width", min: 0.02, max: 1, step: 0.01 },
      { key: "fanCurve", label: "Fan curve", min: 0.2, max: 4, step: 0.05 },
      { key: "floor", label: "Floor", min: 0, max: 1, step: 0.01 },
      { key: "layerWobble", label: "Layer wobble", min: 0, max: 1, step: 0.01 },
      { key: "layerSpread", label: "Layer spread", min: 0, max: 1.9, step: 0.01 },
    ],
  },
  {
    title: "Dots",
    fields: [
      { key: "topDots", label: "Top line dots", min: 50, max: 2000, step: 10, int: true },
      { key: "lineDots", label: "Line dots", min: 20, max: 800, step: 10, int: true },
      { key: "topBlur", label: "Top line blur", min: 0, max: 0.02, step: 0.0001 },
      { key: "lineBlur", label: "Line blur", min: 0, max: 0.02, step: 0.0001 },
      { key: "dotSize", label: "Dot size", min: 0.4, max: 3, step: 0.05 },
      { key: "dotSizeMobile", label: "Dot size mobile", min: 0.4, max: 3, step: 0.05 },
    ],
  },
  {
    title: "Box (desktop)",
    fields: [
      { key: "boxHeight", label: "Box height", min: 20, max: 85, step: 1 },
      { key: "boxBottom", label: "Bottom gap", min: 0, max: 40, step: 1 },
    ],
  },
];

export const HERO_CHART_FIELDS: NumberField[] = HERO_CHART_GROUPS.flatMap((g) => g.fields);
export const LINE_COLOR_COUNT = 8;

const HEX = /^#[0-9a-f]{6}$/i;

/** A config from untrusted input (the tuner's POST): every number finite and in range, every color #rrggbb, nothing else. Null when anything is off. */
export function parseHeroChart(input: unknown): HeroChartConfig | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  const allowed = new Set<string>([...HERO_CHART_FIELDS.map((f) => f.key), "topColor", "lineColors"]);
  if (Object.keys(src).some((k) => !allowed.has(k))) return null;
  const out: Record<string, unknown> = {};
  for (const f of HERO_CHART_FIELDS) {
    const v = src[f.key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < f.min || v > f.max) return null;
    if (f.int && !Number.isInteger(v)) return null;
    out[f.key] = v;
  }
  if (typeof src.topColor !== "string" || !HEX.test(src.topColor)) return null;
  const lc = src.lineColors;
  if (!Array.isArray(lc) || lc.length !== LINE_COLOR_COUNT || lc.some((c) => typeof c !== "string" || !HEX.test(c))) return null;
  out.topColor = src.topColor.toLowerCase();
  out.lineColors = (lc as string[]).map((c) => c.toLowerCase());
  return out as HeroChartConfig;
}

/** hero-chart-config.ts's source for a parsed config. */
export function heroChartSource(cfg: HeroChartConfig): string {
  const lines = HERO_CHART_FIELDS.map((f) => `  ${f.key}: ${String(cfg[f.key])},`);
  return [
    "/**",
    " * Step 1's chart settings (see hero-chart-schema.ts for what each one does).",
    " * In development, the home page with ?tune=1 edits these live; its Save",
    " * button rewrites this file (app/api/dev/hero-chart).",
    " */",
    "",
    'import type { HeroChartConfig } from "./hero-chart-schema";',
    "",
    "export const HERO_CHART: HeroChartConfig = {",
    ...lines,
    `  topColor: "${cfg.topColor}",`,
    `  lineColors: [${cfg.lineColors.map((c) => `"${c}"`).join(", ")}],`,
    "};",
    "",
  ].join("\n");
}
