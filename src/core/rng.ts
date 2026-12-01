/**
 * Deterministic pseudo-random numbers for the simulation.
 *
 * The generator is sfc32 (Small Fast Counting, 32-bit): four uint32 words of state that live
 * inside `GameState.rng` as plain JSON. Every function takes the state tuple and advances it in
 * place, so "same seed + same sequence of calls" always gives the same numbers — in the browser,
 * in Node and after a save/load round trip.
 */

/** Four unsigned 32-bit integers. */
export type RngState = [number, number, number, number];

/** 32-bit FNV-1a hash of a string (UTF-16 code units). Stable across platforms. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Combine a 32-bit hash with another integer (for per-object sub-seeds). */
export function mixSeed(a: number, b: number): number {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Build a well-mixed generator state from an arbitrary seed string. */
export function seedRng(seed: string): RngState {
  // xmur3-style string mixer: produces a stream of 32-bit values from the text.
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  const word = (): number => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
  const state: RngState = [word(), word(), word(), word()];
  // sfc32 needs a non-degenerate counter and a short warm-up to decorrelate similar seeds.
  state[3] = (state[3] | 1) >>> 0;
  for (let i = 0; i < 15; i++) nextUint32(state);
  return state;
}

/** True when `value` is a structurally valid generator state. */
export function isRngState(value: unknown): value is RngState {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((w) => typeof w === 'number' && Number.isInteger(w) && w >= 0 && w <= 0xffffffff)
  );
}

/** Next unsigned 32-bit integer. */
export function nextUint32(s: RngState): number {
  let a = s[0] | 0;
  let b = s[1] | 0;
  let c = s[2] | 0;
  let d = s[3] | 0;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  s[0] = a >>> 0;
  s[1] = b >>> 0;
  s[2] = c >>> 0;
  s[3] = d >>> 0;
  return t >>> 0;
}

/** Uniform float in [0, 1). */
export function nextFloat(s: RngState): number {
  return nextUint32(s) / 4294967296;
}

/** Uniform float in [lo, hi). */
export function nextRange(s: RngState, lo: number, hi: number): number {
  return lo + (hi - lo) * nextFloat(s);
}

/** Uniform integer in [0, n). Returns 0 when n ≤ 1. */
export function nextInt(s: RngState, n: number): number {
  return n <= 1 ? 0 : Math.floor(nextFloat(s) * n);
}

/** Exponentially distributed waiting time with the given mean (always finite and > 0). */
export function nextExponential(s: RngState, mean: number): number {
  // 1 − u lies in (0, 1], so the logarithm is finite.
  return -Math.log(1 - nextFloat(s)) * mean;
}

/**
 * Index chosen with probability proportional to its weight. Non-positive and non-finite weights
 * are ignored; when no weight is usable the first index is returned.
 */
export function pickWeighted(s: RngState, weights: readonly number[]): number {
  let total = 0;
  for (const w of weights) if (w > 0 && Number.isFinite(w)) total += w;
  const roll = nextFloat(s) * total;
  if (!(total > 0)) return 0;
  let acc = 0;
  let last = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (!(w > 0) || !Number.isFinite(w)) continue;
    acc += w;
    last = i;
    if (roll < acc) return i;
  }
  return last;
}
