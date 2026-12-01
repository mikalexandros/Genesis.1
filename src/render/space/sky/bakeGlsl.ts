/**
 * Bake shader for the diffuse sky: the Milky Way seen from inside the disc (a line-of-sight
 * integral through a disc + bulge + dust model, so the band is right for any observer position),
 * emission nebulae, distant galaxies and the unresolved faint-star carpet.
 */
import { NOISE_GLSL } from '../shared';
import { GALAXY_COUNT, NEBULA_COUNT } from './frame';

export const BAKE_VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

export const BAKE_FRAG = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;

uniform int uFace;
uniform mat3 uGalFromSky;
uniform vec3 uObserver;   // kly, galactic frame
uniform float uSeed;
uniform float uTexSize;
uniform vec4 uNebulaPos[${NEBULA_COUNT}];
uniform vec3 uNebulaColor[${NEBULA_COUNT}];
uniform vec4 uGalaxyPos[${GALAXY_COUNT}];
uniform vec3 uGalaxyShape[${GALAXY_COUNT}];

${NOISE_GLSL}

/* GL cube-map face convention, so texture(samplerCube, dir) reads back the same direction. */
vec3 faceDir(int f, vec2 ab) {
  if (f == 0) return vec3(1.0, -ab.y, -ab.x);
  if (f == 1) return vec3(-1.0, -ab.y, ab.x);
  if (f == 2) return vec3(ab.x, 1.0, ab.y);
  if (f == 3) return vec3(ab.x, -1.0, -ab.y);
  if (f == 4) return vec3(ab.x, -ab.y, 1.0);
  return vec3(-ab.x, -ab.y, -1.0);
}

// Old disc light is close to neutral (a little warm); young arm populations are bluer; the bulge is
// an old, metal-rich K-giant glow.
const vec3 DISC_COLOR = vec3(0.80, 0.80, 0.90);
const vec3 ARM_COLOR = vec3(0.52, 0.66, 1.0);
const vec3 BULGE_COLOR = vec3(1.0, 0.70, 0.46);
const vec3 EXTINCTION = vec3(0.66, 1.0, 1.50);   // dust reddens what shines through it
// Dust is not black: it scatters the galaxy's own starlight back, brown and faint.
const vec3 DUST_ALBEDO = vec3(0.24, 0.17, 0.11);

/* Emission and dust along one line of sight. Returns light; trans = what survives from infinity. */
vec3 milkyWay(vec3 g, float angular, out vec3 trans) {
  const int STEPS = 40;
  const float T_MAX = 75.0;
  vec3 light = vec3(0.0);
  vec3 tau = vec3(0.0);
  float t0 = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float f1 = float(i + 1) / float(STEPS);
    float t1 = T_MAX * f1 * f1 * (0.25 + 0.75 * f1);
    float dt = t1 - t0;
    float t = 0.5 * (t0 + t1);
    t0 = t1;
    vec3 p = uObserver + g * t;
    float R = length(p.xz);
    float ay = abs(p.y);

    // Two logarithmic spiral arms: they vary the band along its length.
    float phase = 2.0 * (atan(p.z, p.x) - 2.4 * log(R + 1.5)) + uSeed;
    float arm = 0.5 + 0.5 * cos(phase);
    arm *= arm;

    float disc = exp(-R / 14.0) * (0.72 * exp(-ay / 0.30) + 0.28 * exp(-ay / 1.05));
    float young = exp(-R / 14.0) * exp(-ay / 0.16) * arm;
    float rb = length(vec3(p.x, p.y * 1.55, p.z));
    float bulge = 7.5 * exp(-rb / 0.95) + 1.3 * exp(-rb / 2.6);

    // Dust: a thin layer, clumped into lanes. Finer octaves are dropped with distance so the
    // far side of the galaxy does not alias.
    float n = fbm(p * vec3(1.7, 4.6, 1.7) + uSeed * 3.1, t < 9.0 ? 5 : (t < 25.0 ? 4 : 3));
    float lanes = smoothstep(0.38, 0.78, n);
    float dust = exp(-R / 28.0) * exp(-ay / 0.15) * (0.10 + 2.7 * lanes) * (0.55 + 0.9 * arm) * angular;
    dust *= smoothstep(0.0, 0.35, t);           // nothing right in front of the lens

    vec3 dTau = EXTINCTION * dust * 0.6 * dt;
    vec3 emit = disc * DISC_COLOR * 0.95 + young * ARM_COLOR * 0.9 + bulge * BULGE_COLOR;
    emit += dust * DUST_ALBEDO * (disc * 1.4 + bulge * 0.35);
    light += emit * exp(-tau - 0.5 * dTau) * dt;
    tau += dTau;
  }
  trans = exp(-tau);
  return light;
}

/* One layer of the faint-star carpet: at most one soft dot per lattice cell. */
vec3 carpet(vec3 d, float scale, float seed, float density) {
  vec3 p = d * scale;
  vec3 c = floor(p);
  vec3 f = p - c;
  vec3 h = hash33(c + seed);
  vec3 sp = 0.5 + (h - 0.5) * 0.56;
  vec3 dv = f - sp;
  float r2 = dot(dv, dv);
  float pick = hash31(c * 1.31 + seed + 3.1);
  float on = step(pick, density);
  float m = hash31(c * 0.73 + seed + 7.7);
  float flux = 0.06 + 0.94 * pow(m, 7.0);
  float t = hash31(c * 2.17 + seed + 1.3);
  vec3 col = t < 0.55 ? vec3(0.72, 0.83, 1.0) : (t < 0.85 ? vec3(1.0, 0.95, 0.86) : vec3(1.0, 0.72, 0.46));
  return col * (on * flux * exp(-r2 / 0.036));
}

void main() {
  vec3 dir = normalize(faceDir(uFace, vUv * 2.0 - 1.0));
  vec3 g = uGalFromSky * dir;

  // Wispy angular structure of the dust, on top of the spatial lanes.
  vec3 q = g * vec3(7.0, 17.0, 7.0) + uSeed;
  vec3 warp = vec3(fbm(q * 0.6 + 4.0, 3), fbm(q * 0.6 + 11.0, 3), fbm(q * 0.6 + 23.0, 3));
  float wisp = fbm(q + 1.6 * warp, 5);
  // Fine filaments threaded through the clouds (dark nebulae are stringy, not blobs). Stretched
  // along the plane, and the same warp bends them with the larger clouds.
  float fil = ridged(g * vec3(26.0, 58.0, 26.0) + 3.0 * warp + uSeed * 1.7, 4);
  float angular = mix(0.15, 2.3, smoothstep(0.30, 0.76, wisp)) * (0.55 + 0.9 * fil * fil);

  vec3 trans;
  vec3 mw = milkyWay(g, angular, trans);

  // Compress the dynamic range: the band stays a backdrop, the core still glows.
  float lum = dot(mw, vec3(0.25, 0.6, 0.15));
  float mapped = 0.52 * (1.0 - exp(-lum * 0.24));
  vec3 col = mw * (mapped / max(lum, 1e-5));
  // Unresolved starlight is a little grainy.
  float grain = fbm(dir * uTexSize * 0.11, 2);
  col *= 0.86 + 0.28 * grain;

  // Deep-space floor: indigo, slowly varying, never flat black.
  float tone = fbm(dir * 1.7 + uSeed, 3);
  vec3 base = mix(vec3(0.0030, 0.0036, 0.0105), vec3(0.0062, 0.0040, 0.0125), tone);
  col += base * (0.8 + 0.5 * fbm(dir * 4.0 + 9.0, 3));

  float tr = dot(trans, vec3(0.3, 0.5, 0.2));

  // Emission nebulae.
  for (int i = 0; i < ${NEBULA_COUNT}; i++) {
    vec3 c = uNebulaPos[i].xyz;
    float r = uNebulaPos[i].w;
    float cd = dot(dir, c);
    if (cd > cos(r * 1.25)) {
      float a = acos(clamp(cd, -1.0, 1.0)) / r;
      vec3 nq = dir * (2.4 / r) + float(i) * 13.7;
      float body = fbm(nq + 1.4 * fbm(nq * 1.6 + 2.0, 3), 5);
      float fil = ridged(nq * 1.25 + body, 4);
      float m = smoothstep(1.15, 0.0, a + (body - 0.5) * 0.9);
      m = m * m * smoothstep(0.30, 0.72, body * 0.75 + fil * 0.4);
      col += uNebulaColor[i] * m * (0.45 + 1.5 * fil * fil) * (0.35 + 0.65 * tr);
    }
  }

  // Hα knots (star-forming regions) strung along the plane, behind the same dust.
  {
    float plane = exp(-abs(g.y) / 0.035);
    float k = fbm(g * 42.0 + uSeed * 5.3, 4);
    float knot = smoothstep(0.62, 0.80, k) * fbm(g * 140.0 + 7.0, 3);
    col += vec3(1.0, 0.24, 0.34) * knot * plane * 0.055 * (0.25 + 0.75 * tr);
  }

  // Distant galaxies: small elliptical smudges, hidden behind the dust of the plane.
  for (int i = 0; i < ${GALAXY_COUNT}; i++) {
    vec3 c = uGalaxyPos[i].xyz;
    float r = uGalaxyPos[i].w;
    float cd = dot(dir, c);
    if (cd > cos(r * 4.0)) {
      vec3 e1 = normalize(cross(c, abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
      vec3 e2 = cross(c, e1);
      vec2 uv = vec2(dot(dir, e1), dot(dir, e2)) / r;
      float ca = cos(uGalaxyShape[i].y), sa = sin(uGalaxyShape[i].y);
      uv = vec2(ca * uv.x + sa * uv.y, (-sa * uv.x + ca * uv.y) / uGalaxyShape[i].x);
      float rr = length(uv);
      float I = uGalaxyShape[i].z * (0.55 * exp(-rr * 2.6) + 0.9 * exp(-rr * rr * 26.0));
      vec3 gc = mix(vec3(1.0, 0.86, 0.68), vec3(0.62, 0.74, 1.0), smoothstep(0.0, 1.2, rr));
      col += gc * I * tr * smoothstep(4.0, 2.5, rr);
    }
  }

  // Faint-star carpet: denser where the band is bright, thinned by dust.
  float bandLum = dot(col, vec3(0.3, 0.5, 0.2));
  float density = clamp(0.035 + 1.6 * bandLum, 0.0, 0.42);
  float s = uTexSize / 6.3;
  vec3 stars = carpet(dir, s, uSeed, density) * 0.34
             + carpet(dir.zxy, s * 0.58, uSeed + 31.0, density * 0.8) * 0.5;
  // A small cube cannot resolve them: there they would read as blobs, so they are toned down.
  float res = clamp(uTexSize / 1024.0, 0.0, 1.0);
  col += stars * (0.4 + 0.6 * tr) * clamp(res * res, 0.2, 1.0);

  // Hide quantisation of the packed-float target.
  col *= 1.0 + (hash31(vec3(gl_FragCoord.xy, float(uFace) + uSeed)) - 0.5) * 0.02;
  outColor = vec4(max(col, 0.0), 1.0);
}`;
