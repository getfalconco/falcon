/** Means with month-clustered standard errors, least squares, and the t distribution. Pure. */
const LG = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
function gammaln(x: number): number {
  let y = x;
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let s = 1.000000000190015;
  for (const c of LG) s += c / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function betacf(a: number, b: number, x: number): number {
  let c = 1, d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d);
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return h;
}
export function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
/** Two-sided p value. */
export const tP = (t: number, df: number): number => betai(df / 2, 0.5, df / (df + t * t));
/** The t with two-sided tail probability `p`. */
export function tQ(p: number, df: number): number {
  let lo = 0, hi = 1000;
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tP(m, df) > p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
export const mean = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0) / x.length;
export function median(x: readonly number[]): number { const s = [...x].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2; }
export const sd = (x: readonly number[]): number => { const m = mean(x); return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)); };

function solve(A: number[][], b: number[][]): number[][] {
  const n = A.length, M = A.map((r, i) => [...r, ...b[i]!]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r]![i]!) > Math.abs(M[p]![i]!)) p = r;
    [M[i], M[p]] = [M[p]!, M[i]!];
    const d = M[i]![i]!;
    if (Math.abs(d) < 1e-14) throw new Error("singular");
    for (let c = i; c < M[i]!.length; c++) M[i]![c]! /= d;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r]![i]!; for (let c = i; c < M[r]!.length; c++) M[r]![c]! -= f * M[i]![c]!; }
  }
  return M.map((r) => r.slice(n));
}
export type Fit = { beta: number[]; se: number[]; t: number[]; p: number[]; df: number; n: number; clusters: number; lo: number[]; hi: number[] };
/**
 * Least squares with cluster-robust errors (CR1: G/(G-1) * (N-1)/(N-k)) and
 * a t distribution with G-1 degrees of freedom.
 */
export function clusteredOls(X: readonly number[][], y: readonly number[], cluster: readonly string[]): Fit {
  const n = y.length, k = X[0]!.length;
  const XtX = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => X.reduce((a, r) => a + r[i]! * r[j]!, 0)));
  const inv = solve(XtX, XtX.map((_, i) => XtX.map((_, j) => (i === j ? 1 : 0))));
  const Xty = Array.from({ length: k }, (_, i) => X.reduce((a, r, m) => a + r[i]! * y[m]!, 0));
  const beta = inv.map((r) => r.reduce((a, v, j) => a + v * Xty[j]!, 0));
  const by = new Map<string, number[]>();
  for (let m = 0; m < n; m++) {
    const e = y[m]! - X[m]!.reduce((a, v, j) => a + v * beta[j]!, 0);
    const s = by.get(cluster[m]!) ?? Array(k).fill(0);
    for (let j = 0; j < k; j++) s[j]! += X[m]![j]! * e;
    by.set(cluster[m]!, s);
  }
  const G = by.size;
  const c = (G / (G - 1)) * ((n - 1) / (n - k));
  const meat = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => [...by.values()].reduce((a, s) => a + s[i]! * s[j]!, 0)));
  const V = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => { let a = 0; for (let p = 0; p < k; p++) for (let q = 0; q < k; q++) a += inv[i]![p]! * meat[p]![q]! * inv[q]![j]!; return c * a; }));
  const se = V.map((r, i) => Math.sqrt(r[i]!));
  const df = G - 1;
  const q = G > 1 ? tQ(0.05, df) : NaN;
  const t = beta.map((b, i) => b / se[i]!);
  return { beta, se, t, p: t.map((x) => tP(x, df)), df, n, clusters: G, lo: beta.map((b, i) => b - q * se[i]!), hi: beta.map((b, i) => b + q * se[i]!) };
}
/** Smallest true mean found with 80% power in a two-sided 5% test. */
export const mde = (se: number, df: number): number => (tQ(0.05, df) + tQ(0.4, df)) * se;
