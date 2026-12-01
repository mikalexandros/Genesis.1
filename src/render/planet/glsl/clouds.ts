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

float cloudField(vec3 d, float ta) {
  float s = d.y;
  float al = asin(clamp(abs(s), 0.0, 1.0));

  // --- mid-latitude cyclones: swirl the noise domain and add a comma-shaped spiral band.
  vec3 p = d;
  float arms = 0.0;
  float calm = 0.0;
  for (int i = 0; i < N_STORMS; i++) {
    vec3 r = gSeed3(uSeed, uint(i) + 100u);
    float hemi = (i % 2 == 0) ? 1.0 : -1.0;
    float clat = hemi * radians(mix(36.0, 64.0, r.x));
    float clon = (float(i / 2) + r.y * 0.9) * (G_TAU / float(N_STORMS / 2)) + hemi * 0.4;
    vec3 c = vec3(cos(clat) * cos(clon), sin(clat), -cos(clat) * sin(clon));
    float R = mix(0.15, 0.30, r.z);
    float x = acos(clamp(dot(d, c), -1.0, 1.0)) / R;
    if (x < 2.6) {
      float env = exp(-x * x * 0.75);
      // Cyclonic rotation: counter-clockwise in the north, clockwise in the south.
      float twist = hemi * 2.6 * env / (0.3 + x);
      p = gRotAxis(p, c, twist * uCyclones);
      vec3 e1 = gPerp(c);
      vec3 e2 = cross(c, e1);
      float phi = atan(dot(d, e2), dot(d, e1));
      float sp = cos(phi + hemi * 3.4 * log(x + 0.06) + r.x * G_TAU);
      float band = smoothstep(0.25, 0.95, 0.5 + 0.5 * sp);
      float eye = smoothstep(0.0, 0.22, x);
      arms += env * eye * (band * 1.15 - 0.42) * uCyclones;
      calm += env;
    }
  }

  // --- multi-scale turbulence in the (swirled) domain.
  vec3 w = gWarp(p * 1.7 + 4.2, 3, uSeed + 7u);
  vec3 q = p + w * 0.22;
  // Zonal stretch: sample slower along latitude circles.
  vec3 qs = vec3(q.x, q.y * (1.0 + 2.2 * uStreak), q.z);
  float n1 = gFbm(qs * 3.1, 4, 2.0, 0.55, uSeed + 11u);
  int o2 = gOctaves(13.0, 2.07, ta, 6);
  vec3 w2 = gWarp(q * 6.0, 2, uSeed + 19u);
  float n2 = gFbm((qs + w2 * 0.06) * 13.0, o2, 2.07, 0.58, uSeed + 23u);
  // Cellular convection (popcorn / closed cells): billowy and positive.
  int o3 = gOctaves(38.0, 2.0, ta, 4);
  float cells = 0.0;
  if (o3 > 0) {
    float b = 0.5, f = 38.0;
    for (int i = 0; i < o3; i++) {
      cells += b * (1.0 - 2.0 * abs(gNoise(q * f + w2 * 0.3, uSeed + 31u + uint(i))));
      b *= 0.5; f *= 2.0;
    }
  }

  // --- zonal climatology (coverage bias by latitude).
  float deg = degrees(al);
  float itcz = exp(-pow((degrees(asin(clamp(s, -1.0, 1.0))) - 6.0) / 7.5, 2.0));
  float subtropic = exp(-pow((deg - 24.0) / 9.5, 2.0));
  float storm = exp(-pow((deg - 52.0) / 13.0, 2.0));
  float polar = smoothstep(66.0, 84.0, deg);
  float clim = 0.34 * itcz - 0.30 * subtropic + 0.22 * storm + 0.06 * polar;

  float c = 0.5 + clim * uZonal + n1 * 0.95 + n2 * 0.5 + arms * 0.42;
  // Convective texture where it is already cloudy-ish; the ITCZ is the most cellular.
  c += cells * (0.10 + 0.16 * itcz * uZonal) * smoothstep(0.25, 0.6, c);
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

