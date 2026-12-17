/**
 * Still frames of the real OrbBloop for the small avatars in lists.
 *
 * Every live OrbBloop opens its own WebGPU device, so a page of 39 avatars
 * cannot run one each. Instead one shared device draws the original bloop
 * shader (orb-bloop-utils/bloop-wgsl.ts) with the same uniforms OrbBloop
 * sends, one frame per avatar, into a hidden canvas, and each avatar copies
 * that frame into its own 2D canvas. The copy happens right after the frame
 * is submitted, in the same task, while the WebGPU canvas still holds it.
 *
 * Also decides whether WebGPU is there at all (an adapter, not just
 * navigator.gpu), and caps how many live orbs run at once.
 */

import { BLOOP_WGSL } from "@/components/ui/orb-bloop-utils/bloop-wgsl";
import { BloopState } from "@/components/ui/orb-bloop-utils/types";
import type { BloopPalette } from "@/components/ui/orb-bloop-fallback/colors";

let probe: Promise<boolean> | null = null;

/** True when this browser can draw the real orb: WebGPU with an adapter. Asked once per page. */
export function webgpuAvailable(): Promise<boolean> {
  if (typeof navigator === "undefined") return Promise.resolve(false);
  probe ??= (async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) return false;
    try {
      return Boolean(await gpu.requestAdapter());
    } catch {
      return false;
    }
  })();
  return probe;
}

// ---- live orb slots -------------------------------------------------------

/** Live orbs at once; each holds a WebGPU device and its own frame loop. */
const MAX_LIVE = 8;
let live = 0;
const waiting = new Set<() => void>();

/** Takes a live slot if one is free. Returns a release function, or null. */
export function claimLiveSlot(): (() => void) | null {
  if (live >= MAX_LIVE) return null;
  live++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    live--;
    for (const wake of waiting) wake();
  };
}

/** Calls `wake` whenever a slot frees up. Returns an unsubscribe function. */
export function onSlotFree(wake: () => void): () => void {
  waiting.add(wake);
  return () => waiting.delete(wake);
}

// ---- still frames ---------------------------------------------------------

/** The shared frame, in pixels: crisp for an 80 px avatar at 2x. */
const PX = 256;

type Job = {
  canvas: HTMLCanvasElement;
  palette: BloopPalette;
  state: BloopState;
  time: number;
  strength: number;
  /** Share of the frame (centered) copied into the avatar, 0..1. */
  view: number;
};

type Painter = (job: Job) => boolean;

let painter: Promise<Painter | null> | null = null;
const queue = new Map<HTMLCanvasElement, Job>();
let scheduled = false;

function makePainter(): Promise<Painter | null> {
  painter ??= (async () => {
    try {
      const { init, effect, surface, frame } = await import("vgpu");
      const gpu = await init();
      const shared = document.createElement("canvas");
      shared.width = PX;
      shared.height = PX;
      const target = surface(gpu, shared, { format: "bgra8unorm", alphaMode: "premultiplied", size: [PX, PX], dpr: 1 });
      const fx = effect(gpu, BLOOP_WGSL, { blend: "premultiplied" });
      return ({ canvas, palette, state, time, strength, view }: Job) => {
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;
        // OrbBloop's "ambient" audio at `time`, and its running sum (sin(2t) * 0.1 + 0.1, accumulated at 0.25 * 60 per second).
        const level = Math.sin(time * 2.0) * 0.1 + 0.1;
        const sum = 15 * (0.1 * time + 0.05 * (1 - Math.cos(2 * time)));
        fx.set({
          ubo: {
            time,
            micLevel: level,
            stateListen: state === BloopState.listen ? 1 : 0,
            listenTimestamp: 0,
            stateThink: state === BloopState.think ? 1 : 0,
            thinkTimestamp: 0,
            stateSpeak: state === BloopState.speak ? 1 : 0,
            speakTimestamp: 0,
            avgMag: [level, level * 0.6, level * 0.4, level],
            cumulativeAudio: [sum, sum * 0.6, sum * 0.4, sum],
            viewport: [PX, PX],
            watercolorStrength: strength,
            watercolorAnimated: 0,
            bloopColorMain: [...palette.main, 1],
            bloopColorLow: [...palette.low, 1],
            bloopColorMid: [...palette.mid, 1],
            bloopColorHigh: [...palette.high, 1],
          },
        });
        frame(gpu, (f) => f.pass({ target, clear: [0, 0, 0, 0] }, fx));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const side = PX * view;
        const from = (PX - side) / 2;
        ctx.drawImage(shared, from, from, side, side, 0, 0, canvas.width, canvas.height);
        return true;
      };
    } catch (err) {
      if (process.env.NODE_ENV !== "production") console.warn("Orb stills: WebGPU unavailable", err);
      return null;
    }
  })();
  return painter;
}

function flush(): void {
  scheduled = false;
  void makePainter().then((paint) => {
    const jobs = [...queue.values()];
    queue.clear();
    for (const job of jobs) {
      if (!job.canvas.isConnected) continue;
      // The CSS orb behind the canvas only holds the place until the first frame.
      try {
        if (paint?.(job)) job.canvas.style.backgroundImage = "none";
      } catch (err) {
        if (process.env.NODE_ENV !== "production") console.warn("Orb stills: frame failed", err);
      }
    }
  });
}

/** Draws one still frame of the real orb into `canvas` (sized by the caller). Latest request per canvas wins. */
export function paintStill(job: Job): void {
  queue.set(job.canvas, job);
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(flush);
}
