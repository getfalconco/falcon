"use client";

/**
 * GeoGlobe: a dotted globe of the land masses with a hairline coastline, the limb, location markers and dotted
 * great-circle links between them, drawn on one canvas. A lean, decorative port of the GeoGlobe reference component:
 * the links draw in once and then stay still; no packets, sparks, chip, drag, zoom or keyboard, and no atmosphere
 * glow. It is not interactive (aria-hidden, pointer-events none).
 *
 * Land: Natural Earth 1:110m (public/geo/land-110m.json), decoded in geo-globe-utils/geo.ts.
 * Colours: the /app theme tokens (--f-fore, --f-surface, --f-line, --f-iris), re-read when <html> switches theme.
 * Cost: DPR capped at 2, at most ~24 frames a second while turning, stopped while the tab is hidden or the globe is
 * off screen, and a single still frame (links already drawn) under prefers-reduced-motion.
 */

import * as React from "react";

import { cn } from "@/lib/utils";
import {
  loadLand,
  landLattice,
  smoothstep,
  toVector,
  viewBasis,
  wrapLongitude,
  type Land,
  type LatLon,
} from "@/components/ui/geo-globe-utils/geo";

export interface GlobeLocation {
  readonly id: string;
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
}

/** Land dot pitch at the centre of the globe: 3, 4 or 5 px. */
export type GlobeDensity = "fine" | "regular" | "coarse";

/** Where the globe sits in its box, in CSS pixels. */
export interface GlobePlacement {
  readonly radius: number;
  readonly cx: number;
  readonly cy: number;
}

/** Places the globe for a box of the given size (CSS pixels); called on mount and on every resize. */
export type GlobeLayout = (width: number, height: number, root: HTMLElement) => GlobePlacement;

export interface GeoGlobeProps {
  locations?: readonly GlobeLocation[];
  /** Pairs of location ids joined by a dotted great-circle arc that rises with distance. */
  links?: readonly (readonly [string, string])[];
  /** Where the globe faces on mount. */
  defaultCenter?: LatLon;
  /** Degrees per second the globe turns eastward; 0 or false holds it still. Off under reduced motion. */
  autoRotate?: number | boolean;
  density?: GlobeDensity;
  coastline?: boolean;
  layout?: GlobeLayout;
  className?: string;
  style?: React.CSSProperties;
}

const PITCH: Record<GlobeDensity, number> = { fine: 3, regular: 4, coarse: 5 };
const DEFAULT_LAYOUT: GlobeLayout = (width, height) => ({ radius: Math.min(width, height) * 0.45, cx: width / 2, cy: height / 2 });
const LAND_DOT = 1.5;
const LIMB_CUTOFF = 0.06;
const MARKER_HIDE_Z = 0.12;
const MAX_DPR = 2;
const FRAME_MS = 1000 / 24;
const DEFAULT_SPEED = 1.5;
const ALPHA_LEVELS = 12;

type RGB = [number, number, number];

interface Palette {
  fore: RGB;
  surface: RGB;
  line: RGB;
  accent: RGB;
  dark: boolean;
}

function readRgb(style: CSSStyleDeclaration, name: string, fallback: RGB): RGB {
  const parts = style.getPropertyValue(name).trim().split(/[\s,]+/).map(Number);
  return parts.length >= 3 && parts.every((n) => Number.isFinite(n)) ? [parts[0], parts[1], parts[2]] : fallback;
}

function readPalette(element: Element): Palette {
  const style = getComputedStyle(element);
  const surface = readRgb(style, "--f-surface", [255, 255, 255]);
  return {
    fore: readRgb(style, "--f-fore", [29, 27, 27]),
    surface,
    line: readRgb(style, "--f-line", [0, 0, 0]),
    accent: readRgb(style, "--f-iris", [91, 75, 219]),
    dark: (surface[0] + surface[1] + surface[2]) / 3 < 128,
  };
}

const rgba = ([r, g, b]: RGB, a = 1) => `rgba(${r},${g},${b},${a})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A link sampled along its great circle and lifted: x, y, z per sample, its length above the unit sphere. */
type ArcPath = Float32Array;

const ARC_DRAW_MS = 900;
const ARC_STAGGER_MS = 110;

/** Samples the arc between two places: a great circle, raised by up to 6% to 26% of the radius as it gets longer. */
function arcPath(from: GlobeLocation, to: GlobeLocation): ArcPath | null {
  const a = toVector(from.lat, from.lon);
  const b = toVector(to.lat, to.lon);
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const angle = Math.acos(dot);
  if (angle < 1e-3 || Math.PI - angle < 1e-3) return null;
  const lift = 0.06 + 0.2 * (angle / Math.PI);
  const samples = Math.max(16, Math.ceil(angle / (Math.PI / 180)));
  const out = new Float32Array((samples + 1) * 3);
  const sin = Math.sin(angle);
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const wa = Math.sin((1 - t) * angle) / sin;
    const wb = Math.sin(t * angle) / sin;
    const scale = 1 + lift * Math.sin(Math.PI * t);
    out[i * 3] = (wa * a[0] + wb * b[0]) * scale;
    out[i * 3 + 1] = (wa * a[1] + wb * b[1]) * scale;
    out[i * 3 + 2] = (wa * a[2] + wb * b[2]) * scale;
  }
  return out;
}

export function GeoGlobe({
  locations = [],
  links = [],
  defaultCenter = { lat: 24, lon: 12 },
  autoRotate = false,
  density = "regular",
  coastline = true,
  layout = DEFAULT_LAYOUT,
  className,
  style,
}: GeoGlobeProps) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [painted, setPainted] = React.useState(false);

  // The latest props, read by the loop without restarting it.
  const props = React.useRef({ locations, autoRotate, density, coastline, layout });
  props.current = { locations, autoRotate, density, coastline, layout };

  const arcs = React.useMemo(() => {
    const byId = new Map(locations.map((place) => [place.id, place]));
    const out: ArcPath[] = [];
    for (const [fromId, toId] of links) {
      const from = byId.get(fromId);
      const to = byId.get(toId);
      const path = from && to ? arcPath(from, to) : null;
      if (path) out.push(path);
    }
    return out;
  }, [locations, links]);
  const arcsRef = React.useRef(arcs);
  arcsRef.current = arcs;

  const centerLat = defaultCenter.lat;
  const centerLon = defaultCenter.lon;

  React.useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!root || !canvas || !context) return;

    let land: Land | null = null;
    let lattice: Float32Array | null = null;
    let latticeSpacing = 0;
    let palette = readPalette(root);
    let width = 0;
    let height = 0;
    let lon = centerLon;
    let placement: GlobePlacement = { radius: 0, cx: 0, cy: 0 };
    let lastTime = 0;
    let lastDraw = 0;
    let frame = 0;
    let visible = true;
    let disposed = false;
    let shown = false;
    let introStart = -1;
    let dpr = 1;
    // the shadow, disc, limb shading and rim: drawn once per size and theme, copied in each frame
    const discLayer = document.createElement("canvas");
    let discReady = false;
    const basis = new Float64Array(9);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

    const speed = () => {
      const value = props.current.autoRotate;
      if (reduced.matches || value === false || value === 0) return 0;
      return value === true ? DEFAULT_SPEED : value;
    };

    const ensureLattice = (radius: number) => {
      if (!land || radius <= 0) return;
      const pitch = PITCH[props.current.density] ?? PITCH.regular;
      const spacing = pitch / radius / (Math.PI / 180);
      if (lattice && Math.abs(spacing / latticeSpacing - 1) < 0.08) return;
      lattice = landLattice(land, spacing);
      latticeSpacing = spacing;
    };

    /**
     * A soft neutral shadow below and to the left of the sphere (the light comes from the upper right), the disc, a
     * faint darkening towards the limb for volume, and the rim. Neutral black only: no glow or atmosphere.
     */
    const paintDisc = () => {
      discReady = true;
      discLayer.width = canvas.width;
      discLayer.height = canvas.height;
      const layer = discLayer.getContext("2d");
      if (!layer || placement.radius <= 0) return;
      const { radius, cx, cy } = placement;
      layer.setTransform(dpr, 0, 0, dpr, 0, 0);
      const black: RGB = [0, 0, 0];
      const disc = mix(palette.surface, palette.fore, palette.dark ? 0.04 : 0.025);

      // shadow: canvas blur ignores the transform, so it is scaled by the pixel ratio by hand
      layer.save();
      layer.shadowColor = rgba(black, palette.dark ? 0.5 : 0.1);
      layer.shadowBlur = radius * 0.16 * dpr;
      layer.shadowOffsetX = -radius * 0.05 * dpr;
      layer.shadowOffsetY = radius * 0.07 * dpr;
      layer.beginPath();
      layer.arc(cx, cy, radius, 0, Math.PI * 2);
      layer.fillStyle = rgba(disc);
      layer.fill();
      layer.restore();

      // volume: lit from the upper right, a little darker towards the lower-left limb
      const shade = layer.createRadialGradient(cx + radius * 0.3, cy - radius * 0.35, radius * 0.1, cx, cy, radius);
      shade.addColorStop(0, rgba(black, 0));
      shade.addColorStop(0.6, rgba(black, 0));
      shade.addColorStop(1, rgba(black, palette.dark ? 0.22 : 0.045));
      layer.beginPath();
      layer.arc(cx, cy, radius, 0, Math.PI * 2);
      layer.fillStyle = shade;
      layer.fill();

      layer.beginPath();
      layer.arc(cx, cy, Math.max(0, radius - 0.5), 0, Math.PI * 2);
      layer.strokeStyle = rgba(palette.line, palette.dark ? 0.14 : 0.1);
      layer.lineWidth = 1;
      layer.stroke();
    };

    const draw = () => {
      if (!width || !height || placement.radius <= 0) {
        context.clearRect(0, 0, width, height);
        return;
      }
      const { locations: places, coastline: coast } = props.current;
      const { radius, cx, cy } = placement;
      context.clearRect(0, 0, width, height);
      ensureLattice(radius);
      viewBasis({ lat: centerLat, lon }, basis);
      const m = basis;

      if (!discReady) paintDisc();
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(discLayer, 0, 0);
      context.restore();

      // land dots, bucketed by depth shade so each bucket is one fill
      if (lattice) {
        const buckets: Path2D[] = Array.from({ length: ALPHA_LEVELS }, () => new Path2D());
        const counts = new Uint32Array(ALPHA_LEVELS);
        const half = LAND_DOT / 2;
        for (let i = 0; i < lattice.length; i += 3) {
          const x = lattice[i];
          const y = lattice[i + 1];
          const z = lattice[i + 2];
          const vz = m[6] * x + m[7] * y + m[8] * z;
          if (vz < LIMB_CUTOFF) continue;
          const sx = cx + (m[0] * x + m[1] * y + m[2] * z) * radius;
          const sy = cy - (m[3] * x + m[4] * y + m[5] * z) * radius;
          if (sx < -2 || sy < -2 || sx > width + 2 || sy > height + 2) continue;
          const shade = 0.22 + 0.78 * Math.pow(vz, 0.6);
          const level = Math.min(ALPHA_LEVELS - 1, Math.floor(shade * ALPHA_LEVELS));
          buckets[level].rect(sx - half, sy - half, LAND_DOT, LAND_DOT);
          counts[level]++;
        }
        context.fillStyle = rgba(palette.fore);
        const strength = palette.dark ? 0.5 : 0.42;
        for (let level = 0; level < ALPHA_LEVELS; level++) {
          if (!counts[level]) continue;
          context.globalAlpha = ((level + 0.5) / ALPHA_LEVELS) * strength;
          context.fill(buckets[level]);
        }
        context.globalAlpha = 1;
      }

      // hairline coastline, broken where it goes round the back
      if (coast && land) {
        context.beginPath();
        for (const ring of land.rings) {
          let pen = false;
          for (let i = 0; i < ring.length; i += 2) {
            const [x, y, z] = toVector(ring[i + 1], ring[i]);
            const vz = m[6] * x + m[7] * y + m[8] * z;
            if (vz < 0) {
              pen = false;
              continue;
            }
            const sx = cx + (m[0] * x + m[1] * y + m[2] * z) * radius;
            const sy = cy - (m[3] * x + m[4] * y + m[5] * z) * radius;
            if (pen) context.lineTo(sx, sy);
            else context.moveTo(sx, sy);
            pen = true;
          }
        }
        context.strokeStyle = rgba(palette.fore, palette.dark ? 0.18 : 0.14);
        context.lineWidth = 0.75;
        context.stroke();
      }

      // links: dotted arcs in the marker colour, drawn in one after another on load, then still; hidden behind the
      // sphere, and kept to the right of the disc's left edge so they never reach over content beside the globe
      const paths = arcsRef.current;
      if (paths.length) {
        const now = performance.now();
        context.save();
        context.beginPath();
        context.rect(cx - radius, 0, width - (cx - radius), height);
        context.clip();
        context.beginPath();
        paths.forEach((path, index) => {
          const progress = introStart < 0 ? 1 : Math.min(1, Math.max(0, (now - introStart - index * ARC_STAGGER_MS) / ARC_DRAW_MS));
          const last = Math.floor(progress * (path.length / 3 - 1));
          let pen = false;
          for (let i = 0; i <= last; i++) {
            const x = path[i * 3];
            const y = path[i * 3 + 1];
            const z = path[i * 3 + 2];
            const px = m[0] * x + m[1] * y + m[2] * z;
            const py = m[3] * x + m[4] * y + m[5] * z;
            const pz = m[6] * x + m[7] * y + m[8] * z;
            if (pz < 0 && px * px + py * py < 1) {
              pen = false;
              continue;
            }
            const sx = cx + px * radius;
            const sy = cy - py * radius;
            if (pen) context.lineTo(sx, sy);
            else context.moveTo(sx, sy);
            pen = true;
          }
        });
        context.setLineDash([0.5, 3.5]);
        context.lineCap = "round";
        context.lineWidth = 1.5;
        context.strokeStyle = rgba(palette.accent, palette.dark ? 0.5 : 0.38);
        context.stroke();
        context.restore();
      }

      // markers: an accent dot with a ring of the surface, fading out towards the limb
      for (const place of places) {
        const [x, y, z] = toVector(place.lat, place.lon);
        const vz = m[6] * x + m[7] * y + m[8] * z;
        const opacity = smoothstep(MARKER_HIDE_Z, MARKER_HIDE_Z + 0.12, vz);
        if (opacity <= 0) continue;
        const sx = cx + (m[0] * x + m[1] * y + m[2] * z) * radius;
        const sy = cy - (m[3] * x + m[4] * y + m[5] * z) * radius;
        context.globalAlpha = opacity;
        context.beginPath();
        context.arc(sx, sy, 4.5, 0, Math.PI * 2);
        context.fillStyle = rgba(palette.surface);
        context.fill();
        context.beginPath();
        context.arc(sx, sy, 3, 0, Math.PI * 2);
        context.fillStyle = rgba(palette.accent);
        context.fill();
      }
      context.globalAlpha = 1;
      if (!shown && !disposed && land) {
        shown = true;
        setPainted(true);
      }
    };

    const tick = (time: number) => {
      frame = 0;
      const rate = speed();
      if (lastTime) lon = wrapLongitude(lon - (rate * (time - lastTime)) / 1000);
      lastTime = time;
      if (time - lastDraw >= FRAME_MS) {
        lastDraw = time;
        draw();
      }
      schedule();
    };

    const introRunning = () =>
      introStart >= 0 && performance.now() - introStart < ARC_DRAW_MS + arcsRef.current.length * ARC_STAGGER_MS + FRAME_MS;
    const running = () => visible && !document.hidden && land !== null && (speed() > 0 || introRunning());
    function schedule() {
      if (frame || !running()) {
        if (!running()) lastTime = 0;
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    const redraw = () => {
      draw();
      schedule();
    };

    const resize = () => {
      const rect = root.getBoundingClientRect();
      dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      placement = props.current.layout(width, height, root);
      discReady = false;
      redraw();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      schedule();
    });
    intersection.observe(root);
    const themeObserver = new MutationObserver(() => {
      palette = readPalette(root);
      discReady = false;
      redraw();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    const onVisibility = () => schedule();
    document.addEventListener("visibilitychange", onVisibility);
    reduced.addEventListener("change", redraw);

    loadLand()
      .then((loaded) => {
        if (disposed) return;
        land = loaded;
        // the arcs draw in once, unless motion is reduced
        introStart = reduced.matches ? -1 : performance.now();
        redraw();
      })
      .catch(() => {
        // the bare disc and markers still draw without the land data
      });
    resize();

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersection.disconnect();
      themeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reduced.removeEventListener("change", redraw);
    };
  }, [centerLat, centerLon]);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-slot="geo-globe"
      className={cn("pointer-events-none relative select-none", className)}
      style={style}
    >
      <canvas
        ref={canvasRef}
        tabIndex={-1}
        className="absolute inset-0 block h-full w-full transition-opacity duration-500 motion-reduce:transition-none"
        style={{ opacity: painted ? 1 : 0 }}
      />
    </div>
  );
}

export default GeoGlobe;
