/** The shape of step 1's chart settings (hero-chart-config.ts). */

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
