/**
 * Earth bake shaders.
 *
 * Stage 0 - "prep" passes in equirect space (once per asset load):
 *   masks  (RGBA8)       r water, g snow/ice fraction, b ocean brightness (bathymetry proxy) * water, a city lights
 *   land   (sRGB8+A)     ice-free land colour premultiplied by coverage -> its mip chain is a push-pull
 *                        pyramid used to extrapolate ground colour under ice and across coastlines
 *   aux    (RGBA8)       r lake (inland water above sea level), g rivers, b terrain roughness
 *
 * Stage 1 - "fields" cube (RGBA16F): r unified height (km, sea floor negative), g ice margin (deg C),
 *           b inland water, a lava field.
 * Stage 2 - final cubes derived from the fields: C (encoded fields), B (normals + lights), A (colour + vegetation).
 */
import { GLSL_CUBE, GLSL_GEO, GLSL_MATH, GLSL_NOISE, GLSL_PRECISION } from './common';
import { GLSL_ENCODING } from './encoding';

/** Equirect sampling helpers (textures are uploaded unflipped: v = 0 is the north edge). */
export const GLSL_EQUIRECT_SAMPLING = /* glsl */ `
vec2 gLevelSize(vec2 size, float level) { return max(floor(size / exp2(level)), vec2(1.0)); }

/** Cubic B-spline (C2, slightly smoothing) with 4 bilinear taps at an integer mip level. */
vec4 gTexBSpline(sampler2D tex, vec2 uv, vec2 size, float level) {
  vec2 ls = gLevelSize(size, level);
  vec2 st = uv * ls - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / ls;
  vec2 p1 = (i + 1.5 + w3 / g1) / ls;
  return g0.y * (g0.x * textureLod(tex, vec2(p0.x, p0.y), level) + g1.x * textureLod(tex, vec2(p1.x, p0.y), level))
       + g1.y * (g0.x * textureLod(tex, vec2(p0.x, p1.y), level) + g1.x * textureLod(tex, vec2(p1.x, p1.y), level));
}

/** Catmull-Rom (interpolating, sharp) with 9 bilinear taps at mip 0. */
vec4 gTexCatmull(sampler2D tex, vec2 uv, vec2 size) {
  vec2 st = uv * size - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (i - 0.5) / size;
  vec2 t3 = (i + 2.5) / size;
  vec2 t12 = (i + 0.5 + w2 / w12) / size;
  vec4 r = textureLod(tex, vec2(t0.x, t0.y), 0.0) * (w0.x * w0.y)
    + textureLod(tex, vec2(t12.x, t0.y), 0.0) * (w12.x * w0.y)
    + textureLod(tex, vec2(t3.x, t0.y), 0.0) * (w3.x * w0.y)
    + textureLod(tex, vec2(t0.x, t12.y), 0.0) * (w0.x * w12.y)
    + textureLod(tex, vec2(t12.x, t12.y), 0.0) * (w12.x * w12.y)
    + textureLod(tex, vec2(t3.x, t12.y), 0.0) * (w3.x * w12.y)
    + textureLod(tex, vec2(t0.x, t3.y), 0.0) * (w0.x * w3.y)
    + textureLod(tex, vec2(t12.x, t3.y), 0.0) * (w12.x * w3.y)
    + textureLod(tex, vec2(t3.x, t3.y), 0.0) * (w3.x * w3.y);
  return max(r, vec4(0.0));
}

/** Smooth sample: bicubic when magnifying, trilinear when minifying. */
vec4 gEqSmooth(sampler2D tex, vec2 uv, vec2 size, float lod) {
  if (lod <= 0.0) return gTexBSpline(tex, uv, size, 0.0);
  return textureLod(tex, uv, lod);
}
/** Sharp sample: Catmull-Rom when magnifying, trilinear when minifying. */
vec4 gEqSharp(sampler2D tex, vec2 uv, vec2 size, float lod) {
  if (lod <= 0.0) return gTexCatmull(tex, uv, size);
  return textureLod(tex, uv, lod);
}
`;

/** Present-day climate model used to classify snow and to seed the ice-margin field. */
const GLSL_EARTH_CLIMATE = /* glsl */ `
/** Annual-mean near-surface temperature (deg C) for |sin(latitude)| s and elevation in km. */
float earthTemp(float s, float elevKm) {
  return 27.8 - 45.0 * pow(s, 2.5) - 6.5 * max(elevKm, 0.0);
}
const vec3 SNOW_LIN = vec3(0.90, 0.92, 0.95);
`;

/* ------------------------------------------------------------------ prep: masks */

export const EARTH_PREP_MASKS_FRAG = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_EQUIRECT_SAMPLING}
${GLSL_EARTH_CLIMATE}
uniform sampler2D uAlbedo;   // sRGB -> linear
uniform sampler2D uWater;    // white = water
uniform sampler2D uElev;     // 0..1 = 0..6375 m
uniform sampler2D uNight;    // raw sRGB-encoded values
uniform vec2 uInvRes;
uniform vec2 uWaterSize;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy * uInvRes;
  vec3 c = texture(uAlbedo, uv).rgb;
  float lum = gLuma(c);
  float blue = c.b / (c.r + c.g + c.b + 1e-5);

  // Water: the colour map classifies at full resolution, the (coarser) water mask arbitrates.
  float wAlb = max(smoothstep(0.42, 0.55, blue), smoothstep(0.006, 0.003, lum));
  float wMask = gTexBSpline(uWater, uv, uWaterSize, 0.0).r;
  float water = clamp(wAlb * smoothstep(0.05, 0.35, wMask) + (1.0 - wAlb) * smoothstep(0.75, 0.98, wMask), 0.0, 1.0);

  // Snow / ice: bright, unsaturated and climatically plausible.
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float sat = (mx - mn) / (mx + 1e-4);
  float s = abs(sin((0.5 - uv.y) * G_PI));
  float elevKm = texture(uElev, uv).r * 6.375;
  float cold = smoothstep(14.0, 3.0, earthTemp(s, elevKm));
  float snow = smoothstep(0.08, 0.70, lum) * smoothstep(0.35, 0.12, sat) * cold * (1.0 - water);

  // City lights: warm excess over the blue night-side base colour.
  vec3 n = texture(uNight, uv).rgb;
  float lights = clamp((n.r - 0.32 * n.b - 0.015) * 3.4, 0.0, 1.0);

  outColor = vec4(water, snow, clamp(c.g * 14.0, 0.0, 1.0) * water, lights);
}
`;

/* ------------------------------------------------------------------ prep: ice-free land colour (premultiplied) */

export const EARTH_PREP_LAND_FRAG = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_EARTH_CLIMATE}
uniform sampler2D uAlbedo;
uniform sampler2D uMasks;
uniform vec2 uInvRes;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy * uInvRes;
  vec3 c = texture(uAlbedo, uv).rgb;
  vec4 m = texture(uMasks, uv);
  // Coastal texels are contaminated by the ocean colour (JPEG, resampling): only trust land texels
  // that have no water in their neighbourhood; the pyramid extrapolates the rest.
  float nearWater = textureLod(uMasks, uv, 1.6).r;
  float land = (1.0 - m.r) * (1.0 - smoothstep(0.02, 0.35, nearWater));
  float snow = m.g;
  vec3 ground = max(c - snow * SNOW_LIN, vec3(0.0));
  float cover = land * (1.0 - snow);
  outColor = vec4(ground * land, cover);
}
`;

/* ------------------------------------------------------------------ prep: lakes, rivers, roughness */

export const EARTH_PREP_AUX_FRAG = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_EQUIRECT_SAMPLING}
uniform sampler2D uMasks;
uniform sampler2D uWater;
uniform sampler2D uElev;
uniform vec2 uInvRes;      // of this target (= elevation resolution)
uniform vec2 uWaterSize;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy * uInvRes;
  float water = textureLod(uMasks, uv, 1.0).r;

  // A lake is water whose whole neighbourhood stands above sea level (sea texels are exactly 0).
  float mn = 1.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      mn = min(mn, textureLod(uElev, uv + vec2(float(i), float(j)) * uInvRes, 0.0).r);
    }
  }
  float lake = water * step(1.5 / 255.0, mn);

  // Rivers: fractional coverage in the water mask where the colour map shows land.
  float wMask = gTexBSpline(uWater, uv, uWaterSize, 0.0).r;
  float river = clamp(wMask * 1.6, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.5, water)) * smoothstep(0.02, 0.10, wMask);

  // Roughness from the elevation gradient (metric, corrected for meridian convergence).
  float cosLat = max(cos((0.5 - uv.y) * G_PI), 0.05);
  float ex = textureLod(uElev, uv + vec2(uInvRes.x, 0.0), 0.0).r - textureLod(uElev, uv - vec2(uInvRes.x, 0.0), 0.0).r;
  float ey = textureLod(uElev, uv + vec2(0.0, uInvRes.y), 0.0).r - textureLod(uElev, uv - vec2(0.0, uInvRes.y), 0.0).r;
  float texelKm = 40030.0 * uInvRes.x;
  float slope = length(vec2(ex / cosLat, ey)) * 6.375 / (2.0 * texelKm);
  float rough = clamp(slope * 22.0, 0.0, 1.0);

  outColor = vec4(lake, river, rough, 1.0);
}
`;

/* ------------------------------------------------------------------ stage 1: fields */

const GLSL_BAKE_HEADER = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_NOISE}
${GLSL_CUBE}
${GLSL_GEO}
${GLSL_ENCODING}
uniform int uFace;
uniform float uInvSize;
/** Reference texel angle (constant over the cube so octave counts never change across face edges). */
float gTexelAngle() { return 1.5 * uInvSize; }
`;

export const EARTH_FIELDS_FRAG = /* glsl */ `
${GLSL_BAKE_HEADER}
${GLSL_EQUIRECT_SAMPLING}
${GLSL_EARTH_CLIMATE}
uniform sampler2D uMasks;
uniform sampler2D uAux;
uniform sampler2D uElev;
uniform vec2 uMasksSize;
uniform vec2 uAuxSize;
out vec4 outColor;

vec4 fieldsAt(vec3 d) {
  vec2 uv = gDirToUV(d);
  float ta = gTexelAngle();
  float polar = clamp(-log2(max(sqrt(1.0 - d.y * d.y), 0.03)) - 1.0, 0.0, 3.0);
  float lod = log2(ta * uMasksSize.x / G_TAU) + polar;

  vec4 m = gEqSmooth(uMasks, uv, uMasksSize, lod);
  vec4 aux = gEqSmooth(uAux, uv, uAuxSize, lod - 1.0);
  float elevM = gEqSmooth(uElev, uv, uAuxSize, lod - 1.0).r * 6375.0;

  // --- coastline: smooth water field + fractal breakup inside its transition band.
  float W = m.r;
  int oc = gOctaves(170.0, 2.0, ta, 5);
  float cn = gFbm(d * 170.0, oc, 2.0, 0.6, 77u);
  W = clamp(W + cn * 2.4 * W * (1.0 - W), 0.0, 1.0);

  float lake = aux.r;
  float river = aux.g;
  float seaW = W * (1.0 - lake);
  float shore = (0.5 - seaW) * 2.0;   // +1 inland ... -1 open sea, 0 at the shoreline

  // --- sea floor from the colour map's bathymetry shading.
  float bright = m.b / max(m.r, 0.05) / 14.0;
  float depthM = 70.0 * exp(80.0 * max(0.055 - bright, 0.0));
  float hSea = -depthM * pow(clamp(-shore, 0.0, 1.0), 1.3);

  // --- land: measured elevation + fractal relief where the terrain is rough.
  float rough = aux.b;
  int om = gOctaves(240.0, 2.1, ta, 5);
  float ridges = gRidged(d * 240.0 + 3.1, om, 2.1, 0.55, 191u) - 0.42;
  float undul = gFbm(d * 120.0, gOctaves(120.0, 2.0, ta, 4), 2.0, 0.5, 313u);
  float detailM = ridges * rough * 1500.0 + undul * (25.0 + 160.0 * rough);
  float hLand = max(elevM + 35.0 + detailM, 4.0) * smoothstep(0.0, 0.7, shore);

  float hM = shore > 0.0 ? hLand : hSea;

  // --- ice margin: degrees of warming needed to melt (positive) or of cooling needed to freeze (negative).
  float s = abs(d.y);
  float tNoise = gFbm(d * 9.0, gOctaves(9.0, 2.0, ta, 5), 2.0, 0.55, 401u) * 5.0;
  float T = earthTemp(s, max(hM, 0.0) * 0.001) + tNoise;
  // The North Atlantic drift keeps the Norwegian and Barents seas open.
  vec3 gulf = vec3(0.3660, 0.9272, -0.0320);   // lat 68 N, lon 5 E
  float warm = exp(-pow(acos(clamp(dot(d, gulf), -1.0, 1.0)) / 0.34, 2.0));
  float cLand = -8.0 - T;
  float cSea = -10.5 - (T + 9.0 * warm);
  const float W_ICE = 1.5;
  float mIce = W_ICE + max(cLand, 0.0) + 3.0 / (1.0 + max(-cLand, 0.0) / 3.0);
  float mNone = -W_ICE - max(-cLand, 0.0) - 3.0 / (1.0 + max(cLand, 0.0) / 3.0);
  float snow = m.g;
  float mLand = mix(mNone, W_ICE * (2.0 * snow - 1.0), smoothstep(0.0, 0.08, snow));
  mLand = mix(mLand, mIce, smoothstep(0.92, 1.0, snow));
  float margin = mix(cSea, mLand, smoothstep(-0.3, 0.3, shore));

  // --- lava field: basins flood first, a vein network glows before that.
  float veins = pow(1.0 - abs(gNoise(d * 7.0 + gWarp(d * 3.0, 2, 55u) * 0.6, 505u)), 6.0);
  float veins2 = pow(1.0 - abs(gNoise(d * 23.0, 509u)), 5.0);
  float lowland = 1.0 - smoothstep(-4.5, 3.0, hM * 0.001);
  float lava = clamp(0.5 * lowland + 0.45 * veins + 0.22 * veins2 + 0.1 * gNoise(d * 2.3, 515u), 0.0, 1.0);

  return vec4(hM * 0.001, margin, clamp(lake * W + river, 0.0, 1.0), lava);
}

void main() {
  vec4 acc = vec4(0.0);
#if SS > 1
  for (int j = 0; j < SS; j++) {
    for (int i = 0; i < SS; i++) {
      vec2 o = (vec2(float(i), float(j)) + 0.5) / float(SS) - 0.5;
      acc += fieldsAt(normalize(gFaceDir(uFace, (gl_FragCoord.xy + o) * uInvSize)));
    }
  }
  acc /= float(SS * SS);
#else
  acc = fieldsAt(normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize)));
#endif
  outColor = acc;
}
`;

/* ------------------------------------------------------------------ stage 2: derived maps (shared by Earth and procedural solids) */

/** Map C: r height (signed log), g ice margin (signed sqrt), b inland water, a lava field. */
export const DERIVE_C_FRAG = /* glsl */ `
${GLSL_BAKE_HEADER}
uniform samplerCube uFields;
out vec4 outColor;
void main() {
  vec3 d = normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize));
  vec4 f = texture(uFields, d);
  outColor = vec4(gEncodeHeight(f.r), gEncodeMargin(f.g), f.b, f.a);
}
`;

/** Map B: rgb = exaggerated surface-normal offset (tangent to the sphere, body frame), a = emissive mask (sqrt-encoded). */
export const DERIVE_B_FRAG = /* glsl */ `
${GLSL_BAKE_HEADER}
${GLSL_EQUIRECT_SAMPLING}
uniform samplerCube uFields;
uniform float uRelief;        // slope exaggeration * (1 km / planet radius)
uniform float uSeaFloorKm;    // heights below this are flattened (no relief under water)
#ifdef EARTH_LIGHTS
uniform sampler2D uMasks;
uniform vec2 uMasksSize;
#endif
#ifdef PROC_SETTLEMENTS
uniform uint uSeed;
uniform float uRadiusKm;

/** Clustered sites: the strongest of the 8 nearest jittered cell centres, each of random weight. */
float gSites(vec3 p, uint s, float sharp) {
  vec3 c0 = floor(p - 0.5);
  float best = 0.0;
  for (int i = 0; i < 8 + gLoopZero; i++) {
    ivec3 c = ivec3(c0) + ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    vec3 q = vec3(c) + 0.2 + 0.6 * gHash3(c, s);
    float w = gHash1(c, s + 7u);
    w *= w;
    vec3 dq = p - q;
    best = max(best, w * exp(-dot(dq, dq) * sharp / (0.25 + w)));
  }
  return best;
}

/**
 * Where a surface civilization would build (0..1): above the shore, flat, ice-free ground, favouring
 * coastal plains and lowland valleys (river corridors), clustered into cities and towns inside settled
 * regions. Lights and ruins at runtime grow from the highest values outward.
 */
float settlementMask(vec3 n, vec4 f, float slope) {
  float h = f.r;
  float land = smoothstep(0.0, 0.03, h);
  float coast = exp(-max(h, 0.0) / 0.3);
  float low = 1.0 - smoothstep(0.3, 2.4, h);
  float flatGround = 1.0 - smoothstep(0.012, 0.07, slope);
  float temperate = 1.0 - smoothstep(-3.0, 1.0, f.g);
  vec3 wv = n * 7.0 + gWarp(n * 2.5, 2, uSeed + 71u) * 0.6;
  float valley = pow(1.0 - abs(gNoise(wv, uSeed + 73u)), 9.0) * (1.0 - smoothstep(0.2, 1.8, h));
  float suit = land * temperate * flatGround * clamp(0.45 * low + 0.75 * coast + 0.7 * valley, 0.0, 1.0);
  float region = smoothstep(-0.15, 0.45, gFbm(n * 2.2 + 9.0, 4, 2.0, 0.5, uSeed + 75u));
  float cities = gSites(n * 48.0, uSeed + 77u, 7.0);
  float towns = gSites(n * 150.0, uSeed + 79u, 6.0);
  float sprawl = smoothstep(0.05, 0.6, gFbm(n * 34.0, 4, 2.0, 0.55, uSeed + 81u));
  // Roads: a faint web of lit corridors between the towns of settled regions.
  float roads = pow(1.0 - abs(gNoise(n * 90.0 + gWarp(n * 20.0, 2, uSeed + 83u) * 0.4, uSeed + 85u)), 16.0);
  // Districts inside a city: bright cores broken up by dark parks, water and industry.
  float blocks = 0.3 + 0.7 * smoothstep(-0.35, 0.45, gFbm(n * 420.0, 3, 2.0, 0.6, uSeed + 87u));
  float web = valley * 0.35 + coast * 0.15;
  float urban = (cities * 1.8 + towns * 0.8) * blocks + sprawl * 0.12 + web * sprawl * 0.6 + roads * 0.25;
  return suit * (0.12 + 0.88 * region) * pow(clamp(urban, 0.0, 1.0), 0.75);
}
#endif
out vec4 outColor;

float heightAt(vec2 px) {
  vec3 d = normalize(gFaceDir(uFace, px * uInvSize));
  return max(texture(uFields, d).r, uSeaFloorKm);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(gFaceDir(uFace, px * uInvSize));
  // Central differences one texel apart; texel centres across a face edge are fetched through
  // the seamless cube filter, so the gradient is continuous over the whole sphere.
  vec3 ax = normalize(gFaceDir(uFace, (px + vec2(1.0, 0.0)) * uInvSize)) - normalize(gFaceDir(uFace, (px - vec2(1.0, 0.0)) * uInvSize));
  vec3 ay = normalize(gFaceDir(uFace, (px + vec2(0.0, 1.0)) * uInvSize)) - normalize(gFaceDir(uFace, (px - vec2(0.0, 1.0)) * uInvSize));
  float hx = heightAt(px + vec2(1.0, 0.0)) - heightAt(px - vec2(1.0, 0.0));
  float hy = heightAt(px + vec2(0.0, 1.0)) - heightAt(px - vec2(0.0, 1.0));
  // Dual basis of (ax, ay) in the tangent plane -> gradient vector with grad.ax = hx, grad.ay = hy.
  float det = dot(ax, cross(ay, n));
  vec3 grad = (hx * cross(ay, n) + hy * cross(n, ax)) / det;
  vec3 delta = clamp(-grad * uRelief, vec3(-1.0), vec3(1.0));

  float emissive = 0.0;
#ifdef EARTH_LIGHTS
  vec2 uv = gDirToUV(n);
  float polar = clamp(-log2(max(sqrt(1.0 - n.y * n.y), 0.03)) - 1.0, 0.0, 3.0);
  float lod = log2(gTexelAngle() * uMasksSize.x / G_TAU) + polar;
  emissive = gEqSharp(uMasks, uv, uMasksSize, lod).a;
#endif
#ifdef PROC_SETTLEMENTS
  emissive = settlementMask(n, texture(uFields, n), length(grad) / uRadiusKm);
#endif
  outColor = vec4(gEncodeDelta(delta), sqrt(clamp(emissive, 0.0, 1.0)));
}
`;

/* ------------------------------------------------------------------ stage 2: Earth colour */

export const EARTH_COLOR_FRAG = /* glsl */ `
${GLSL_BAKE_HEADER}
${GLSL_EQUIRECT_SAMPLING}
uniform sampler2D uLand;      // premultiplied ice-free land colour pyramid
uniform sampler2D uMasks;
uniform samplerCube uFields;
uniform vec2 uMasksSize;
out vec4 outColor;

vec4 colorAt(vec3 d) {
  vec2 uv = gDirToUV(d);
  float ta = gTexelAngle();
  float polar = clamp(-log2(max(sqrt(1.0 - d.y * d.y), 0.03)) - 1.0, 0.0, 3.0);
  float lod = log2(ta * uMasksSize.x / G_TAU) + polar;

  // Push-pull: finest level that has real ice-free land wins, coarser levels fill the holes
  // (under ice sheets, across the shoreline for land exposed by a falling sea).
  vec4 acc = vec4(0.0);
  float conf = 0.0;
  float base = max(ceil(lod), 0.0);
  for (int i = 0; i < 8 + gLoopZero; i++) {
    vec4 smp = (i == 0) ? gEqSharp(uLand, uv, uMasksSize, lod) : gTexBSpline(uLand, uv, uMasksSize, base + float(i));
    float w = (1.0 - acc.a) * smoothstep(0.0, i == 0 ? 0.85 : 0.5, smp.a);
    acc.rgb += w * smp.rgb / max(smp.a, 1e-3);
    acc.a += w;
    conf += w * (1.0 - smoothstep(3.0, 7.0, float(i)));
  }
  // Nothing within reach (deep inside an ice sheet): bare rock and till.
  float rockN = gFbm(d * 40.0, gOctaves(40.0, 2.0, ta, 5), 2.0, 0.55, 613u);
  vec3 rock = mix(vec3(0.115, 0.098, 0.082), vec3(0.20, 0.175, 0.15), clamp(0.5 + rockN * 1.4, 0.0, 1.0));
  vec3 col = acc.rgb + (1.0 - acc.a) * rock;
  // Ground extrapolated from far away is only a guess: pull it toward rock / tundra tones.
  col = mix(rock * vec3(1.05, 1.0, 0.85), col, 0.3 + 0.7 * conf);

  vec4 f = texture(uFields, d);
  float hKm = f.r;

  // Sea floor (visible when the sea level drops): shelf sediment, lighter than the hinterland.
  vec3 sediment = mix(vec3(0.30, 0.25, 0.17), vec3(0.42, 0.37, 0.27), clamp(0.5 + rockN, 0.0, 1.0));
  col = mix(col, mix(col, sediment, 0.65), smoothstep(0.0, -0.06, hKm));

  // Vegetation index from the hue (green biomass) - before grading.
  float veg = smoothstep(-0.05, 0.14, (col.g - col.r) / (col.g + col.r + 0.02));
  veg *= smoothstep(0.5, 0.12, gLuma(col));

  // Grade: the source is flat and slightly grey; lift saturation and open the shadows a little.
  float l = gLuma(col);
  col = mix(vec3(l), col, 1.22);
  col = max(col, vec3(0.0));
  col = pow(col, vec3(0.94)) * 1.04;

  // Sub-texel variation of the source: fine luminance grain scaled by what the terrain is.
  int od = gOctaves(420.0, 2.0, ta, 3);
  float grain = gFbm(d * 420.0, od, 2.0, 0.6, 733u);
  col *= 1.0 + grain * mix(0.22, 0.34, veg);

  return vec4(col, veg * smoothstep(-0.02, 0.01, hKm));
}

void main() {
  vec4 acc = vec4(0.0);
#if SS > 1
  for (int j = 0; j < SS; j++) {
    for (int i = 0; i < SS; i++) {
      vec2 o = (vec2(float(i), float(j)) + 0.5) / float(SS) - 0.5;
      acc += colorAt(normalize(gFaceDir(uFace, (gl_FragCoord.xy + o) * uInvSize)));
    }
  }
  acc /= float(SS * SS);
#else
  acc = colorAt(normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize)));
#endif
  outColor = acc;
}
`;
