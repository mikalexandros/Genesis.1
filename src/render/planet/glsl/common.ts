/**
 * Shared GLSL ES 3.00 building blocks for the planet module (bake passes and runtime shaders).
 *
 * Every helper is prefixed with `g` so the chunks can be pasted into a three.js ShaderMaterial
 * (which injects its own `saturate`, `luminance`, `PI`, ...) without name clashes.
 */

export const GLSL_PRECISION = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp samplerCube;
precision highp sampler3D;
`;

export const GLSL_MATH = /* glsl */ `
#define G_PI 3.141592653589793
#define G_TAU 6.283185307179586

float gSat(float x) { return clamp(x, 0.0, 1.0); }
vec3 gSat3(vec3 x) { return clamp(x, 0.0, 1.0); }
float gLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
/** Linear step: 0 at a, 1 at b (a may be greater than b). */
float gLin(float a, float b, float x) { return clamp((x - a) / (b - a), 0.0, 1.0); }
float gPow2(float x) { return x * x; }

/** Rotate v about the +Y axis by angle a (right-handed). */
vec3 gRotY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

/** Rodrigues rotation of v about unit axis k. */
vec3 gRotAxis(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

/** Any unit vector perpendicular to n. */
vec3 gPerp(vec3 n) {
  vec3 a = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  return normalize(cross(a, n));
}

/** Interleaved gradient noise (Jimenez) - cheap screen-space dither in [0,1). */
float gIGN(vec2 px) {
  return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}
`;

/**
 * Integer-hash lattice noise. Deterministic across GPUs (no sin-hash), seeded.
 * Amplitudes are never normalised by octave count, so a coarse bake and a full bake of the
 * same field agree on every feature the coarse one can resolve.
 */
export const GLSL_NOISE = /* glsl */ `
// Always 0 (never set: GLSL initialises uniforms to 0). Added to loop bounds so Direct3D's shader
// compiler (ANGLE on Windows) keeps real loops instead of unrolling them: fully unrolled nested noise
// loops (crater fields, vortices, Worley cells) took the compiler minutes, froze the browser's GPU
// process right after "Start empire" and crashed the tab.
uniform int gLoopZero;
uint gHashU(ivec3 p, uint s) {
  uint h = (uint(p.x) * 0x8da6b343u) ^ (uint(p.y) * 0xd8163841u) ^ (uint(p.z) * 0xcb1ab31fu) ^ (s * 0x9e3779b9u + 0x7f4a7c15u);
  h ^= h >> 15; h *= 0x2c1b3c6du;
  h ^= h >> 12; h *= 0x297a2d39u;
  h ^= h >> 15;
  return h;
}
float gHash1(ivec3 p, uint s) { return float(gHashU(p, s) >> 8) * (1.0 / 16777216.0); }
vec3 gHash3(ivec3 p, uint s) {
  uint h = gHashU(p, s);
  uint k = h * 0x9e3779b9u + 0x632be5abu; k ^= k >> 16; k *= 0x85ebca6bu; k ^= k >> 13;
  return vec3(float(h & 0xffffu), float(h >> 16), float(k & 0xffffu)) * (1.0 / 65535.0);
}
/** Seed-only hashes (per-body random constants). */
float gSeed1(uint s, uint i) { return gHash1(ivec3(int(i), 17, 91), s); }
vec3 gSeed3(uint s, uint i) { return gHash3(ivec3(int(i), 29, 53), s); }

vec3 gGrad(ivec3 p, uint s) {
  vec3 r = gHash3(p, s) * 2.0 - 1.0;
  return r * inversesqrt(dot(r, r) + 1e-4);
}

/** 3D gradient noise, roughly in [-1, 1] (sigma ~ 0.3). */
float gNoise(vec3 x, uint s) {
  vec3 i = floor(x);
  vec3 f = x - i;
  ivec3 p = ivec3(i);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float va = dot(gGrad(p, s), f);
  float vb = dot(gGrad(p + ivec3(1, 0, 0), s), f - vec3(1.0, 0.0, 0.0));
  float vc = dot(gGrad(p + ivec3(0, 1, 0), s), f - vec3(0.0, 1.0, 0.0));
  float vd = dot(gGrad(p + ivec3(1, 1, 0), s), f - vec3(1.0, 1.0, 0.0));
  float ve = dot(gGrad(p + ivec3(0, 0, 1), s), f - vec3(0.0, 0.0, 1.0));
  float vf = dot(gGrad(p + ivec3(1, 0, 1), s), f - vec3(1.0, 0.0, 1.0));
  float vg = dot(gGrad(p + ivec3(0, 1, 1), s), f - vec3(0.0, 1.0, 1.0));
  float vh = dot(gGrad(p + ivec3(1, 1, 1), s), f - vec3(1.0, 1.0, 1.0));
  return 1.7 * mix(mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y), mix(mix(ve, vf, u.x), mix(vg, vh, u.x), u.y), u.z);
}

/** Gradient noise with analytic derivatives: x = value, yzw = d/dx. Optional lattice period (0 = none). */
vec4 gNoiseD(vec3 x, uint s, int period) {
  vec3 i = floor(x);
  vec3 f = x - i;
  ivec3 p = ivec3(i);
  ivec3 q = p + 1;
  if (period > 0) {
    // Never a literal 0 divisor: Direct3D's shader compiler (ANGLE on Windows) folds the modulo for
    // gNoiseD(..., 0) even inside this dead branch, fails with "integer divide by zero" and the
    // browser loses the WebGL context.
    int m = max(period, 1);
    p = ((p % m) + m) % m;
    q = ((q % m) + m) % m;
  }
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec3 ga = gGrad(ivec3(p.x, p.y, p.z), s);
  vec3 gb = gGrad(ivec3(q.x, p.y, p.z), s);
  vec3 gc = gGrad(ivec3(p.x, q.y, p.z), s);
  vec3 gd = gGrad(ivec3(q.x, q.y, p.z), s);
  vec3 ge = gGrad(ivec3(p.x, p.y, q.z), s);
  vec3 gf = gGrad(ivec3(q.x, p.y, q.z), s);
  vec3 gg = gGrad(ivec3(p.x, q.y, q.z), s);
  vec3 gh = gGrad(ivec3(q.x, q.y, q.z), s);
  float va = dot(ga, f);
  float vb = dot(gb, f - vec3(1.0, 0.0, 0.0));
  float vc = dot(gc, f - vec3(0.0, 1.0, 0.0));
  float vd = dot(gd, f - vec3(1.0, 1.0, 0.0));
  float ve = dot(ge, f - vec3(0.0, 0.0, 1.0));
  float vf = dot(gf, f - vec3(1.0, 0.0, 1.0));
  float vg = dot(gg, f - vec3(0.0, 1.0, 1.0));
  float vh = dot(gh, f - vec3(1.0, 1.0, 1.0));
  float k0 = va - vb - vc + vd;
  float k1 = va - vc - ve + vg;
  float k2 = va - vb - ve + vf;
  float k3 = -va + vb + vc - vd + ve - vf - vg + vh;
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.z * (ve - va) + u.x * u.y * k0 + u.y * u.z * k1 + u.z * u.x * k2 + u.x * u.y * u.z * k3;
  vec3 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga)
    + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf)
    + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
    + du * (vec3(vb, vc, ve) - va + u.yzx * vec3(k0, k1, k2) + u.zxy * vec3(k2, k0, k1) + u.yzx * u.zxy * k3);
  return 1.7 * vec4(v, d);
}

/**
 * Number of octaves (from base frequency f0, lacunarity lac) a texel of angular size ta can resolve:
 * only octaves whose wavelength spans at least ~2.2 texels are kept (0 if even the first aliases).
 */
int gOctaves(float f0, float lac, float ta, int maxOct) {
  float r = 1.0 / (f0 * ta * 2.2);
  if (r < 1.0) return 0;
  return min(int(floor(log2(r) / log2(lac))) + 1, maxOct);
}

float gFbm(vec3 p, int oct, float lac, float gain, uint s) {
  float a = 0.5, v = 0.0;
  for (int i = 0; i < oct + gLoopZero; i++) {
    v += a * gNoise(p, s + uint(i) * 7919u);
    p = p * lac + vec3(17.31, 9.17, 23.71);
    a *= gain;
  }
  return v;
}

/** Ridged multifractal, 0..~1, sharp crests. */
float gRidged(vec3 p, int oct, float lac, float gain, uint s) {
  float a = 0.5, v = 0.0, w = 1.0;
  for (int i = 0; i < oct + gLoopZero; i++) {
    float n = 1.0 - abs(gNoise(p, s + uint(i) * 6151u));
    n *= n;
    v += a * n * w;
    w = clamp(n * 1.5, 0.0, 1.0);
    p = p * lac + vec3(5.71, 31.13, 11.93);
    a *= gain;
  }
  return v;
}

/** fbm whose high octaves are damped on steep slopes - reads as eroded terrain. Returns value in ~[-1,1]. */
float gErodedFbm(vec3 p, int oct, float lac, float gain, uint s) {
  float a = 0.5, v = 0.0;
  vec3 d = vec3(0.0);
  for (int i = 0; i < oct + gLoopZero; i++) {
    vec4 n = gNoiseD(p, s + uint(i) * 4447u, 0);
    d += n.yzw * a;
    v += a * n.x / (1.0 + 1.6 * dot(d, d));
    p = p * lac + vec3(13.37, 7.77, 19.19);
    a *= gain;
  }
  return v;
}

/** Vector fbm for domain warping. */
vec3 gWarp(vec3 p, int oct, uint s) {
  return vec3(
    gFbm(p, oct, 2.0, 0.5, s),
    gFbm(p + vec3(31.4, 15.9, 26.5), oct, 2.0, 0.5, s + 101u),
    gFbm(p + vec3(-11.2, 47.1, 8.3), oct, 2.0, 0.5, s + 211u));
}
`;

/** GL cube-map face parametrisation used by every bake pass. */
export const GLSL_CUBE = /* glsl */ `
/** Direction (not normalised) for face index 0..5 (+X,-X,+Y,-Y,+Z,-Z) and st in [0,1]^2 - the GL cube map convention. */
vec3 gFaceDir(int face, vec2 st) {
  vec2 c = st * 2.0 - 1.0;
  if (face == 0) return vec3(1.0, -c.y, -c.x);
  if (face == 1) return vec3(-1.0, -c.y, c.x);
  if (face == 2) return vec3(c.x, 1.0, c.y);
  if (face == 3) return vec3(c.x, -1.0, -c.y);
  if (face == 4) return vec3(c.x, -c.y, 1.0);
  return vec3(-c.x, -c.y, -1.0);
}
`;

/** Body-fixed frame <-> equirectangular mapping (must match src/core/geo.ts). */
export const GLSL_GEO = /* glsl */ `
/** dir (unit) -> equirect uv: u = (lon+180)/360, v = (90-lat)/180. */
vec2 gDirToUV(vec3 d) {
  float lon = atan(-d.z, d.x);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  return vec2(lon / G_TAU + 0.5, 0.5 - lat / G_PI);
}
`;

/** Standard full-screen-triangle vertex shader for bake passes (RawShaderMaterial, GLSL3). */
export const BAKE_VERTEX = /* glsl */ `
in vec3 position;
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
