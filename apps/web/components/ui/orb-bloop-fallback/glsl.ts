/**
 * Fallback only, for browsers without WebGPU: a look-alike, not the original
 * shader (that is orb-bloop-utils/bloop-wgsl.ts, drawn by orb-bloop.tsx).
 *
 * The bloop: a soft orb with layered color bands that drift through each
 * other, a watercolor grain and pooled pigment at the rim, and a slow
 * breath. Each state moves differently: idle drifts and breathes, listen
 * breathes deeper with a brighter core, think swirls a ring of the light
 * color around the middle and speeds the bands, speak ripples the edge with
 * the audio level. Written for this repo (WebGL2, GLSL ES 3.00); colors are
 * premultiplied by alpha.
 */

export const BLOOP_VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const BLOOP_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uSeed;
uniform vec3 uMain;
uniform vec3 uLow;
uniform vec3 uMid;
uniform vec3 uHigh;
uniform vec4 uState;     // listen, think, speak, seconds in the state
uniform float uLevel;    // audio or ambient level, 0..1
uniform vec4 uAvg;       // smoothed levels: all, low, mid, high
uniform float uWater;    // watercolor strength
uniform float uWaterT;   // watercolor drift time (0 when still)
out vec4 outColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y) * 2.0;
  float t = uTime;
  float listen = uState.x, think = uState.y, speak = uState.z;
  float ease = smoothstep(0.0, 0.6, uState.w);
  listen *= ease; think *= ease; speak *= ease;

  float speed = 0.22 + think * 0.9 + speak * 0.45 + uAvg.x * 0.6;
  float breathe = 0.5 + 0.5 * sin(t * (1.1 + listen * 1.4));
  float r = length(uv);
  float ang = atan(uv.y, uv.x);
  float edge = 0.84 + 0.025 * breathe + listen * 0.03 * breathe
    + 0.018 * sin(ang * 3.0 + t * speed * 2.0)
    + think * 0.02 * sin(ang * 5.0 - t * 3.0)
    + speak * (0.02 + 0.06 * uLevel) * sin(ang * 4.0 + t * 8.0);
  float aa = 2.5 / min(uRes.x, uRes.y);
  float mask = 1.0 - smoothstep(edge - aa, edge + aa, r);
  if (mask <= 0.0) { outColor = vec4(0.0); return; }

  vec2 q = uv * 1.25 + vec2(uSeed, uSeed * 0.37);
  vec2 warp = vec2(fbm(q + t * speed * 0.6), fbm(q - t * speed * 0.5 + 3.1));
  float f = fbm(q * 1.2 + warp * 2.2 + vec2(t * speed * 0.3, -t * speed * 0.2));
  float bands = 0.5 + 0.5 * sin(uv.y * 2.4 + uv.x * 0.8 + f * 3.6 + t * speed * 0.8);

  vec3 col = mix(uLow, uMid, smoothstep(0.2, 0.62, f));
  col = mix(col, uHigh, smoothstep(0.5, 0.95, bands * f * 1.7) * (0.75 + 0.5 * uAvg.w));
  col = mix(col, uMain, 0.3 * smoothstep(0.2, 1.0, 1.0 - r) + 0.15 * uAvg.y);

  float ring = smoothstep(0.12, 0.0, abs(r - 0.5 - 0.07 * sin(ang * 2.0 + t * 4.0)));
  col += uHigh * think * 0.35 * ring;
  col = mix(col, uMain * 1.15, listen * 0.25 * breathe * (1.0 - r));
  col += uHigh * speak * 0.25 * uLevel * (1.0 - r);

  float grain = fbm(uv * 9.0 + vec2(uSeed * 3.0) + uWaterT * 0.05);
  float pool = smoothstep(0.72, 1.0, r / edge);
  col *= 1.0 - uWater * (0.12 * grain + 0.2 * pool);
  col += uWater * 0.07 * (grain - 0.5);

  float spec = smoothstep(0.6, 0.0, length(uv - vec2(-0.3, 0.38)));
  col += 0.22 * spec;
  col *= 1.0 - 0.22 * smoothstep(0.55, 1.0, r / edge);

  outColor = vec4(clamp(col, 0.0, 1.0) * mask, mask);
}
`;
