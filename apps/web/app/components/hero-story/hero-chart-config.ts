/**
 * Step 1's chart settings (see hero-chart-schema.ts for what each one does).
 * In development, the home page with ?tune=1 edits these live; its Save
 * button rewrites this file (app/api/dev/hero-chart).
 */

import type { HeroChartConfig } from "./hero-chart-schema";

export const HERO_CHART: HeroChartConfig = {
  seed: 0,
  samples: 327,
  layers: 5,
  height: 1,
  drift: 0.0044,
  swingSize: 0.03,
  swingSpeed: 6.4,
  swing2Size: 0.058,
  swing2Speed: 18.4,
  noise: 0.075,
  jumpChance: 0.04,
  jumpSize: 0.12,
  fanWidth: 0.36,
  fanCurve: 1.6,
  floor: 0.28,
  layerWobble: 0.2,
  layerSpread: 0.4,
  topDots: 700,
  lineDots: 320,
  topBlur: 0.0022,
  lineBlur: 0.0016,
  dotSize: 1.1,
  dotSizeMobile: 0.95,
  boxHeight: 45,
  boxBottom: 34,
  topColor: "#c4cad6",
  lineColors: ["#263456", "#4e5a76", "#757f96", "#9ca4b6", "#9ca4b6", "#b0b7c6", "#c4cad6", "#c4cad6"],
};
