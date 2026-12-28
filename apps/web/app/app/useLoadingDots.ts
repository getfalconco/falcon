import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { HERO_CHART } from "../components/hero-story/hero-chart-config";
import { COLORS, clamp01, ease, eased, hex, makeDots, restingPlace, wavePlace, type Curve, type Dots } from "./loading-dots";

/**
 * out: the old chart fades and its line comes apart into dots; loading: only the dots are there; in: the new chart
 * fades in where the dots have landed; still: just the chart.
 */
export type Stage = "out" | "loading" | "in" | "still";
export type Cause = "first" | "refresh" | "change";

/** In milliseconds: the old chart's fade, and the new one's. */
const OUT = 130;
const IN = 320;
/** reveal: the dots appear from left to right; rise: they leave the old line for the wave; hold: the earliest start of the glide onto the new line. */
const TIMES: Record<Cause, { reveal: number; rise: number; hold: number; glide: number; settle: number }> = {
  first: { reveal: 380, rise: 0, hold: 400, glide: 380, settle: 120 },
  refresh: { reveal: 0, rise: 300, hold: 380, glide: 380, settle: 120 },
  change: { reveal: 0, rise: 200, hold: OUT, glide: 280, settle: 90 },
};

let made: Dots | null = null;

type Now = {
  /** The line of the chart as it is drawn now. */
  curve: Curve;
  stage: Stage;
  loading: boolean;
  /** The data to show is not the data drawn. */
  outdated: boolean;
};

/**
 * Plays the loading state on a canvas over the chart. A new `run` starts it. While `loading` lasts the wave goes on;
 * a change of plan on the way (another period, a refresh) carries on from wherever the dots are.
 */
export function useLoadingDots(canvas: RefObject<HTMLCanvasElement>, now: Now, { run, cause }: { run: number; cause: Cause }, { swap, setStage }: { swap: () => void; setStage: (stage: Stage) => void }) {
  const latest = useRef({ ...now, swap, setStage });
  useLayoutEffect(() => {
    latest.current = { ...now, swap, setStage };
  });
  /** Where the dots were last drawn, for a run that begins while they are still visible. */
  const drawn = useRef<{ x: Float32Array; y: Float32Array; visible: boolean } | null>(null);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return latest.current.setStage("still");
    const dots = (made ??= makeDots());
    const here = (drawn.current ??= { x: new Float32Array(dots.count), y: new Float32Array(dots.count), visible: false });
    const from = { x: new Float32Array(dots.count), y: new Float32Array(dots.count) };
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const style = getComputedStyle(el);
    const [gain, loss, flat] = ["gain", "loss", "flat"].map((name) => hex(style.getPropertyValue(`--${name}-line`).trim()));

    let times = TIMES[cause];
    let began = performance.now();
    let glideFrom: number | null = null;
    let landed: number | null = null;
    let frame = 0;
    let timer = 0;

    const visibleBefore = here.visible;
    if (visibleBefore) {
      from.x.set(here.x);
      from.y.set(here.y);
    } else if (cause !== "first") {
      for (let i = 0; i < dots.count; i++) [from.x[i], from.y[i]] = restingPlace(dots, i, latest.current.curve);
    }

    const draw = (time: number, glide: number, alpha: number) => {
      const { curve } = latest.current;
      const { width, height } = curve;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
        el.width = Math.round(width * scale);
        el.height = Math.round(height * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const passed = time - began;
      const seconds = calm ? 0 : time / 1000;
      const radius = width < 520 ? HERO_CHART.dotSizeMobile : HERO_CHART.dotSize;

      // The faint grid behind.
      const reveal = times.reveal && !calm ? ease(clamp01(passed / times.reveal)) : 1;
      ctx.globalAlpha = alpha * (1 - glide);
      ctx.fillStyle = "rgba(38, 52, 86, 0.13)";
      ctx.beginPath();
      for (let x = 6.5; x < width * reveal; x += 13) for (let y = height % 13; y < height; y += 13) ctx.rect(x - 0.5, y - 0.5, 1, 1);
      ctx.fill();

      // As many dots as the space can take, spread evenly over the lines.
      const count = Math.min(dots.count, Math.round((width * height) / 60));
      const paths = Array.from({ length: COLORS.length * 2 }, () => new Path2D());
      const front = reveal === 1 ? Infinity : reveal * (width + 60) - 30;
      for (let n = 0; n < count; n++) {
        const i = Math.floor((n * dots.count) / count);
        let [x, y] = wavePlace(dots, i, curve, seconds);
        if (!calm && times.rise && passed < times.rise) {
          const risen = eased(passed / times.rise, dots.delay[i]);
          x = from.x[i] + (x - from.x[i]) * risen;
          y = from.y[i] + (y - from.y[i]) * risen;
        }
        const [endX, endY] = restingPlace(dots, i, curve);
        if (glide > 0 && !calm) {
          const done = eased(glide, dots.delay[i]);
          x += (endX - x) * done;
          y += (endY - y) * done;
        }
        here.x[i] = x;
        here.y[i] = y;
        if (x > front + (dots.phase[i] - Math.PI) * 5) continue;
        paths[dots.color[i] * 2 + (endY > curve.zero ? 1 : 0)].rect(x - radius, y - radius, 2 * radius, 2 * radius);
      }
      // On the way down they take on the colors of the line.
      const turned = calm ? 0 : ease(glide);
      ctx.globalAlpha = alpha;
      paths.forEach((path, k) => {
        const start = COLORS[k >> 1];
        const end = curve.ys.every((y) => y === curve.zero) ? flat : k % 2 ? loss : gain;
        const mix = [0, 1, 2].map((c) => Math.round(start[c] + (end[c] - start[c]) * turned));
        ctx.fillStyle = `rgba(${mix}, ${start[3]})`;
        ctx.fill(path);
      });
    };

    const step = (time: number) => {
      const { stage, loading, outdated } = latest.current;
      const passed = time - began;
      const box = el.getBoundingClientRect();
      const inView = box.bottom > 0 && box.top < window.innerHeight;
      const ready = !loading && !outdated;

      if (landed === null) {
        if (!ready && glideFrom !== null) {
          // Something new came in while they were landing: on from here.
          from.x.set(here.x);
          from.y.set(here.y);
          times = TIMES.change;
          began = time;
          glideFrom = null;
        }
        if (stage === "out" && passed >= OUT) latest.current.setStage("loading");
        if (outdated && !loading && (stage !== "out" || passed >= OUT)) latest.current.swap();
        else if (ready && stage !== "out" && glideFrom === null && passed >= times.hold) glideFrom = time;
        const glide = glideFrom === null ? 0 : clamp01((time - glideFrom) / times.glide);
        if (glide === 1 || (ready && stage !== "out" && !inView)) {
          landed = time;
          latest.current.setStage("in");
        }
        if (inView) {
          draw(time, glide, visibleBefore ? 1 : clamp01((time - started) / 100));
          here.visible = true;
        }
      } else {
        const alpha = 1 - (time - landed) / times.settle;
        if (alpha > 0) draw(time, 1, alpha);
        else if (here.visible) {
          here.visible = false;
          ctx.clearRect(0, 0, el.width, el.height);
        }
        if (time - landed >= IN) return latest.current.setStage("still");
      }
      // Out of sight nothing is drawn; it only looks now and then whether the data has come.
      if (inView) frame = requestAnimationFrame(step);
      else timer = window.setTimeout(() => step(performance.now()), 200);
    };
    const started = began;
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [run, cause, canvas]);
}
