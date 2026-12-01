/**
 * Procedural radial ring profile -> 1D texture (rgb = particle colour, a = optical depth / tauMax).
 * Shared by the ring mesh and by the globe shader (ring shadow), so both always agree.
 */
import * as THREE from 'three';
import type { RGB, RingLook } from './look';

const N = 1024;

function hash(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 1D value noise in [0, 1]. */
function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}

/** Ringlet structure: fractal 1D noise in roughly [-1, 1], sharpened so it reads as discrete bands. */
function ringlets(seed: number, u: number, base: number, octaves: number): number {
  let a = 0.5;
  let f = base;
  let v = 0;
  for (let o = 0; o < octaves; o++) {
    v += a * (noise1(seed + o * 101, u * f) * 2 - 1);
    f *= 2.3;
    a *= 0.62;
  }
  return Math.max(-1, Math.min(1, v * 1.6));
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 1 inside [a, b] with soft edges of width e. */
const band = (a: number, b: number, e: number, x: number) => smooth(a - e, a + e, x) * (1 - smooth(b - e, b + e, x));

interface Sample {
  tau: number;
  color: RGB;
}

/** Saturn: C ring, B ring, Cassini division, A ring with the Encke gap, F ring. u spans 74,500 .. 140,220 km. */
function saturn(seed: number, u: number): Sample {
  const fine = ringlets(seed, u, 60, 5);
  const coarse = ringlets(seed + 7, u, 14, 3);
  // Sharp, high-contrast ringlets (the B ring's "grooves"): a squared ringlet field.
  const groove = ringlets(seed + 13, u, 140, 4);
  const c = band(0.0, 0.266, 0.004, u);
  const b = band(0.266, 0.655, 0.003, u);
  const cassini = band(0.655, 0.725, 0.003, u);
  const a = band(0.725, 0.947, 0.003, u);
  const f = Math.exp(-Math.pow((u - 0.985) / 0.004, 2));
  let tau = 0;
  // C ring: faint, with a few denser "plateaus".
  const plateau = smooth(0.55, 0.75, noise1(seed + 21, u * 40));
  tau += c * (0.05 + 0.08 * u / 0.266) * (1 + 0.6 * fine + 2.2 * plateau);
  // B ring: B1 moderately dense, B2..B4 opaque and strongly structured.
  tau += b * (0.75 + 1.7 * smooth(0.27, 0.45, u)) * (1 + 0.5 * fine + 0.3 * coarse + 0.35 * groove * Math.abs(groove));
  // Cassini division: dark gap with a few faint ringlets and a sharp inner edge (Huygens ringlet).
  tau += cassini * 0.05 * (1 + 1.2 * Math.max(0, fine)) * smooth(0.657, 0.668, u);
  tau += 0.5 * Math.exp(-Math.pow((u - 0.6605) / 0.0015, 2));
  tau += a * (0.62 - 0.22 * smooth(0.73, 0.94, u)) * (1 + 0.18 * fine + 0.12 * coarse);
  tau *= 1 - 0.97 * Math.exp(-Math.pow((u - 0.899) / 0.0028, 2));   // Encke gap
  tau *= 1 - 0.9 * Math.exp(-Math.pow((u - 0.9435) / 0.0012, 2));   // Keeler gap
  tau += f * 0.12;
  // Particle colours (single-scattering albedo x tint): the B ring a pale salmon-tan, the A ring greyer,
  // the C ring and the Cassini division darker and more neutral (dirtier, less ice).
  const cC: RGB = [0.36, 0.33, 0.30];
  const cB: RGB = [0.74, 0.62, 0.47];
  const cD: RGB = [0.38, 0.35, 0.32];
  const cA: RGB = [0.64, 0.59, 0.52];
  const w = [c, b, cassini, a + f];
  const cols = [cC, cB, cD, cA];
  const sum = w[0]! + w[1]! + w[2]! + w[3]! || 1;
  const color: RGB = [0, 0, 0];
  for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) color[j]! += (cols[k]![j]! * w[k]!) / sum;
  // Denser ringlets are brighter and a touch warmer; sparse ones dustier.
  const tint = 1 + 0.09 * fine + 0.06 * groove;
  return { tau, color: [color[0] * tint, color[1] * tint, color[2] * (tint - 0.02)] };
}

/** A few broad seeded bands with gaps and fine structure. */
function generic(seed: number, u: number, base: RGB): Sample {
  const fine = ringlets(seed, u, 50, 5);
  const broad = noise1(seed + 3, u * 5.0 + 0.5);
  const gaps = noise1(seed + 5, u * 9.0);
  let tau = smooth(0.25, 0.65, broad) * (1 + 0.5 * fine);
  tau *= smooth(0.12, 0.22, gaps);
  tau *= band(0.0, 1.0, 0.01, u);
  const shade = 0.8 + 0.25 * noise1(seed + 9, u * 7.0);
  return { tau, color: [base[0] * shade, base[1] * shade, base[2] * shade] };
}

/** Uranus-like: a handful of narrow dark ringlets, the outermost the widest. */
function narrow(seed: number, u: number, base: RGB): Sample {
  let tau = 0;
  const count = 9;
  for (let k = 0; k < count; k++) {
    const pos = 0.06 + (0.84 * (k + hash(seed, k + 20) * 0.7)) / count;
    const width = 0.0035 + 0.004 * hash(seed, k + 40);
    tau += (0.35 + 0.5 * hash(seed, k + 60)) * Math.exp(-Math.pow((u - pos) / width, 2));
  }
  tau += 1.0 * Math.exp(-Math.pow((u - 0.975) / 0.012, 2));
  // Narrow ringlets are dark, carbon-coated debris (albedo a few per cent): faint threads, not chalk lines.
  return { tau, color: [base[0] * 0.55, base[1] * 0.55, base[2] * 0.55] };
}

export function createRingTexture(look: RingLook): THREE.DataTexture {
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N;
    const s = look.style === 'saturn' ? saturn(look.seed, u) : look.style === 'narrow' ? narrow(look.seed, u, look.color) : generic(look.seed, u, look.color);
    // Profiles are authored in optical depth; the texture stores tau / tauMax with headroom at 1.
    const a = look.style === 'saturn' ? s.tau / 2.6 : s.tau;
    data[i * 4] = Math.round(255 * Math.min(1, Math.max(0, s.color[0])));
    data[i * 4 + 1] = Math.round(255 * Math.min(1, Math.max(0, s.color[1])));
    data[i * 4 + 2] = Math.round(255 * Math.min(1, Math.max(0, s.color[2])));
    data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, a)));
  }
  const t = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
