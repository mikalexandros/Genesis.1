/**
 * Helpers shared by the sky, the star and the orbit lines.
 */
import * as THREE from 'three';

/** Small seeded generator for placement of sky content (visual only, independent of the simulation rng). */
export function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TargetMetrics {
  width: number;
  height: number;
  /** Target pixels per CSS pixel (device pixel ratio × render scale). */
  pxScale: number;
  /** Target pixels per radian at the centre of the view. */
  pxPerRad: number;
}

const sizeTmp = new THREE.Vector2();

/**
 * Size of whatever is being rendered into right now. Screen-space-sized things (points, lines,
 * glare) read it in onBeforeRender, so they need nothing from the engine beyond the draw call.
 */
export function targetMetrics(renderer: THREE.WebGLRenderer, camera: THREE.Camera, out: TargetMetrics): TargetMetrics {
  const rt = renderer.getRenderTarget();
  if (rt) {
    out.width = rt.width;
    out.height = rt.height;
  } else {
    renderer.getDrawingBufferSize(sizeTmp);
    out.width = sizeTmp.x;
    out.height = sizeTmp.y;
  }
  const cssHeight = renderer.domElement.clientHeight || out.height / renderer.getPixelRatio();
  out.pxScale = Math.min(4, Math.max(0.5, out.height / Math.max(1, cssHeight)));
  out.pxPerRad = camera.projectionMatrix.elements[5] * out.height * 0.5;
  return out;
}

export function makeMetrics(): TargetMetrics {
  return { width: 1, height: 1, pxScale: 1, pxPerRad: 1000 };
}

/** Hash + value noise + fbm, shared by the bake and the star shaders. */
export const NOISE_GLSL = /* glsl */ `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash31(i), b = hash31(i + vec3(1, 0, 0)), c = hash31(i + vec3(0, 1, 0)), d = hash31(i + vec3(1, 1, 0));
  float e = hash31(i + vec3(0, 0, 1)), g = hash31(i + vec3(1, 0, 1)), h = hash31(i + vec3(0, 1, 1)), k = hash31(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}
float fbm(vec3 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    s += a * vnoise(p); n += a;
    p = p * 2.03 + vec3(17.1, 3.7, 9.2); a *= 0.5;
  }
  return s / n;
}
/* Ridged variant: thin bright filaments. */
float ridged(vec3 p, int octaves) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float v = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    s += a * v * v; n += a;
    p = p * 2.07 + vec3(5.3, 11.9, 2.1); a *= 0.5;
  }
  return s / n;
}
`;

/** Unit direction for an ecliptic longitude / latitude (degrees) in the engine frame (see core/geo.ts). */
export function eclipticDir(lonDeg: number, latDeg: number): THREE.Vector3 {
  const l = (lonDeg * Math.PI) / 180;
  const b = (latDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(b) * Math.cos(l), Math.sin(b), -Math.cos(b) * Math.sin(l));
}
