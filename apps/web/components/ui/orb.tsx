"use client";

import { useEffect, useRef } from "react";
import { Mesh, Program, Renderer, Triangle } from "ogl";
import { cn } from "@/lib/utils";

/**
 * A huge glowing orb ring, drawn with ogl. The noise and light falloff come
 * from the ogl "Orb" shader (React Bits); the colouring is recomposed for a
 * light page: a dark rim, warm orange and red on the left, deep blue on the
 * right, and a clear interior that shows the page through.
 *
 * The ring's centre sits below the canvas so only the top arch shows: it
 * peaks at `peak` of the height and meets the side edges at `sides` of it
 * (higher on narrow screens, where the centre is kept below the fold).
 */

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
  uniform float hue;
  varying vec2 vUv;

  vec3 rgb2yiq(vec3 c) {
    return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312)));
  }
  vec3 yiq2rgb(vec3 c) {
    return vec3(c.x + 0.956 * c.y + 0.621 * c.z, c.x - 0.272 * c.y - 0.647 * c.z, c.x - 1.106 * c.y + 1.703 * c.z);
  }
  vec3 adjustHue(vec3 color, float hueDeg) {
    float a = hueDeg * 3.14159265 / 180.0;
    vec3 yiq = rgb2yiq(color);
    float i = yiq.y * cos(a) - yiq.z * sin(a);
    float q = yiq.y * sin(a) + yiq.z * cos(a);
    return yiq2rgb(vec3(yiq.x, i, q));
  }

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

  float light1(float intensity, float attenuation, float dist) {
    return intensity / (1.0 + dist * attenuation);
  }

  // Warm on the left, deep blue on the right, near black at the top.
  const vec3 warmOuter = vec3(0.86, 0.10, 0.08);
  const vec3 warmInner = vec3(1.00, 0.52, 0.10);
  const vec3 coolOuter = vec3(0.04, 0.12, 0.62);
  const vec3 coolInner = vec3(0.16, 0.46, 1.00);
  const vec3 rimColor = vec3(0.04, 0.04, 0.06);
  const float noiseScale = 0.65;

  void main() {
    vec2 frag = vUv * iResolution.xy;
    vec2 uv = (frag - uCenter) / uRadius;
    float len = length(uv);

    // Only a band around the ring has anything to draw.
    if (abs(len - 1.0) > 0.3) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float side = uv.x / max(len, 1e-4);
    float n0 = snoise3(vec3(uv * noiseScale * 2.0, iTime * 0.25)) * 0.5 + 0.5;
    float r0 = 1.0 + (n0 - 0.5) * 0.035;
    float inside = r0 - len; // > 0 inside the ring

    // The glow drifts slowly around the arch.
    float drift = sin(iTime * 0.35) * 0.05;
    float warmW = smoothstep(-0.08, 0.45, -side + drift);
    float coolW = smoothstep(-0.08, 0.45, side - drift);

    // Colour band just inside the rim: outer tone at the rim, inner tone and then white deeper in.
    float bandW = 0.1 + n0 * 0.03;
    float t = clamp(inside / bandW, 0.0, 1.0);
    vec3 warm = mix(warmOuter, warmInner, smoothstep(0.0, 0.7, t));
    vec3 cool = mix(coolOuter, coolInner, smoothstep(0.0, 0.7, t));
    vec3 tone = adjustHue(warm, hue) * warmW + adjustHue(cool, hue) * coolW;
    float toneAmt = (warmW + coolW) * smoothstep(-0.005, 0.02, inside) * (1.0 - smoothstep(0.35, 1.0, t));
    toneAmt *= light1(1.0, 2.0, abs(inside - bandW * 0.3)) * 1.25;

    // The dark rim: a soft line on the ring, strongest at the top.
    float rim = smoothstep(0.03, 0.0, abs(inside + 0.004)) * (0.55 + 0.45 * (1.0 - warmW - coolW));

    // A bright shimmer travelling along the inner edge.
    float sweep = cos(atan(uv.y, uv.x) * 3.0 - iTime * 0.6) * 0.5 + 0.5;
    float shimmer = smoothstep(0.06, 0.0, abs(inside - bandW * 0.55)) * sweep * 0.18 * (warmW + coolW);

    vec3 col = mix(rimColor, tone, clamp(toneAmt / max(toneAmt + rim, 1e-4), 0.0, 1.0));
    col = mix(col, vec3(1.0), shimmer);
    float alpha = clamp(max(rim, toneAmt) + shimmer * 0.5, 0.0, 1.0);

    // A soft haze outside the ring so the rim melts into the page.
    alpha *= smoothstep(0.09, 0.0, -inside);

    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

type OrbProps = {
  className?: string;
  /** Hue shift in degrees for the ring's colours. */
  hue?: number;
  /** Where the arch peaks, as a fraction of the height from the top. */
  peak?: number;
  /** Where the arch meets the side edges, as a fraction of the height. */
  sides?: number;
  /** Render one still frame instead of animating. */
  still?: boolean;
};

export default function Orb({ className, hue = 0, peak = 0.12, sides = 0.62, still = false }: OrbProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;

    const renderer = new Renderer({ alpha: true, premultipliedAlpha: true, antialias: false, dpr: Math.min(window.devicePixelRatio || 1, 2) });
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.canvas.style.width = "100%";
    gl.canvas.style.height = "100%";
    gl.canvas.style.display = "block";
    container.appendChild(gl.canvas);

    const program = new Program(gl, {
      vertex,
      fragment,
      transparent: true,
      uniforms: {
        iTime: { value: 0 },
        iResolution: { value: new Float32Array([1, 1, 1]) },
        uCenter: { value: new Float32Array([0, 0]) },
        uRadius: { value: 1 },
        hue: { value: hue },
      },
    });
    const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

    const render = (ms: number) => {
      program.uniforms.iTime.value = ms * 0.001;
      renderer.render({ scene: mesh });
    };

    const resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      const dpr = renderer.dpr;
      // Circle through the peak (w/2, peak*h) and both side points (0 and w, sides*h), in CSS px from the top.
      const drop = (sides - peak) * h;
      // On narrow screens that circle would centre on screen; grow it until the centre is below the fold.
      const radius = Math.max(((w * w) / 4 + drop * drop) / (2 * drop), (1.06 - peak) * h);
      const centerY = peak * h + radius;
      program.uniforms.iResolution.value = new Float32Array([gl.canvas.width, gl.canvas.height, gl.canvas.width / gl.canvas.height]);
      // GL fragment coordinates run up from the bottom edge.
      program.uniforms.uCenter.value = new Float32Array([(w / 2) * dpr, (h - centerY) * dpr]);
      program.uniforms.uRadius.value = radius * dpr;
      if (still) render(0);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let frame = 0;
    const loop = (ms: number) => {
      render(ms);
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (!still && !frame && !document.hidden) frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    if (still) render(0);
    else start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      observer.disconnect();
      gl.canvas.remove();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [hue, peak, sides, still]);

  return <div ref={ref} aria-hidden="true" className={cn("pointer-events-none", className)} />;
}
