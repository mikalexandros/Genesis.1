/**
 * Procedural bake shaders (surfaceSource = 'procedural').
 *
 * Solid bodies:  SOLID_FIELDS_FRAG -> float "fields" cube (same layout as Earth's: height km,
 *                ice margin deg C, inland water, lava field), then the shared DERIVE_B / DERIVE_C
 *                passes and SOLID_COLOR_FRAG for map A. Styles: barren, desert, terran, ice, lava, volcanic.
 * Cloud decks:   GAS_COLOR_FRAG -> map A only. Styles: gas giant, ice giant, toxic.
 *
 * Everything is a pure function of the body-fixed direction and the recipe uniforms (see look.ts),
 * so a different seed gives a different world and a coarse bake agrees with the full one.
 */
import { GLSL_CUBE, GLSL_MATH, GLSL_NOISE, GLSL_PRECISION } from './common';

const HEADER = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_NOISE}
${GLSL_CUBE}
uniform int uFace;
uniform float uInvSize;
uniform uint uSeed;
uniform int uStyle;
float gTexelAngle() { return 1.5 * uInvSize; }
vec3 gLatLon(float latDeg, float lonDeg) {
  float la = radians(latDeg), lo = radians(lonDeg);
  return vec3(cos(la) * cos(lo), sin(la), -cos(la) * sin(lo));
}
float gAngle(vec3 a, vec3 b) { return acos(clamp(dot(a, b), -1.0, 1.0)); }
`;

/* ------------------------------------------------------------------ solid bodies: shared terrain */

const SOLID_TERRAIN = /* glsl */ `
uniform vec4 uTerrain;    // x continent frequency, y continent amplitude (km), z mountain amplitude (km), w warp
uniform vec4 uTerrain2;   // x sea level (km), y crater density, z crater depth cap (km), w maria amount
uniform vec4 uClimate;    // x ice edge (|sin lat|^2.5), y temperature gradient (C), z lapse (C/km), w landmarks
uniform float uRadiusKm;
uniform vec4 uCover;      // x vegetated share of land, y desert share of land, z lava cover, w erosion
uniform vec4 uBiome;      // x moisture bias, y equator temperature (C), z dune amount, w tidally locked
uniform vec4 uFeatures;   // x shield volcanoes, y volcano height (km), z rifts, w rift depth (km)

/**
 * One octave of impact craters. p = direction * frequency (cell units). Feature points close to
 * the sphere are projected onto it so every crater is whole. Returns height in cell units.
 */
float craterLayer(vec3 p, uint s, float density) {
  ivec3 base = ivec3(floor(p - 0.5));
  float pr = length(p);
  float h = 0.0;
  for (int n = 0; n < 16 + gLoopZero; n++) {
    ivec3 c = base + ivec3(n & 1, (n >> 1) & 1, (n >> 2) & 1);
    uint ss = s + uint(n >> 3) * 977u;
    if (gHash1(c, ss + 77u) > density) continue;
    vec3 centre = vec3(c) + gHash3(c, ss);
    float cr = length(centre);
    if (abs(cr - pr) > 0.3) continue;
    centre *= pr / cr;
    vec3 rnd = gHash3(c, ss + 131u);
    float rad = mix(0.05, 0.18, rnd.x * rnd.x);
    float x = length(p - centre) / rad;
    if (x < 2.2) {
      float age = rnd.y;                                   // 0 fresh .. 1 worn
      float bowl = max(min(x * x, 1.0) - 1.0, -0.62 - 0.3 * rnd.z);   // flat floor for some
      float rimW = x < 1.0 ? 0.14 + 0.1 * age : 0.34 + 0.3 * age;
      float rim = (0.34 - 0.2 * age) * exp(-pow((x - 1.0) / rimW, 2.0));
      h += (bowl * (1.0 - 0.55 * age) + rim) * rad;
    }
  }
  return h;
}

/** Multi-octave crater field in km. smallScale fades the small craters (smooth volcanic plains). */
float craterField(vec3 d, float ta, float density, float smallScale) {
  float f = 2.3;
  float sum = 0.0;
  for (int i = 0; i < 10 + gLoopZero; i++) {
    // Largest crater radius of the octave must span a few texels.
    if (0.18 / f < ta * 1.6) break;
    float keep = i < 2 ? density * 0.6 : density;
    float layer = craterLayer(d * f + float(i) * 13.7, uSeed + uint(i) * 2713u, keep);
    // Depth: ~0.4 x radius for small craters, capped for large ones (complex craters and basins are shallow).
    float depthScale = min(0.4 * uRadiusKm / f, uTerrain2.z / 0.18);
    sum += layer * depthScale * (i >= 3 ? smallScale : 1.0);
    f *= 1.7;
  }
  return sum;
}

/** Dark volcanic plains mask (lunar maria / dark albedo provinces), 0..1. */
float mariaMask(vec3 d, float ta) {
  float amount = uTerrain2.w;
  if (amount <= 0.0) return 0.0;
  vec3 w = gWarp(d * 1.6 + 9.1, 3, uSeed + 5u) * 0.35;
  float n = gFbm(d * 1.35 + w, gOctaves(1.35, 2.0, ta, 7), 2.0, 0.55, uSeed + 9u);
  float bias = 0.0;
  float edgeW = 0.16;
  if (uClimate.w > 1.5) {
    // Moon: maria cluster on the near side (around lon 0), a little north of the equator.
    bias = 0.42 * d.x + 0.10 * d.y - 0.12;
  } else if (uClimate.w > 0.5) {
    // Mars: a broken dark band across the southern mid-latitudes plus the classic provinces, with
    // bright dust over Tharsis, Arabia, Elysium and the basins.
    bias = 0.17 - 0.5 * abs(d.y + 0.25);
    bias += 0.42 * exp(-pow(gAngle(d, gLatLon(9.0, 69.0)) / 0.17, 2.0));     // Syrtis Major
    bias += 0.36 * exp(-pow(gAngle(d, gLatLon(46.0, -28.0)) / 0.22, 2.0));   // Mare Acidalium
    bias += 0.26 * exp(-pow(gAngle(d, gLatLon(-4.0, 0.0)) / 0.16, 2.0));     // Sinus Meridiani
    bias += 0.26 * exp(-pow(gAngle(d, gLatLon(-22.0, -48.0)) / 0.26, 2.0));  // Mare Erythraeum
    bias += 0.28 * exp(-pow(gAngle(d, gLatLon(-20.0, 145.0)) / 0.28, 2.0));  // Mare Cimmerium
    bias += 0.22 * exp(-pow(gAngle(d, gLatLon(-30.0, -150.0)) / 0.22, 2.0)); // Mare Sirenum
    bias += 0.24 * exp(-pow(gAngle(d, gLatLon(-14.0, 100.0)) / 0.18, 2.0));  // Mare Tyrrhenum
    bias -= 0.50 * exp(-pow(gAngle(d, gLatLon(-42.5, 70.0)) / 0.26, 2.0));   // Hellas
    bias -= 0.30 * exp(-pow(gAngle(d, gLatLon(-50.0, -43.0)) / 0.13, 2.0));  // Argyre
    bias += 0.24 * exp(-pow(gAngle(d, gLatLon(-26.0, -87.0)) / 0.12, 2.0));  // Solis Lacus
    bias += 0.20 * exp(-pow(gAngle(d, gLatLon(-12.0, -48.0)) / 0.12, 2.0));  // Aurorae Sinus
    bias -= 0.30 * exp(-pow(gAngle(d, gLatLon(4.0, -115.0)) / 0.36, 2.0));   // Tharsis
    bias -= 0.24 * exp(-pow(gAngle(d, gLatLon(20.0, 10.0)) / 0.26, 2.0));    // Arabia Terra
    bias -= 0.30 * exp(-pow(gAngle(d, gLatLon(22.0, 147.0)) / 0.24, 2.0));   // Elysium
    // Wind-sculpted, finely fractal margins rather than smooth blobs.
    vec3 wf = gWarp(d * 6.0 + 2.7, 2, uSeed + 17u) * 0.5;
    n += 0.30 * gFbm(d * 7.0 + wf, gOctaves(7.0, 2.0, ta, 6), 2.0, 0.62, uSeed + 19u);
    edgeW = 0.11;
    float thrM = mix(0.42, -0.12, amount);
    // Gradational margins: the dark ground thins out into the bright dust instead of ending at a shoreline.
    return smoothstep(thrM - 0.1, thrM + 0.22, n + bias) * (0.7 + 0.3 * smoothstep(thrM, thrM + 0.3, n + bias));
  }
  float thr = mix(0.42, -0.12, amount);
  return smoothstep(thr, thr + edgeW, n + bias);
}

/** Thin glowing vein network + basins: where molten rock shows first. 0..1 */
float lavaField(vec3 d, float hKm, float ta) {
  vec3 w = gWarp(d * 3.0, 2, uSeed + 55u) * 0.5;
  float veins = pow(1.0 - abs(gNoise(d * 6.5 + w, uSeed + 505u)), 6.0);
  float veins2 = gOctaves(22.0, 2.0, ta, 1) > 0 ? pow(1.0 - abs(gNoise(d * 22.0 + w * 2.0, uSeed + 509u)), 5.0) : 0.0;
  float lowland = 1.0 - smoothstep(-3.0, 3.0, hKm);
  return clamp(0.5 * lowland + 0.45 * veins + 0.22 * veins2 + 0.1 * gNoise(d * 2.3, uSeed + 515u), 0.0, 1.0);
}

/** Seeded shield volcanoes and rift valleys (stagnant-lid / episodic interiors). Height in km. */
float featureHeight(vec3 d) {
  float h = 0.0;
  int nv = int(uFeatures.x + 0.5);
  for (int i = 0; i < 6 + gLoopZero; i++) {
    if (i >= nv) break;
    vec3 r = gSeed3(uSeed, uint(i) + 500u);
    vec3 c = normalize(gSeed3(uSeed, uint(i) + 510u) * 2.0 - 1.0);
    float rad = mix(0.035, 0.11, r.x);
    float x = gAngle(d, c) / rad;
    if (x < 1.0) {
      float cone = 1.0 - x;
      float caldera = smoothstep(0.16, 0.08, x);
      h += uFeatures.y * mix(0.45, 1.0, r.y) * (cone * cone * (3.0 - 2.0 * cone) - 0.12 * caldera);
    }
  }
  int nr = int(uFeatures.z + 0.5);
  for (int i = 0; i < 3 + gLoopZero; i++) {
    if (i >= nr) break;
    vec3 r = gSeed3(uSeed, uint(i) + 540u);
    vec3 a0 = normalize(gSeed3(uSeed, uint(i) + 520u) * 2.0 - 1.0);
    vec3 t = gSeed3(uSeed, uint(i) + 530u) * 2.0 - 1.0;
    t = normalize(t - a0 * dot(t, a0) + gPerp(a0) * 1e-3);
    float len = mix(0.5, 1.1, r.x);
    vec3 a1 = a0 * cos(len) + t * sin(len);
    vec3 nrm = normalize(cross(a0, a1));
    float off = asin(clamp(dot(d, nrm), -1.0, 1.0));
    vec3 mid = normalize(a0 + a1);
    float along = dot(normalize(d - nrm * dot(d, nrm) + 1e-6), mid);
    float inArc = smoothstep(cos(len * 0.5 + 0.02), cos(len * 0.5 - 0.1), along);
    if (inArc <= 0.0) continue;
    float wob = 0.014 * gFbm(d * 30.0, 3, 2.0, 0.5, uSeed + 571u + uint(i));
    float w = mix(0.012, 0.024, r.y);
    h -= uFeatures.w * inArc * exp(-pow((off + wob) / w, 2.0)) * (0.7 + 0.5 * gNoise(d * 24.0, uSeed + 572u));
  }
  return h;
}

/**
 * Io-like paterae: irregular volcanic depressions, some holding lava lakes. Returns the interior
 * mask (0..1); halo gets the pyroclastic deposit ring around each.
 */
float pateraField(vec3 d, out float halo) {
  halo = 0.0;
  float f = 7.0;
  vec3 p = d * f;
  vec3 w = gWarp(d * 9.0, 2, uSeed + 611u) * 0.25;
  ivec3 base = ivec3(floor(p - 0.5));
  float pr = length(p);
  float m = 0.0;
  for (int n = 0; n < 8 + gLoopZero; n++) {
    ivec3 c = base + ivec3(n & 1, (n >> 1) & 1, (n >> 2) & 1);
    if (gHash1(c, uSeed + 601u) > 0.55) continue;
    vec3 centre = vec3(c) + gHash3(c, uSeed + 603u);
    float cr = length(centre);
    if (abs(cr - pr) > 0.35) continue;
    centre *= pr / cr;
    vec3 rnd = gHash3(c, uSeed + 607u);
    float rad = mix(0.06, 0.22, rnd.x * rnd.x);
    float x = length(p + w - centre) / rad;
    m = max(m, smoothstep(1.05, 0.85, x));
    halo = max(halo, (rnd.y > 0.45 ? 1.0 : 0.45) * smoothstep(4.5 + 3.0 * rnd.z, 1.1, x) * step(0.85, x));
  }
  return m;
}

/** Linear dune ridges in sand seas (0..1), wind roughly zonal. Fades where the texels cannot hold them. */
float duneField(vec3 d, float ta) {
  if (uBiome.z <= 0.0) return 0.0;
  float erg = smoothstep(0.08, 0.3, gFbm(d * 2.2 + 31.0, 4, 2.0, 0.5, uSeed + 621u)) * uBiome.z;
  if (erg <= 0.0) return 0.0;
  vec3 w = gWarp(d * 6.0, 2, uSeed + 623u);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float lon = atan(-d.z, d.x);
  float stripe = lat * 220.0 + w.x * 9.0 + sin(lon * 3.0 + w.y * 2.0) * 2.0;
  float fine = 0.5 + 0.5 * sin(stripe);
  float fade = smoothstep(4.0, 9.0, (G_TAU / 220.0) / ta);
  float coarse = gRidged(vec3(d.x * 40.0, d.y * 160.0, d.z * 40.0) + w, gOctaves(40.0, 2.0, ta, 3), 2.0, 0.5, uSeed + 627u);
  return erg * mix(coarse, fine * fine, fade * 0.7);
}

/** Height above the datum in km. */
float terrainHeight(vec3 d, float ta) {
  float fc = uTerrain.x;
  vec3 w = gWarp(d * fc * 0.8 + 3.3, 3, uSeed + 1u) * uTerrain.w;
  vec3 p = d + w;
  float h;

  if (uStyle == 2) {
    // ---- terran: continents with shelves, mountain belts, eroded detail
    float n = gFbm(p * fc, gOctaves(fc, 2.0, ta, 9), 2.0, 0.52, uSeed + 2u);
    float cont = n * 2.4 * uTerrain.y - uTerrain2.x;                 // km above sea level, before shaping
    // Flatten continental interiors, steepen the shelf break.
    float land = smoothstep(-0.25, 0.35, cont);
    float shaped = cont > 0.0 ? 0.25 * cont + 0.12 * cont * cont : cont * (1.0 + 0.6 * smoothstep(0.0, -0.6, cont));
    float belts = smoothstep(0.02, 0.32, gFbm(p * fc * 1.9 + 21.0, 4, 2.0, 0.5, uSeed + 3u) + 0.05);
    float fm = fc * 7.0;
    float ridges = gRidged(p * fm, gOctaves(fm, 2.05, ta, 8), 2.05, 0.55, uSeed + 4u);
    float mount = (ridges - 0.22) * belts * land * uTerrain.z * 2.2;
    float fd = fc * 24.0;
    float detail = gErodedFbm(d * fd, gOctaves(fd, 2.0, ta, 6), 2.0, 0.5, uSeed + 6u) * 0.5 * (0.15 + land);
    h = shaped + max(mount, -0.2) + detail;
  } else if (uStyle == 3) {
    // ---- ice shell: gentle swells, ridges along fractures (lineae), chaos patches
    float n = gFbm(p * fc * 2.0, gOctaves(fc * 2.0, 2.0, ta, 7), 2.0, 0.5, uSeed + 2u);
    float lin = 0.0;
    for (int i = 0; i < 3 + gLoopZero; i++) {
      vec3 ax = normalize(gSeed3(uSeed, uint(i) + 40u) * 2.0 - 1.0);
      vec3 q = gRotAxis(p, ax, 1.3 * float(i)) * (fc * (5.0 + 3.0 * float(i)));
      lin += pow(1.0 - abs(gNoise(q, uSeed + 60u + uint(i))), 14.0);
    }
    h = n * uTerrain.y + lin * uTerrain.z * 0.6;
    h += craterField(d, ta, uTerrain2.y, 1.0);
  } else if (uStyle == 5) {
    // ---- volcanic (Io-like): smooth plains, isolated massifs, sunken paterae; no craters survive
    float n = gFbm(p * fc, gOctaves(fc, 2.0, ta, 7), 2.0, 0.55, uSeed + 2u);
    h = n * 1.2 * uTerrain.y;
    float massif = gRidged(p * fc * 4.0 + 7.7, gOctaves(fc * 4.0, 2.1, ta, 6), 2.1, 0.5, uSeed + 4u);
    h += smoothstep(0.6, 0.95, massif) * uTerrain.z * 0.6;
    float halo;
    h -= pateraField(d, halo) * 1.2;
    h += featureHeight(d);
  } else {
    // ---- barren / desert / lava: highlands and basins + ridges + craters
    float n = gFbm(p * fc, gOctaves(fc, 2.0, ta, 8), 2.0, 0.55, uSeed + 2u);
    h = n * 2.0 * uTerrain.y;
    float fm = fc * 5.0;
    float ridges = gRidged(p * fm + 7.7, gOctaves(fm, 2.1, ta, 7), 2.1, 0.5, uSeed + 4u);
    float belts = smoothstep(-0.05, 0.3, gFbm(p * fc * 1.7 + 11.0, 3, 2.0, 0.5, uSeed + 3u));
    float mountW = uStyle == 0 ? 0.25 : 1.0;
    h += (ridges - 0.3) * belts * uTerrain.z * mountW;
    if (uStyle == 1) {
      // Wind-worn fine relief.
      float fd = fc * 30.0;
      h += gErodedFbm(d * fd, gOctaves(fd, 2.0, ta, 5), 2.0, 0.5, uSeed + 6u) * 0.35;
      h += duneField(d, ta) * 0.18;
    }
    h += featureHeight(d);
    float maria = mariaMask(d, ta);
    if (uStyle == 0) h -= maria * 1.8;

    if (uClimate.w > 0.5 && uClimate.w < 1.5) {
      // ---- Mars landmarks
      // Hemispheric dichotomy: smooth northern lowlands.
      h -= 2.6 * smoothstep(0.05, 0.55, d.y + 0.25 * gFbm(d * 1.5, 3, 2.0, 0.5, uSeed + 70u));
      // Tharsis rise and its volcanoes.
      vec3 tharsis = gLatLon(0.0, -112.0);
      h += 5.5 * exp(-pow(gAngle(d, tharsis) / 0.42, 2.0));
      vec3 vpos[4] = vec3[4](gLatLon(18.6, -134.0), gLatLon(-8.4, -120.5), gLatLon(0.8, -113.3), gLatLon(11.9, -104.5));
      float vrad[4] = float[4](0.085, 0.06, 0.058, 0.058);
      float vhgt[4] = float[4](15.0, 10.0, 9.0, 10.0);
      for (int i = 0; i < 4 + gLoopZero; i++) {
        float x = gAngle(d, vpos[i]) / vrad[i];
        float cone = max(1.0 - x, 0.0);
        float caldera = smoothstep(0.16, 0.08, x);
        h += vhgt[i] * (cone * cone * (3.0 - 2.0 * cone) - 0.12 * caldera);
      }
      // Valles Marineris: a trench along a great-circle arc.
      vec3 a0 = gLatLon(-6.0, -98.0), a1 = gLatLon(-14.0, -42.0);
      vec3 nrm = normalize(cross(a0, a1));
      float off = asin(clamp(dot(d, nrm), -1.0, 1.0));
      float along = dot(normalize(d - nrm * dot(d, nrm)), normalize(a0 + a1));
      float inArc = smoothstep(cos(0.52), cos(0.40), along);
      float wob = 0.012 * gFbm(d * 30.0, 3, 2.0, 0.5, uSeed + 71u);
      h -= 6.0 * inArc * exp(-pow((off + wob) / 0.017, 2.0)) * (0.7 + 0.5 * gNoise(d * 24.0, uSeed + 72u));
      // Hellas and Argyre impact basins.
      h -= 6.5 * exp(-pow(gAngle(d, gLatLon(-42.5, 70.0)) / 0.24, 4.0));
      h -= 3.0 * exp(-pow(gAngle(d, gLatLon(-50.0, -43.0)) / 0.11, 4.0));
    }
    float smallCraters = uStyle == 0 ? 1.0 - 0.75 * maria : 1.0;
    h += craterField(d, ta, uTerrain2.y, smallCraters);
  }
  // Non-terran worlds with seas: heights relative to the sea level (-50 = no sea).
  if (uStyle != 2 && uTerrain2.x > -40.0) h -= uTerrain2.x;
  return h;
}

/** Ice margin (deg C): positive where ice exists at the baseline climate. */
float iceMargin(vec3 d, float hKm, float ta) {
  float s = pow(abs(d.y), 2.5);
  float noise = gFbm(d * 5.0, gOctaves(5.0, 2.0, ta, 6), 2.0, 0.55, uSeed + 401u);
  return uClimate.y * (s - uClimate.x) + uClimate.z * max(hKm, 0.0) + noise * 0.09 * uClimate.y;
}
`;

export const SOLID_FIELDS_FRAG = /* glsl */ `
${HEADER}
${SOLID_TERRAIN}
out vec4 outColor;

vec4 fieldsAt(vec3 d) {
  float ta = gTexelAngle();
  float h = terrainHeight(d, ta);
  float lava;
  if (uStyle == 5) {
    float halo;
    lava = pateraField(d, halo) * (0.55 + 0.45 * gNoise(d * 40.0, uSeed + 631u));
  } else {
    lava = lavaField(d, h, ta);
  }
  return vec4(h, iceMargin(d, h, ta), 0.0, lava);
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

/* ------------------------------------------------------------------ solid bodies: colour */

export const SOLID_COLOR_FRAG = /* glsl */ `
${HEADER}
${SOLID_TERRAIN}
uniform samplerCube uFields;
uniform vec3 uColorLow;
uniform vec3 uColorMid;
uniform vec3 uColorHigh;
uniform vec3 uColorAlt;
uniform vec3 uColorVegA;
uniform vec3 uColorVegB;
uniform float uVegAmount;
uniform vec3 uColorExtra;
out vec4 outColor;

/** Bright ejecta rays around a few young craters. */
float rayField(vec3 d, float ta) {
  float f = 3.2;
  vec3 p = d * f + 41.3;
  ivec3 base = ivec3(floor(p - 0.5));
  float pr = length(p);
  float rays = 0.0;
  for (int n = 0; n < 8 + gLoopZero; n++) {
    ivec3 c = base + ivec3(n & 1, (n >> 1) & 1, (n >> 2) & 1);
    if (gHash1(c, uSeed + 801u) > 0.55) continue;
    vec3 centre = vec3(c) + gHash3(c, uSeed + 803u);
    float cr = length(centre);
    if (abs(cr - pr) > 0.3) continue;
    centre *= pr / cr;
    vec3 rnd = gHash3(c, uSeed + 807u);
    float rad = mix(0.012, 0.03, rnd.x);
    vec3 v = p - centre;
    float x = length(v) / rad;
    float reach = mix(7.0, 15.0, rnd.y);
    if (x < reach) {
      vec3 cn = centre / pr;
      vec3 e1 = gPerp(cn), e2 = cross(cn, e1);
      float phi = atan(dot(v, e2), dot(v, e1));
      float spokes = 0.0;
      float ns = 9.0;
      for (int i = 0; i < 3 + gLoopZero; i++) {
        // ns spokes around the crater, each with its own strength and width (periodic in phi).
        float q = (phi / G_TAU + 0.5) * ns + rnd.z * 7.0 + float(i) * 0.37;
        float a = mod(floor(q), ns), b = fract(q);
        float r0 = gHash1(ivec3(int(a), i, c.x + c.y * 7 + c.z * 13), uSeed + 811u);
        spokes += pow(max(1.0 - abs(b - 0.5) * (2.2 + 3.0 * r0), 0.0), 2.0) * r0;
        ns = ns * 2.0 + 3.0;
      }
      float fall = pow(max(1.0 - x / reach, 0.0), 1.6);
      float halo = exp(-x * x * 0.25);
      rays += fall * spokes * 0.75 + halo * 0.8;
    }
  }
  return clamp(rays, 0.0, 1.0);
}

void main() {
  vec3 d = normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize));
  float ta = gTexelAngle();
  vec4 f = texture(uFields, d);
  float h = f.r;
  vec3 col;
  float veg = 0.0;

  // Slope estimate from the fields cube (darker scree on steep ground, brighter ridges).
  float e = uInvSize * 2.0;
  vec3 t1 = gPerp(d), t2 = cross(d, t1);
  float hx = texture(uFields, normalize(d + t1 * e)).r - texture(uFields, normalize(d - t1 * e)).r;
  float hy = texture(uFields, normalize(d + t2 * e)).r - texture(uFields, normalize(d - t2 * e)).r;
  float slope = length(vec2(hx, hy)) / (2.0 * e * uRadiusKm);

  float tone = gFbm(d * 3.0 + 1.7, gOctaves(3.0, 2.0, ta, 8), 2.0, 0.55, uSeed + 901u);
  float grain = gFbm(d * 90.0, gOctaves(90.0, 2.0, ta, 4), 2.0, 0.6, uSeed + 905u);

  if (uStyle == 2) {
    // ---- terran: biomes from temperature and moisture
    float s = abs(d.y);
    float hLand = max(h, 0.0);
    float temp = uBiome.y - uClimate.y * pow(s, 2.5) - uClimate.z * hLand;
    float moistN = gFbm(d * 2.6 + 5.0, gOctaves(2.6, 2.0, ta, 7), 2.0, 0.55, uSeed + 911u);
    float lat = degrees(asin(clamp(s, 0.0, 1.0)));
    float belt = 0.35 * exp(-pow(lat / 11.0, 2.0)) - 0.32 * exp(-pow((lat - 26.0) / 9.0, 2.0)) + 0.15 * exp(-pow((lat - 50.0) / 12.0, 2.0));
    float moist = clamp(0.5 + uBiome.x + belt + moistN * 0.9 - hLand * 0.06, 0.0, 1.0);
    float warmth = smoothstep(-6.0, 12.0, temp);
    // With a recipe (uCover.x > 0) the moisture threshold follows the vegetated share of land, so the
    // baked plant cover is about as large as the simulation's; legacy looks keep the fixed band.
    float vc = uCover.x > 0.0 ? clamp(0.5 + uBiome.x + 0.3 * (1.0 - 2.0 * uCover.x), 0.2, 1.1) : 0.45;
    veg = smoothstep(vc - 0.17, vc + 0.17, moist) * warmth * uVegAmount;
    vec3 arid = mix(uColorAlt, uColorMid, smoothstep(0.1, 0.5, moist) * 0.7 + tone * 0.3);
    vec3 green = mix(uColorVegB, uColorVegA, smoothstep(0.45, 0.85, moist + tone * 0.2));
    // Cold-climate vegetation is darker and bluer; the cold desert beyond it is tundra.
    green = mix(vec3(0.07, 0.10, 0.055), green, smoothstep(0.0, 16.0, temp));
    vec3 tundra = mix(uColorLow, vec3(0.24, 0.22, 0.17), 0.5);
    col = mix(mix(tundra, arid, warmth), green, veg);
    // Bare rock on steep / high ground.
    float rock = clamp(smoothstep(0.05, 0.22, slope) * 0.8 + smoothstep(2.5, 5.0, hLand), 0.0, 1.0);
    col = mix(col, uColorHigh * (0.8 + 0.4 * tone), rock * 0.75);
    veg *= 1.0 - rock * 0.8;
    // Sea floor / exposed shelf.
    vec3 sediment = mix(vec3(0.30, 0.25, 0.17), vec3(0.42, 0.37, 0.27), clamp(0.5 + tone, 0.0, 1.0));
    float under = smoothstep(0.0, -0.05, h);
    col = mix(col, sediment, under * 0.8);
    veg *= 1.0 - under;
    col *= 1.0 + grain * 0.3;
  } else if (uStyle == 3) {
    // ---- ice shell
    float lin = 0.0;
    float fc = uTerrain.x;
    vec3 p = d + gWarp(d * fc * 0.8 + 3.3, 3, uSeed + 1u) * uTerrain.w;
    for (int i = 0; i < 3 + gLoopZero; i++) {
      vec3 ax = normalize(gSeed3(uSeed, uint(i) + 40u) * 2.0 - 1.0);
      vec3 q = gRotAxis(p, ax, 1.3 * float(i)) * (fc * (5.0 + 3.0 * float(i)));
      lin += pow(1.0 - abs(gNoise(q, uSeed + 60u + uint(i))), uBiome.z > 0.99 ? 6.0 : 10.0);
    }
    float chaos = smoothstep(0.15, 0.45, gFbm(d * 4.0, 5, 2.0, 0.55, uSeed + 921u));
    col = mix(uColorMid, uColorHigh, clamp(0.5 + tone * 1.5, 0.0, 1.0));
    col = mix(col, uColorLow, smoothstep(-0.3, -1.0, h) * 0.6);
    // Lineae / chaos strength: uBiome.z (legacy presets pass 0 = full strength).
    float frac = uBiome.z > 0.0 ? uBiome.z : 1.0;
    col = mix(col, uColorAlt, clamp(lin * 0.55 + chaos * 0.3, 0.0, 0.8) * frac);
    // Old dark terrain between bright grooved ice (Ganymede / Callisto-like), from the maria amount.
    col = mix(col, uColorAlt * (0.7 + 0.5 * tone), mariaMask(d, ta) * 0.85);
    col *= 1.0 + grain * 0.12;
  } else if (uStyle == 5) {
    // ---- volcanic: sulfur plains in yellows / oranges / whites, dark paterae, red pyroclastic rings
    float halo;
    float pat = pateraField(d, halo);
    float prov = gFbm(d * 2.4 + 3.0, gOctaves(2.4, 2.0, ta, 7), 2.0, 0.55, uSeed + 941u);
    col = mix(uColorMid, uColorHigh, smoothstep(-0.25, 0.35, prov + tone * 0.5));
    col = mix(col, uColorLow, smoothstep(0.1, 0.45, -prov + 0.3 * tone) * 0.6);
    // SO2 frost: bright white-grey plains toward the equator's flanks and poles.
    float frost = smoothstep(0.2, 0.55, gFbm(d * 4.0 + 17.0, 5, 2.0, 0.55, uSeed + 943u) + 0.25 * abs(d.y));
    col = mix(col, vec3(0.78, 0.77, 0.70), frost * 0.55);
    col = mix(col, uColorExtra * (0.8 + 0.4 * tone), halo * 0.6);
    // Dark silicate flows radiating from some paterae.
    float flow = pow(1.0 - abs(gNoise(d * 11.0 + gWarp(d * 4.0, 2, uSeed + 947u) * 0.6, uSeed + 949u)), 7.0) * smoothstep(0.0, 0.6, halo);
    col = mix(col, uColorAlt, clamp(flow * 0.8, 0.0, 1.0));
    // Patera floors: dark silicate lava, near black.
    col = mix(col, uColorAlt * 0.25 + vec3(0.01), pat);
    // Polar regions darker and redder.
    col *= mix(vec3(1.0), vec3(0.78, 0.62, 0.5), smoothstep(0.55, 0.9, abs(d.y)));
    col *= 1.0 + grain * 0.15;
  } else {
    // ---- barren / desert / lava
    float maria = mariaMask(d, ta);
    float hn = clamp(0.5 + h / (4.0 * uTerrain.y + 1e-3) + tone * 0.35, 0.0, 1.0);
    col = hn < 0.5 ? mix(uColorLow, uColorMid, hn * 2.0) : mix(uColorMid, uColorHigh, hn * 2.0 - 1.0);
    // Subtle hue provinces so the surface is not one flat tint.
    float hue = gFbm(d * 1.9 - 4.0, 5, 2.0, 0.5, uSeed + 931u);
    col *= vec3(1.0 + 0.10 * hue, 1.0, 1.0 - 0.12 * hue);
    float mariaTone = uStyle == 1 ? 0.75 + 0.5 * smoothstep(-0.3, 0.4, gFbm(d * 9.0 + 3.3, gOctaves(9.0, 2.0, ta, 5), 2.0, 0.55, uSeed + 23u)) : 1.0;
    col = mix(col, uColorAlt * (0.85 + 0.5 * tone) * mariaTone, maria * (uStyle == 0 ? 0.92 : 0.8));
    if (uStyle == 0) {
      col = mix(col, uColorHigh * 1.35, rayField(d, ta) * 0.55 * (1.0 - 0.3 * maria));
      // Fresh crater walls are brighter, floors of worn ones darker.
      col *= 1.0 + clamp(slope * 2.0, 0.0, 0.25);
    } else if (uStyle == 1) {
      // Bright dust on high ground, darker exposed rock on slopes.
      col = mix(col, uColorHigh, smoothstep(4.0, 12.0, h) * 0.5);
      col *= 1.0 - clamp(slope * 1.5, 0.0, 0.3);
      // Sand seas: lighter sand with ridge / trough shading; evaporite pans in the deepest basins.
      float dune = duneField(d, ta);
      if (uBiome.z > 0.0) {
        float erg = smoothstep(0.08, 0.3, gFbm(d * 2.2 + 31.0, 4, 2.0, 0.5, uSeed + 621u)) * uBiome.z;
        vec3 sand = mix(uColorMid, uColorHigh, 0.45) * vec3(1.04, 0.98, 0.9) * (0.8 + 0.4 * dune);
        col = mix(col, sand, erg * 0.65);
        float pan = smoothstep(-0.5, -1.6, h / max(uTerrain.y, 0.3)) * smoothstep(0.1, 0.4, gFbm(d * 7.0, 4, 2.0, 0.5, uSeed + 951u));
        col = mix(col, uColorExtra, pan * uBiome.z * 0.7);
      }
    } else {
      // Lava world: cooled flows with rusty oxidised patches.
      col = mix(col, uColorAlt, smoothstep(0.1, 0.5, hue) * 0.5);
    }
    col *= 1.0 + grain * 0.22;
  }
  outColor = vec4(max(col, vec3(0.0)), clamp(veg, 0.0, 1.0));
}
`;

/* ------------------------------------------------------------------ cloud-deck bodies */

export const GAS_COLOR_FRAG = /* glsl */ `
${HEADER}
uniform vec3 uPal[6];     // zone, belt, deep belt, accent, polar, storm
uniform vec4 uBands;      // x band count, y contrast, z turbulence, w storms
uniform vec4 uSpot;       // lat, lon (deg), radius (rad), strength
uniform float uJovian;
out vec4 outColor;

float hash1d(float i, uint s) { return gHash1(ivec3(int(i), 7, 3), s); }
/** Smooth 1D value noise over the band index. */
float bandNoise(float x, uint s) {
  float i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash1d(i, s), hash1d(i + 1.0, s), f);
}

/** Belt amount (0 bright zone .. 1 dark belt) for a latitude in degrees. */
float beltProfile(float lat) {
  if (uJovian > 0.5) {
    float b = 0.0;
    b += 1.00 * exp(-pow((lat - 13.0) / 6.5, 4.0));    // North Equatorial Belt
    b += 0.95 * exp(-pow((lat + 14.5) / 7.5, 4.0));    // South Equatorial Belt
    b += 0.60 * exp(-pow((lat - 30.0) / 3.2, 4.0));    // North Temperate Belt
    b += 0.50 * exp(-pow((lat + 31.5) / 3.4, 4.0));    // South Temperate Belt
    b += 0.40 * exp(-pow((lat - 43.0) / 3.0, 4.0));
    b += 0.38 * exp(-pow((lat + 45.0) / 3.5, 4.0));
    b += 0.14 * exp(-pow(lat / 2.2, 2.0));             // faint equatorial band
    return clamp(b, 0.0, 1.0);
  }
  float x = (lat / 180.0 + 0.5) * uBands.x * 2.0;
  float n = bandNoise(x, uSeed + 3u) * 0.65 + bandNoise(x * 2.3 + 11.0, uSeed + 5u) * 0.35;
  return smoothstep(0.38, 0.62, n);
}

/** Rotate d about the vortex centre c by an angle that falls off with distance: the flow swirls into it. */
vec3 gTwist(vec3 d, vec3 c, float rad, float amount) {
  vec3 o = d - c;
  float x2 = dot(o, o) / (rad * rad);
  if (x2 > 9.0) return d;
  return gRotAxis(d, c, amount * exp(-x2));
}

/** Smooth zonal jet profile (radians of longitude shift): neighbouring latitudes slide past each other. */
float zonalShear(float latR) {
  float s = float(uSeed % 64u);
  // Gentle: a stronger or finer-scaled profile shears the zones into combed, brush-stroke streaks.
  return 0.16 * sin(latR * 11.0 + s) + 0.04 * sin(latR * 27.0 + 1.7 * s);
}

vec3 gasColor(vec3 dIn, float ta) {
  vec3 d = dIn;
  float turb = uBands.z;
  float lat0 = degrees(asin(clamp(d.y, -1.0, 1.0)));
  float lon0 = atan(-d.z, d.x);

  // ---- great storm: an anticyclonic oval the zonal flow bends around, its interior spun into a spiral
  float spotE = 10.0;
  vec2 sl = vec2(0.0);
  vec3 dv = d;
  if (uSpot.w > 0.0) {
    vec3 c = gLatLon(uSpot.x, uSpot.y);
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 north = cross(c, east);
    sl = vec2(dot(d, east), dot(d, north)) / uSpot.z;
    if (dot(d, c) > 0.0) {
      spotE = sl.x * sl.x + sl.y * sl.y / 0.34;
      // Elliptic twist (preserves the oval's aspect): fast in the ring, calmer in the core.
      vec2 e = vec2(sl.x, sl.y / 0.58);
      float r2 = dot(e, e);
      float th = sign(-uSpot.x) * uSpot.w * (2.5 * exp(-r2 * 0.9) - 0.9 * exp(-r2 * 4.0));
      float cs = cos(th), sn = sin(th);
      e = vec2(cs * e.x - sn * e.y, sn * e.x + cs * e.y);
      vec2 s2 = vec2(e.x, e.y * 0.58) * uSpot.z;
      dv = normalize(c * dot(d, c) + east * s2.x + north * s2.y);
    }
  }

  // ---- vortices: anticyclonic ovals (white in the zones), cyclonic barges (dark in the belts), and many
  //      unseen eddies that only stir the bands. Each one twists the sampling direction.
  float ovals = 0.0, ovalRim = 0.0, barges = 0.0;
  int nv = uJovian > 0.5 ? 30 : int(6.0 + 24.0 * uBands.w);
  for (int i = 0; i < 30 + gLoopZero; i++) {
    if (i >= nv) break;
    vec3 r = gSeed3(uSeed, uint(i) + 300u);
    float la, lo, rad, kind;   // kind: 1 white oval, -1 dark barge, 0 eddy
    if (uJovian > 0.5) {
      if (i < 6)       { la = -40.5 + 2.0 * (r.x - 0.5); lo = float(i) * 47.0 + 20.0 + r.y * 15.0; rad = mix(0.013, 0.02, r.z); kind = 1.0; }
      else if (i == 6) { la = -33.0; lo = 250.0; rad = 0.026; kind = 1.0; }           // oval BA
      else if (i < 11) { la = 15.5 + 1.5 * (r.x - 0.5); lo = float(i) * 83.0 + r.y * 30.0; rad = mix(0.010, 0.016, r.z); kind = -1.0; }
      else if (i < 16) { la = (r.x > 0.5 ? 1.0 : -1.0) * mix(27.0, 52.0, r.y); lo = r.z * 360.0 + float(i) * 37.0; rad = mix(0.008, 0.014, fract(r.z * 13.0)); kind = 1.0; }
      else             { la = (r.x * 2.0 - 1.0) * 60.0; lo = r.y * 360.0; rad = mix(0.015, 0.04, r.z); kind = 0.0; }
    } else {
      la = (r.x * 2.0 - 1.0) * 62.0; lo = r.y * 360.0;
      // The first dozen slots may hold bright ovals with probability uBands.w (as many as before the
      // vortex rework, same seeds and places); the rest only stir the bands.
      kind = (i < 12 && r.z < uBands.w) ? 1.0 : 0.0;
      rad = kind > 0.0 ? mix(0.016, 0.034, fract(r.z * 17.0)) : mix(0.012, 0.04, fract(r.z * 17.0));
    }
    vec3 c = gLatLon(la, lo);
    float hemi = la < 0.0 ? -1.0 : 1.0;
    float spin = (kind < 0.0 ? 1.0 : -1.0) * hemi * (kind == 0.0 ? mix(0.8, 1.8, fract(r.x * 7.0 + r.y)) : mix(2.2, 4.0, fract(r.x * 7.0 + r.y)));
    dv = gTwist(dv, c, rad * (kind == 0.0 ? 1.0 : 1.6), spin * turb);
    if (kind != 0.0) {
      // Ovals are a little flattened along the flow.
      vec3 o = d - c;
      vec3 eastC = normalize(cross(vec3(0.0, 1.0, 0.0), c));
      float ox = dot(o, eastC), oy = dot(o, cross(c, eastC));
      float x = sqrt(ox * ox * 0.55 + oy * oy) / rad;
      if (kind > 0.0) {
        ovals = max(ovals, uJovian > 0.5 ? smoothstep(1.0, 0.45, x) : smoothstep(1.3, 0.6, x));
        ovalRim = max(ovalRim, smoothstep(1.55, 1.05, x) * smoothstep(0.7, 1.05, x));
      } else {
        barges = max(barges, smoothstep(1.0, 0.55, x));
      }
    }
  }

  // ---- shear: the flow slides zonally at a rate that changes with latitude, so features drawn out along it
  float latV = degrees(asin(clamp(dv.y, -1.0, 1.0)));
  vec3 ds = gRotY(dv, zonalShear(radians(latV)) * turb);
  vec3 q = vec3(ds.x, ds.y * 3.0, ds.z);
  vec3 w = gWarp(q * 2.2 + 1.3, 3, uSeed + 11u);
  float f1 = 3.4, f2 = 15.0, f3 = 60.0;
  float n1 = gFbm(q * f1 + w * 0.35, gOctaves(f1, 2.0, ta, 4), 2.0, 0.55, uSeed + 13u);
  float n2 = gFbm(q * f2 + w * 0.8, gOctaves(f2, 2.0, ta, 4), 2.0, 0.6, uSeed + 17u);
  float n3 = gFbm(vec3(ds.x, ds.y * 1.6, ds.z) * f3 + w * 1.5, gOctaves(f3, 2.0, ta, 4), 2.0, 0.6, uSeed + 19u);
  // Belts are convective and churned; this nearly isotropic, strongly warped field supplies their texture.
  vec3 w2 = gWarp(ds * 7.0 + 3.1, 2, uSeed + 43u);
  float nt = gFbm(ds * 24.0 + w2 * 1.1, gOctaves(24.0, 2.0, ta, 5), 2.0, 0.58, uSeed + 47u);

  float disp = (n1 * 5.0 + n2 * 1.8 + n3 * 0.5) * turb;        // degrees
  // The flow parts around the great storm.
  float around = exp(-spotE * 0.55) * uSpot.w;
  disp += around * sign(sl.y) * degrees(uSpot.z) * 0.5 * (1.0 - smoothstep(0.0, 1.2, abs(sl.y)) * 0.5);
  float lat = latV + disp;

  float belt = beltProfile(lat);
  // Shear instabilities along belt edges: the edge curls into small waves and eddies.
  float edge = 4.0 * belt * (1.0 - belt);
  belt = clamp(belt + edge * (n2 * 1.1 + nt * 0.9) * turb, 0.0, 1.0);
  float b = belt * uBands.y;

  vec3 col = mix(uPal[0], uPal[1], b);
  // Deep, darker cores inside belts, broken by pale rifts; zones stay smoother and brighter.
  float core = smoothstep(0.05, 0.45, n2 * 0.7 + n1 * 0.5 + nt * 0.5);
  col = mix(col, uPal[2], b * core * 0.7);
  float rift = smoothstep(0.18, 0.42, nt + n3 * 0.4) * smoothstep(0.35, 0.8, b);
  col = mix(col, uPal[0] * 0.96, rift * 0.3 * turb);
  col *= 1.0 + (nt * (0.10 + 0.22 * b) + n3 * 0.10 + n2 * 0.08) * (0.35 + 0.65 * uBands.y);

  if (uStyle == 0) {
    if (uJovian > 0.5) {
      // Colour provinces: a faintly ochre Equatorial Zone, a redder North Equatorial Belt, a paler south.
      float ez = exp(-pow(lat / 7.0, 2.0));
      col *= mix(vec3(1.0), vec3(1.03, 0.97, 0.86), ez * 0.8);
      float neb = exp(-pow((lat - 13.0) / 6.0, 4.0));
      col *= mix(vec3(1.0), vec3(1.05, 0.93, 0.86), neb);
      // Festoons: blue-grey plumes trailing south-west from the NEB's southern edge into the EZ,
      // with dark "hot spots" at their roots.
      float lonF = lon0 * (13.0 / (2.0 * G_PI)) + (lat - 7.0) * 0.07 + n1 * 0.45 + n2 * 0.15;
      float cell = fract(lonF) - 0.5;
      float plume = exp(-pow(cell / mix(0.07, 0.16, smoothstep(7.5, 1.0, lat)), 2.0));
      float strip = smoothstep(0.5, 2.5, lat) * smoothstep(9.5, 7.0, lat);
      float fest = plume * strip * (0.6 + 0.4 * smoothstep(-0.2, 0.3, n2));
      col = mix(col, uPal[3] * 0.72, fest * 0.7 * turb);
      float hot = exp(-pow(cell / 0.07, 2.0)) * exp(-pow((lat - 7.3) / 0.9, 2.0));
      col = mix(col, uPal[3] * 0.32, hot * 0.75 * turb);
    } else {
      // Blue-grey festoons trailing from belt edges into the bright zones.
      float fest = edge * smoothstep(0.15, 0.5, n2 - n1 * 0.3) * (1.0 - b);
      col = mix(col, uPal[3], fest * 0.4 * turb);
    }
    // Polar regions: darker, bluish-grey, mottled by small storms.
    float polar = smoothstep(50.0, 72.0, abs(lat0 + disp * 0.3));
    col = mix(col, uPal[4] * (1.0 + nt * 0.45 + n3 * 0.25), polar * 0.8);
  } else if (uStyle == 1) {
    // Ice giant: polar brightening and high white methane cirrus streaks.
    float polar = smoothstep(50.0, 85.0, abs(lat0));
    col = mix(col, uPal[4] * 1.06, polar * 0.5);
    vec3 qc = vec3(ds.x, ds.y * 9.0, ds.z);
    float cirrus = gRidged(qc * 9.0 + w, gOctaves(9.0, 2.0, ta, 5), 2.0, 0.55, uSeed + 23u);
    float where = smoothstep(0.1, 0.5, gFbm(d * 2.2 + 7.0, 3, 2.0, 0.5, uSeed + 29u)) * exp(-pow((abs(lat0) - 32.0) / 14.0, 2.0));
    col = mix(col, uPal[3], smoothstep(0.62, 0.9, cirrus) * where * uBands.w * 1.4);
  } else {
    // Toxic deck: chevrons opening westward from the equator (sheared lat-lon pattern), polar hoods.
    float lon = atan(-d.z, d.x);
    float sh = lon + 1.4 * abs(d.y) + n1 * 0.6;
    vec3 qv = vec3(cos(sh), d.y * 2.4, sin(sh));
    float streak = gFbm(qv * 2.3 + w * 0.3, gOctaves(2.3, 2.0, ta, 7), 2.0, 0.58, uSeed + 31u);
    col = mix(col, uPal[2], smoothstep(-0.05, 0.4, streak) * 0.55);
    col = mix(col, uPal[3], smoothstep(0.15, -0.35, streak) * 0.35);
    col = mix(col, uPal[3], smoothstep(55.0, 80.0, abs(lat0)) * 0.4);
  }

  // ---- ovals, barges and the great storm on top
  vec3 ovalCol = mix(uPal[0] * 1.14, uPal[3], uStyle == 1 ? 0.6 : 0.0) * (1.0 + nt * 0.12);
  col *= 1.0 - ovalRim * 0.16;
  col = mix(col, ovalCol, ovals * 0.8);
  col = mix(col, uPal[2] * vec3(1.0, 0.86, 0.80) * 0.85, barges * 0.75);
  if (uSpot.w > 0.0 && spotE < 4.0) {
    float rr = sqrt(spotE);
    float inside = smoothstep(1.02, 0.78, rr + nt * 0.1 + n3 * 0.05);
    // Spiral structure comes from the twisted turbulence; the colour deepens toward a ring around a paler core.
    float swirl = nt * 0.8 + n2 * 0.6 + n3 * 0.3;
    vec3 sc = uPal[5] * (1.0 + swirl * 0.8);
    float ring = exp(-pow((rr - 0.62) / 0.22, 2.0));
    sc = mix(sc, uPal[5] * vec3(0.86, 0.78, 0.76), ring * 0.45);
    sc = mix(sc, mix(uPal[5], uPal[0], 0.4), smoothstep(0.42, 0.0, rr) * 0.4);
    // Red Spot Hollow: a pale, ragged collar where the belt is pushed aside.
    float collar = smoothstep(1.5, 1.05, rr + n2 * 0.2) * (1.0 - inside);
    col = mix(col, uPal[0] * mix(1.0, 1.04, uStyle == 1 ? 0.0 : 1.0), collar * 0.45 * uSpot.w);
    if (uStyle == 1) sc = uPal[5] * (1.0 + swirl * 0.3);
    col = mix(col, sc, inside * uSpot.w);
  }
  return max(col, vec3(0.0));
}

void main() {
  float ta = gTexelAngle();
  vec3 acc = vec3(0.0);
#if SS > 1
  for (int j = 0; j < SS; j++) {
    for (int i = 0; i < SS; i++) {
      vec2 o = (vec2(float(i), float(j)) + 0.5) / float(SS) - 0.5;
      acc += gasColor(normalize(gFaceDir(uFace, (gl_FragCoord.xy + o) * uInvSize)), ta);
    }
  }
  acc /= float(SS * SS);
#else
  acc = gasColor(normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize)), ta);
#endif
  outColor = vec4(acc, 1.0);
}
`;

/* ------------------------------------------------------------------ knowledge-limited bodies */

/** One colour (the disc-averaged look of a body known only from afar). */
export const FLAT_COLOR_FRAG = /* glsl */ `
${GLSL_PRECISION}
uniform int uFace;
uniform float uInvSize;
uniform vec3 uColor;
out vec4 outColor;
void main() { outColor = vec4(uColor, 1.0); }
`;
