/**
 * Cloud cover: bake shaders (coverage field -> packed cube) and the runtime sampling chunk shared
 * by the cloud shell, the surface (cloud shadows) and the atmosphere shell.
 *
 * Packed cube: rgb = gradient of the coverage field (body frame, tangent), a = coverage field.
 * Coverage is a continuous field; the runtime thresholds it, so `cloudiness` changes cover without re-baking.
 */
import { GLSL_CUBE, GLSL_MATH, GLSL_NOISE, GLSL_PRECISION } from './common';

/* ------------------------------------------------------------------ bake: coverage field (float cube) */

export const CLOUD_FIELD_FRAG = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_NOISE}
${GLSL_CUBE}
uniform int uFace;
uniform float uInvSize;
uniform uint uSeed;
uniform float uCyclones;     // 0..1 strength of mid-latitude storm systems
uniform float uZonal;        // 0..1 strength of the latitudinal climate bands
uniform float uStreak;       // 0..1 zonal stretching (wispy, wind-sheared decks)
out vec4 outColor;

#define N_STORMS 14

/** Jittered 3D cellular noise: x = distance to the nearest feature point, y = to the second nearest. */
vec2 cWorley(vec3 x, uint s) {
  vec3 i = floor(x);
  vec3 f = x - i;
  ivec3 p = ivec3(i);
  float f1 = 9.0, f2 = 9.0;
  for (int k = 0; k < 27 + gLoopZero; k++) {
    ivec3 o = ivec3(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
    vec3 r = vec3(o) + 0.12 + 0.76 * gHash3(p + o, s) - f;
    float dd = dot(r, r);
    if (dd < f1) { f2 = f1; f1 = dd; } else if (dd < f2) { f2 = dd; }
  }
  return sqrt(vec2(f1, f2));
}

/** 0..1 weight of a feature of frequency f that a texel of angular size ta resolves (fades instead of aliasing). */
float cResolve(float f, float ta) { return smoothstep(0.6, 1.6, 1.0 / (f * ta * 3.0)); }

/**
 * Mesoscale convective texture, -0.5..0.5: blends closed stratocumulus cells (cloudy cells, narrow clear
 * lanes), open cells (cloud rings around clear centres) and popcorn cumulus (isolated puffs) by regime.
 */
float cCells(vec3 q, float f, float regime, float popcorn, uint s) {
  vec2 w = cWorley(q * f, s);
  float edge = w.y - w.x;                                   // 0 on cell walls
  // Each pattern is roughly zero-mean, so the texture redistributes cloud rather than removing it.
  float closed = smoothstep(0.03, 0.2, edge) - 0.78;        // cell interiors cloudy
  // Open cells: softer, irregular walls (cell size varies with f1) so rings don't read as a regular net.
  float open = (0.32 - smoothstep(0.08, 0.5 + 0.25 * w.x, edge)) * 0.7;
  float puff = 0.3 - smoothstep(0.25, 0.65, w.x);           // isolated round puffs
  float v = mix(closed, open, smoothstep(0.75, 1.15, regime));
  return mix(v, puff, popcorn);
}

float cloudField(vec3 d, float ta) {
  float s = d.y;
  float al = asin(clamp(abs(s), 0.0, 1.0));

  // --- mid-latitude cyclones: a gentle swirl of the large-scale domain and a broad comma-shaped band.
  // The swirl is kept small and smooth (strong differential rotation combs fine noise into concentric
  // lines); the small scales are barely swirled so convective cells stay round.
  vec3 p = d;
  vec3 pm = d;
  float arms = 0.0;
  for (int i = 0; i < N_STORMS + gLoopZero; i++) {
    vec3 r = gSeed3(uSeed, uint(i) + 100u);
    float hemi = (i % 2 == 0) ? 1.0 : -1.0;
    float clat = hemi * radians(mix(36.0, 64.0, r.x));
    float clon = (float(i / 2) + r.y * 0.9) * (G_TAU / float(N_STORMS / 2)) + hemi * 0.4;
    vec3 c = vec3(cos(clat) * cos(clon), sin(clat), -cos(clat) * sin(clon));
    float R = mix(0.15, 0.30, r.z);
    float x = acos(clamp(dot(d, c), -1.0, 1.0)) / R;
    if (x < 3.0) {
      float fade = smoothstep(3.0, 2.3, x);              // no seam at the cut-off radius
      float env = exp(-x * x * 0.6) * fade;
      // Cyclonic rotation: counter-clockwise in the north, clockwise in the south.
      float twist = hemi * 2.3 * env / (0.42 + x) * uCyclones;
      p = gRotAxis(p, c, twist);
      pm = gRotAxis(pm, c, twist * 0.2);
      vec3 e1 = gPerp(c);
      vec3 e2 = cross(c, e1);
      float phi = atan(dot(d, e2), dot(d, e1));
      // One broad logarithmic arm (the comma head wrapping into the centre) ...
      float sp = cos(phi + hemi * 2.3 * log(x + 0.12) + r.x * G_TAU);
      float band = smoothstep(0.05, 0.85, 0.5 + 0.5 * sp);
      // ... whose tail (the trailing cold front) reaches further out on one side only.
      float side = 0.5 + 0.5 * cos(phi + hemi * 1.2 * log(x + 0.12) + r.x * G_TAU - 0.9 * hemi);
      float tail = exp(-x * x * 0.18) * fade * smoothstep(0.55, 1.0, side) * smoothstep(0.6, 1.4, x);
      float dry = smoothstep(0.0, 0.35, x);                  // small clear centre / dry slot
      arms += ((env * band * dry) * 1.1 + tail * 0.55 - env * 0.32) * uCyclones;
    }
  }

  // --- large (synoptic) scale in the swirled domain.
  vec3 w = gWarp(p * 1.6 + 4.2, 3, uSeed + 7u);
  vec3 q = p + w * 0.2;
  vec3 qs = vec3(q.x, q.y * (1.0 + 2.2 * uStreak), q.z);
  float n1 = gFbm(qs * 2.9, 4, 2.0, 0.52, uSeed + 11u);

  // --- mesoscale in the barely swirled domain (keeps its shape, no combing).
  vec3 wm = gWarp(pm * 5.0 + 1.3, 2, uSeed + 19u);
  vec3 qm = pm + w * 0.2 + wm * 0.035;
  vec3 qms = vec3(qm.x, qm.y * (1.0 + 2.2 * uStreak), qm.z);
  int o2 = gOctaves(11.0, 2.1, ta, 6);
  float n2 = gFbm(qms * 11.0, o2, 2.1, 0.55, uSeed + 23u);

  // --- zonal climatology (coverage bias by latitude).
  float deg = degrees(al);
  float lat = degrees(asin(clamp(s, -1.0, 1.0)));
  float itcz = exp(-pow((lat - 6.0) / 9.0, 2.0));
  float subtropic = exp(-pow((deg - 24.0) / 9.5, 2.0));
  float storm = exp(-pow((deg - 52.0) / 13.0, 2.0));
  float polar = smoothstep(66.0, 84.0, deg);

  // ITCZ: not a solid belt but a chain of mesoscale convective clusters (round anvil blobs) with
  // clear or popcorn-cumulus gaps between them.
  float cl = gFbm(qm * vec3(5.5, 9.0, 5.5) + 3.7, 3, 2.0, 0.5, uSeed + 41u);
  float clusters = smoothstep(-0.08, 0.2, cl + 0.15 * n2);
  float clim = itcz * (0.6 * clusters - 0.04) - 0.30 * subtropic + 0.22 * storm + 0.06 * polar;

  float c = 0.62 + clim * uZonal + n1 * 0.95 + n2 * 0.42 + arms * 0.48;

  // --- cellular convection where the sky is partly cloudy: thick decks stay solid, clear air stays clear.
  // Regime: closed stratocumulus decks over the cool subtropics, open cells in cold outbreaks behind
  // storms, popcorn cumulus in the moist tropics.
  float regime = 0.5 + gNoise(q * 3.3 + 9.1, uSeed + 53u) * 0.9 + 0.25 * storm - 0.25 * subtropic;
  float popcorn = gSat(itcz * 1.2 + 0.4 * exp(-pow(deg / 14.0, 2.0))) * 0.85;
  // Cloud streets: cells drawn out along the (zonal) wind in places.
  float street = smoothstep(0.1, 0.5, gNoise(q * 2.2 + 17.0, uSeed + 59u)) * (1.0 - itcz);
  vec3 qc = qm + wm * 0.01;
  qc = vec3(qc.x, qc.y * (1.0 + 1.3 * street), qc.z) * vec3(1.0 - 0.45 * street, 1.0, 1.0 - 0.45 * street);
  float cells = 0.0;
  float r60 = cResolve(60.0, ta), r150 = cResolve(150.0, ta);
  if (r60 > 0.0) cells += cCells(qc, 60.0, regime, popcorn, uSeed + 31u) * r60;
  if (r150 > 0.0) cells += 0.4 * cCells(qc + 0.37, 150.0, regime, popcorn, uSeed + 37u) * r150;
  float partly = smoothstep(0.26, 0.6, c) * (1.0 - smoothstep(0.86, 1.15, c));
  c += cells * 0.26 * partly;

  // Thin high cirrus: faint wind-sheared wisps that only just reach the threshold.
  vec3 qi = q + w * 0.25;
  float ci = gFbm(vec3(qi.x * 5.0, qi.y * 15.0, qi.z * 5.0) + 2.1, gOctaves(15.0, 2.0, ta, 4), 2.0, 0.55, uSeed + 67u);
  float ciMask = smoothstep(0.0, 0.35, gNoise(q * 2.4 + 5.3, uSeed + 71u));
  c = max(c, 0.5 + uZonal * 0.1 * (storm + itcz) + (ci * 0.55 - 0.04) * ciMask);
  return c;
}

void main() {
  vec3 d = normalize(gFaceDir(uFace, gl_FragCoord.xy * uInvSize));
  outColor = vec4(cloudField(d, 1.5 * uInvSize), 0.0, 0.0, 1.0);
}
`;

/* ------------------------------------------------------------------ bake: pack gradient + coverage */

export const CLOUD_PACK_FRAG = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_CUBE}
uniform int uFace;
uniform float uInvSize;
uniform samplerCube uField;
uniform float uGradScale;
out vec4 outColor;

float fieldAt(vec2 px) { return texture(uField, normalize(gFaceDir(uFace, px * uInvSize))).r; }

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(gFaceDir(uFace, px * uInvSize));
  vec3 ax = normalize(gFaceDir(uFace, (px + vec2(1.0, 0.0)) * uInvSize)) - normalize(gFaceDir(uFace, (px - vec2(1.0, 0.0)) * uInvSize));
  vec3 ay = normalize(gFaceDir(uFace, (px + vec2(0.0, 1.0)) * uInvSize)) - normalize(gFaceDir(uFace, (px - vec2(0.0, 1.0)) * uInvSize));
  float hx = fieldAt(px + vec2(1.0, 0.0)) - fieldAt(px - vec2(1.0, 0.0));
  float hy = fieldAt(px + vec2(0.0, 1.0)) - fieldAt(px - vec2(0.0, 1.0));
  float det = dot(ax, cross(ay, n));
  vec3 grad = (hx * cross(ay, n) + hy * cross(n, ax)) / det;
  float c = texture(uField, n).r;
  outColor = vec4(clamp(grad * uGradScale, vec3(-1.0), vec3(1.0)) * 0.5 + 0.5, clamp(c * 0.5 + 0.25, 0.0, 1.0));
}
`;

/* ------------------------------------------------------------------ runtime sampling */

export const GLSL_CLOUD_UNIFORMS = /* glsl */ `
uniform samplerCube uCloudMap;
uniform vec4 uCloudParams;   // x = coverage threshold (field units), y = edge softness, z = shell altitude (radii), w = drift angle (rad)
uniform vec4 uCloudParams2;  // x = opacity, y = detail strength, z = time (s), w = cloud map texel angle
`;

export const GLSL_CLOUD_SAMPLING = /* glsl */ `
/**
 * Coverage field with slow differential drift: three zonal belts per hemisphere rotate rigidly at
 * different rates (tropical easterlies, mid-latitude westerlies, polar easterlies) and cross-fade
 * at their boundaries, so storm systems keep their shape while the belts shear past each other.
 * Returns rgb = field gradient (body frame, tangent), a = field value (0.5 = baseline threshold).
 */
vec4 gCloudFieldLod(vec3 d, float lod) {
  float a = uCloudParams.w;
  float s = abs(d.y);
  float inner = step(s, 0.68);
  float aLo = mix(-a, a, inner);            // tropics drift west (+), mid-latitudes east (-)
  float aHi = mix(0.35 * a, -a, inner);     // polar belt drifts slowly west
  float w = mix(smoothstep(0.84, 0.92, s), smoothstep(0.40, 0.50, s), inner);
  vec4 lo = textureLod(uCloudMap, gRotY(d, aLo), lod);
  vec4 hi = textureLod(uCloudMap, gRotY(d, aHi), lod);
  vec3 gLo = gRotY(lo.rgb * 2.0 - 1.0, -aLo);
  vec3 gHi = gRotY(hi.rgb * 2.0 - 1.0, -aHi);
  return vec4(mix(gLo, gHi, w), (mix(lo.a, hi.a, w) - 0.25) * 2.0);
}

/**
 * Mip level of a cloud lookup along the per-pixel direction d, capped: the coarsest levels hold
 * per-face averages, which the coverage threshold turns into whole faces of cloud or none (a straight
 * seam near the limb, where grazing rays select them). Call in uniform control flow.
 */
float gCloudLod(vec3 d) {
  float texel = 1.5707963 / float(textureSize(uCloudMap, 0).x);
  float g = max(length(dFdx(d)), length(dFdy(d)));
  return clamp(log2(max(g, 1e-9) / texel), 0.0, 4.0);
}

vec4 gCloudField(vec3 d) {
  return gCloudFieldLod(d, gCloudLod(d));
}

/** Cloud opacity 0..1 from a field value (plus optional detail offset). */
float gCloudAlpha(float field) {
  return smoothstep(uCloudParams.x - uCloudParams.y, uCloudParams.x + uCloudParams.y, field);
}
`;

