"use client";

import { useEffect, useRef } from "react";
import { Mesh, Program, Renderer, Triangle } from "ogl";
import { cn } from "@/lib/utils";

/**
 * A huge glowing orb ring, drawn with ogl. It takes the ogl "Orb" shader's
 * simplex noise for a slow living wobble, recomposed for a light page: a
 * clean dark rim, warm orange and red on the left, deep blue on the right,
 * and an interior that glows white into the page.
 *
 * The canvas covers only the visible area; the ring's centre and radius are
 * uniforms in drawing-buffer pixels, so every pixel goes to the arch. The
 * centre sits below the canvas: the arch peaks at `peak` of the height and
 * meets the side edges at `sides` of it (higher on narrow screens, where the
 * centre is kept below the fold). Widths are in pixels, so the rim stays
 * crisp at any size.
 */

export type OrbColors = {
  warmOuter: string;
  warmInner: string;
  coolOuter: string;
  coolInner: string;
  rim: string;
};

export const ORB_DEFAULT_COLORS: OrbColors = {
  warmOuter: "#db1a14",
  warmInner: "#ff851a",
  coolOuter: "#0a1f9e",
  coolInner: "#2975ff",
  rim: "#0a0a0f",
};

export const ORB_COLOR_KEYS = Object.keys(ORB_DEFAULT_COLORS) as (keyof OrbColors)[];

/** "#rrggbb" to 0..1 RGB for the shader. */
function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const vertex = /* glsl */ `
  attribute vec2 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  uniform float iTime;
  uniform vec3 iResolution;
  uniform vec2 uCenter;
  uniform float uRadius;
  uniform float uDpr;
  uniform vec3 uWarmOuter;
  uniform vec3 uWarmInner;
  uniform vec3 uCoolOuter;
  uniform vec3 uCoolInner;
  uniform vec3 uRim;
  varying vec2 vUv;

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
    p3 += dot(p3, p3.yxz + 19.19);
    return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
  }
  float snoise3(vec3 p) {
    const float K1 = 0.333333333;
    const float K2 = 0.166666667;
    vec3 i = floor(p + (p.x + p.y + p.z) * K1);
    vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
    vec3 e = step(vec3(0.0), d0 - d0.yzx);
    vec3 i1 = e * (1.0 - e.zxy);
    vec3 i2 = 1.0 - e.zxy * (1.0 - e);
    vec3 d1 = d0 - (i1 - K2);
    vec3 d2 = d0 - (i2 - K1);
    vec3 d3 = d0 - 0.5;
    vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
    vec4 n = h * h * h * h * vec4(dot(d0, hash33(i)), dot(d1, hash33(i + i1)), dot(d2, hash33(i + i2)), dot(d3, hash33(i + 1.0)));
    return dot(vec4(31.316), n);
  }
  // Screen-space noise for dithering, one step of 8-bit colour.
  float dither(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  }

  void main() {
    vec2 frag = vUv * iResolution.xy;
    vec2 uv = (frag - uCenter) / uRadius;
    float len = length(uv);
    float px = uDpr; // one CSS pixel in buffer pixels

    // Signed distance to the ring in buffer pixels, + outside. A slow, small wobble keeps it alive.
    float wobble = snoise3(vec3(uv * 1.3, iTime * 0.12)) * 3.0 * px;
    float d = (len - 1.0) * uRadius - wobble;

    float band = max(uRadius * 0.055, 18.0 * px); // the saturated colour band
    float glow = band * 1.6;                       // where it melts into the page
    float shadow = max(uRadius * 0.016, 6.0 * px); // the rim's soft outer falloff

    if (d > shadow * 8.0 || d < -(band + glow)) {
      gl_FragColor = vec4(0.0);
      return;
    }

    // Warm on the left, deep blue on the right; the colour drifts a little over time.
    float side = uv.x / max(len, 1e-4);
    float drift = sin(iTime * 0.35) * 0.05;
    float warmW = smoothstep(-0.08, 0.45, -side + drift);
    float coolW = smoothstep(-0.08, 0.45, side - drift);
    float toneW = clamp(warmW + coolW, 0.0, 1.0);

    // Inside: outer tone at the rim, inner tone across the band, then white glow fading into the page.
    // Where the colour runs out (the top) the band narrows and darkens into the rim line.
    float bandHere = band * mix(0.12, 1.0, toneW);
    float t = clamp(-d / bandHere, 0.0, 3.0);
    vec3 warm = mix(uWarmOuter, uWarmInner, smoothstep(0.0, 0.9, t));
    vec3 cool = mix(uCoolOuter, uCoolInner, smoothstep(0.0, 0.9, t));
    vec3 tone = mix(uRim, (warm * warmW + cool * coolW) / max(toneW, 1e-4), smoothstep(0.0, 0.6, toneW));
    // A light sheen sweeping slowly along the band.
    float sweep = cos(atan(uv.y, uv.x) * 4.0 - iTime * 0.5) * 0.5 + 0.5;
    tone = mix(tone, vec3(1.0), smoothstep(0.7, 1.6, t) + sweep * 0.08 * smoothstep(0.2, 0.9, t));
    float insideA = 1.0 - smoothstep(1.0, 1.0 + glow / band, t);

    // Outside: the dark rim, a crisp edge with a short soft falloff, a touch darker at the top.
    float rimA = exp(-max(d, 0.0) / shadow) * 0.85;

    // Antialiased switch between inside and outside across one pixel.
    float edge = smoothstep(-0.75 * px, 0.75 * px, d);
    vec3 col = mix(tone, uRim, edge);
    float alpha = mix(insideA, rimA, edge);

    col += dither(frag) / 255.0;
    alpha = clamp(alpha + dither(frag.yx) / 255.0, 0.0, 1.0);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
  }
`;

type OrbProps = {
  className?: string;
  /** The ring's colours as "#rrggbb"; changing them updates the shader without re-creating it. */
  colors?: OrbColors;
  /** Where the arch peaks, as a fraction of the height from the top. */
  peak?: number;
  /** Where the arch meets the side edges, as a fraction of the height. */
  sides?: number;
  /** Render one still frame instead of animating. */
  still?: boolean;
};

type Uniforms = Record<string, { value: unknown }>;

function applyColors(uniforms: Uniforms, colors: OrbColors) {
  uniforms.uWarmOuter.value = hexToRgb(colors.warmOuter);
  uniforms.uWarmInner.value = hexToRgb(colors.warmInner);
  uniforms.uCoolOuter.value = hexToRgb(colors.coolOuter);
  uniforms.uCoolInner.value = hexToRgb(colors.coolInner);
  uniforms.uRim.value = hexToRgb(colors.rim);
}

export default function Orb({ className, colors = ORB_DEFAULT_COLORS, peak = 0.12, sides = 0.62, still = false }: OrbProps) {
  const ref = useRef<HTMLDivElement>(null);
  const colorsRef = useRef(colors);
  /** Set while the GL scene lives: pushes new colours in and redraws a still frame. */
  const updateRef = useRef<((c: OrbColors) => void) | null>(null);

  useEffect(() => {
    colorsRef.current = colors;
    updateRef.current?.(colors);
  }, [colors]);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;

    const renderer = new Renderer({ alpha: true, premultipliedAlpha: true, antialias: true, dpr: Math.min(window.devicePixelRatio || 1, 2) });
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.canvas.style.display = "block";
    container.appendChild(gl.canvas);

    const uniforms: Uniforms = {
      iTime: { value: 0 },
      iResolution: { value: [1, 1, 1] },
      uCenter: { value: [0, 0] },
      uRadius: { value: 1 },
      uDpr: { value: renderer.dpr },
      uWarmOuter: { value: [0, 0, 0] },
      uWarmInner: { value: [0, 0, 0] },
      uCoolOuter: { value: [0, 0, 0] },
      uCoolInner: { value: [0, 0, 0] },
      uRim: { value: [0, 0, 0] },
    };
    applyColors(uniforms, colorsRef.current);
    // Premultiplied output on a premultiplied canvas: ogl blends ONE, ONE_MINUS_SRC_ALPHA.
    const program = new Program(gl, { vertex, fragment, transparent: true, uniforms });
    const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

    let time = 0;
    const render = () => {
      uniforms.iTime.value = time;
      renderer.render({ scene: mesh });
    };

    const resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      // ogl sizes the buffer at w*dpr x h*dpr and the CSS box at w x h.
      renderer.setSize(w, h);
      const dpr = renderer.dpr;
      // Circle through the peak (w/2, peak*h) and both side points (0 and w, sides*h), in CSS px from the top;
      // on narrow screens it grows until the centre is below the fold.
      const drop = (sides - peak) * h;
      const radius = Math.max(((w * w) / 4 + drop * drop) / (2 * drop), (1.06 - peak) * h);
      const centerY = peak * h + radius;
      uniforms.iResolution.value = [gl.canvas.width, gl.canvas.height, 1];
      // GL fragment coordinates run up from the bottom edge.
      uniforms.uCenter.value = [(w / 2) * dpr, (h - centerY) * dpr];
      uniforms.uRadius.value = radius * dpr;
      uniforms.uDpr.value = dpr;
      render();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let frame = 0;
    let last = 0;
    const loop = (ms: number) => {
      if (last) time += Math.min(ms - last, 100) * 0.001;
      last = ms;
      render();
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (!still && !frame && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(loop);
      }
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    updateRef.current = (c) => {
      applyColors(uniforms, c);
      if (!frame) render();
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      updateRef.current = null;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      observer.disconnect();
      gl.canvas.remove();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [peak, sides, still]);

  return <div ref={ref} aria-hidden="true" className={cn("pointer-events-none", className)} />;
}
