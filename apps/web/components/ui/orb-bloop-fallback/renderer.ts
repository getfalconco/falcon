/**
 * Fallback only, for browsers without WebGPU (the real orb is orb-bloop.tsx).
 *
 * One WebGL2 context draws every orb on the page: each frame it renders an
 * orb into a shared offscreen canvas and copies it into that orb's own 2D
 * canvas. Browsers cap live WebGL contexts (about 16), and a page with 21
 * agents would pass that with one context per orb. Without WebGL2 each orb
 * is painted with Canvas 2D gradients in the same four colors, so an orb is
 * never blank.
 */

import { BLOOP_FRAGMENT, BLOOP_VERTEX } from "./glsl";
import type { GpuGate } from "./gate";
import { rgbCss, type Rgb } from "./colors";

export type BloopUniforms = {
  time: number;
  seed: number;
  main: Rgb;
  low: Rgb;
  mid: Rgb;
  high: Rgb;
  /** listen, think, speak (0 or 1), seconds in the current state. */
  state: [number, number, number, number];
  level: number;
  avg: [number, number, number, number];
  water: number;
  waterTime: number;
};

export type BloopTarget = {
  canvas: HTMLCanvasElement;
  /** False: one still frame, then nothing until the colors or state change. */
  animate: boolean;
  gate: GpuGate;
  uniforms: (nowMs: number) => BloopUniforms;
  /** Set when the target needs a redraw even if it is still (new colors or state). */
  dirty: boolean;
  lastDraw: number;
};

const MAX_PX = 256;

class SharedBloop {
  private gl: WebGL2RenderingContext | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private tried = false;
  private targets = new Set<BloopTarget>();
  private raf: number | null = null;

  private init(): void {
    if (this.tried) return;
    this.tried = true;
    try {
      const c = document.createElement("canvas");
      c.width = MAX_PX;
      c.height = MAX_PX;
      const gl = c.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false, powerPreference: "low-power" });
      if (!gl) return;
      const shader = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader compile failed");
        return s;
      };
      const prog = gl.createProgram()!;
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, BLOOP_VERTEX));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, BLOOP_FRAGMENT));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "program link failed");
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
      for (const n of ["uRes", "uTime", "uSeed", "uMain", "uLow", "uMid", "uHigh", "uState", "uLevel", "uAvg", "uWater", "uWaterT"]) this.loc[n] = gl.getUniformLocation(prog, n);
      c.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        this.gl = null; // the 2D fallback takes over
      });
      this.gl = gl;
      this.glCanvas = c;
    } catch (err) {
      if (process.env.NODE_ENV !== "production") console.warn("Orb fallback: WebGL2 unavailable, drawing with Canvas 2D", err);
      this.gl = null;
    }
  }

  add(t: BloopTarget): void {
    this.init();
    this.targets.add(t);
    if (this.raf === null) this.raf = requestAnimationFrame(this.loop);
  }

  remove(t: BloopTarget): void {
    this.targets.delete(t);
    if (!this.targets.size && this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  private loop = (): void => {
    this.raf = null;
    const now = performance.now();
    for (const t of this.targets) {
      if (t.gate.state.paused && !t.dirty) continue;
      if (!t.animate && !t.dirty) continue;
      if (!t.dirty && now - t.lastDraw < t.gate.frameMs) continue;
      this.draw(t, now);
    }
    if (this.targets.size) this.raf = requestAnimationFrame(this.loop);
  };

  private draw(t: BloopTarget, now: number): void {
    const ctx = t.canvas.getContext("2d");
    if (!ctx) return;
    const w = Math.min(MAX_PX, t.canvas.width);
    const h = Math.min(MAX_PX, t.canvas.height);
    const u = t.uniforms(now);
    ctx.clearRect(0, 0, t.canvas.width, t.canvas.height);
    if (this.gl && this.glCanvas) {
      const gl = this.gl;
      const L = this.loc;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(L.uRes!, w, h);
      gl.uniform1f(L.uTime!, u.time);
      gl.uniform1f(L.uSeed!, u.seed);
      gl.uniform3fv(L.uMain!, u.main);
      gl.uniform3fv(L.uLow!, u.low);
      gl.uniform3fv(L.uMid!, u.mid);
      gl.uniform3fv(L.uHigh!, u.high);
      gl.uniform4fv(L.uState!, u.state);
      gl.uniform1f(L.uLevel!, u.level);
      gl.uniform4fv(L.uAvg!, u.avg);
      gl.uniform1f(L.uWater!, u.water);
      gl.uniform1f(L.uWaterT!, u.waterTime);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // The viewport sits at the bottom left of the shared canvas, which is its last h rows as an image.
      ctx.drawImage(this.glCanvas, 0, MAX_PX - h, w, h, 0, 0, t.canvas.width, t.canvas.height);
    } else {
      paintFallback(ctx, t.canvas.width, t.canvas.height, u);
    }
    if (t.dirty || t.lastDraw === 0) t.canvas.style.backgroundImage = "none";
    t.dirty = false;
    t.lastDraw = now;
  }
}

let shared: SharedBloop | null = null;

/** The page's one renderer (created on first use, in the browser only). */
export function bloopRenderer(): SharedBloop {
  shared ??= new SharedBloop();
  return shared;
}

/** The orb in Canvas 2D: layered radial gradients in the same colors, drifting slowly. */
export function paintFallback(ctx: CanvasRenderingContext2D, w: number, h: number, u: BloopUniforms): void {
  const r = Math.min(w, h) / 2;
  const cx = w / 2;
  const cy = h / 2;
  const breathe = 0.5 + 0.5 * Math.sin(u.time * 1.1);
  const R = r * (0.86 + 0.02 * breathe);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  const base = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
  base.addColorStop(0, rgbCss(u.mid));
  base.addColorStop(1, rgbCss(u.low));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const a = u.time * (0.3 + u.state[1] * 0.8);
  const bx = cx + Math.cos(a) * R * 0.35;
  const by = cy + Math.sin(a * 0.8) * R * 0.3;
  const blob = ctx.createRadialGradient(bx, by, 0, bx, by, R * 0.75);
  blob.addColorStop(0, rgbCss(u.high, 0.85));
  blob.addColorStop(1, rgbCss(u.high, 0));
  ctx.fillStyle = blob;
  ctx.fillRect(0, 0, w, h);
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.7);
  core.addColorStop(0, rgbCss(u.main, 0.55 + 0.2 * u.state[0] * breathe));
  core.addColorStop(1, rgbCss(u.main, 0));
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, w, h);
  const shine = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, 0, cx - R * 0.35, cy - R * 0.4, R * 0.6);
  shine.addColorStop(0, "rgba(255,255,255,0.35)");
  shine.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
