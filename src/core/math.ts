/**
 * Small numeric helpers shared by the simulation, the renderer and the UI.
 * Everything here is pure and allocation-free.
 */

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of lerp, unclamped. Returns 0 when the range is empty. */
export function invLerp(a: number, b: number, x: number): number {
  return a === b ? 0 : (x - a) / (b - a);
}

/** Hermite smoothstep: 0 below `edge0`, 1 above `edge1`, smooth in between. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01(invLerp(edge0, edge1, x));
  return t * t * (3 - 2 * t);
}

/** `fallback` when x is NaN or ±Infinity. */
export function finiteOr(x: number, fallback: number): number {
  return Number.isFinite(x) ? x : fallback;
}

/**
 * Exact solution of dx/dt = rate · (target − x) after `dt`.
 * Stable for any step size: never overshoots the target.
 */
export function relax(x: number, target: number, rate: number, dt: number): number {
  return target + (x - target) * Math.exp(-rate * dt);
}

/** (1 − e^(−z)) / z, continuous through z = 0 (where it equals 1). */
export function expRel(z: number): number {
  return Math.abs(z) < 1e-9 ? 1 - z / 2 : -Math.expm1(-z) / z;
}

/**
 * Exact solution of dx/dt = inflow − rate · x after `dt` (a leaky reservoir).
 * With rate = 0 it degenerates to x + inflow · dt.
 */
export function integrateLeaky(x: number, inflow: number, rate: number, dt: number): number {
  return x * Math.exp(-rate * dt) + inflow * dt * expRel(rate * dt);
}

/**
 * Smooth minimum of two positive quantities (a p-norm). The result is always ≤ min(a, b)
 * and approaches it as `p` grows or the two values move apart.
 */
export function softMin(a: number, b: number, p = 6): number {
  if (!(a > 0) || !(b > 0)) return 0;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  // Factor out the smaller value so huge inputs cannot overflow.
  return lo / Math.pow(1 + Math.pow(lo / hi, p), 1 / p);
}

/** Round to `digits` significant figures. */
export function roundSig(x: number, digits: number): number {
  if (x === 0 || !Number.isFinite(x)) return x;
  return Number(x.toPrecision(Math.max(1, Math.min(21, digits))));
}

/** Round to the nearest multiple of `step` (step > 0). */
export function roundTo(x: number, step: number): number {
  return Math.round(x / step) * step;
}
