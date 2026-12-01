/**
 * Chunks shared by the runtime (per-frame) shaders. All runtime shading happens in the body-fixed
 * frame with the planet radius as the unit of length: `uCamPos` / `uSunDir` are provided in that frame.
 */

import { GLSL_PRECISION } from './common';

/**
 * Runtime materials are RawShaderMaterials: their program depends only on source + defines (not on
 * the scene's lights, tone mapping or output colour space), so they can be compiled ahead of time
 * and are shared by every view of the same variant.
 */
export const RUNTIME_VERTEX_HEADER = /* glsl */ `
${GLSL_PRECISION}
in vec3 position;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
`;
export const RUNTIME_FRAGMENT_HEADER = GLSL_PRECISION;

/** Logarithmic-depth support equivalent to three's logdepthbuf chunks (the define is set by createRuntimeMaterial). */
export const GLSL_LOGDEPTH_VERT_PARS = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
out float vFragDepth;
out float vIsPerspective;
#endif
`;
export const GLSL_LOGDEPTH_VERT = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  vFragDepth = 1.0 + gl_Position.w;
  vIsPerspective = float(projectionMatrix[2][3] == -1.0);
#endif
`;
export const GLSL_LOGDEPTH_FRAG_PARS = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
uniform float logDepthBufFC;
in float vFragDepth;
in float vIsPerspective;
#endif
`;
/** Must run before any `discard` (gl_FragDepth has to be written on every path once it is used). */
export const GLSL_LOGDEPTH_FRAG = /* glsl */ `
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2(vFragDepth) * logDepthBufFC * 0.5;
#endif
`;

export const GLSL_FRAME_UNIFORMS = /* glsl */ `
uniform vec3 uCamPos;     // camera, body frame, planet radii
uniform vec3 uSunDir;     // unit vector toward the star, body frame
uniform vec3 uSunColor;   // linear RGB * relative irradiance
`;

/** Vertex shader for sphere-like hulls: `uHull` scales the unit mesh so it encloses the analytic sphere. */
export const HULL_VERTEX = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
uniform float uHull;
out vec3 vPos;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vPos = position * uHull;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vPos, 1.0);
  ${GLSL_LOGDEPTH_VERT}
}
`;

export const GLSL_SPHERE = /* glsl */ `
/**
 * Analytic view-ray / sphere set-up. Returns the pixel coverage of a sphere of radius R
 * (1 inside, 0 outside, antialiased over one pixel inside the limb) and the near hit point.
 * For rays that graze past the limb inside the antialiasing band the closest point is used.
 */
float gSphereCover(vec3 ro, vec3 rd, float R, out vec3 hit) {
  float b = dot(ro, rd);
  float d2 = dot(ro, ro) - b * b;          // squared distance of the ray from the centre
  float imp = sqrt(max(d2, 0.0));
  float cover = clamp((R - imp) / max(fwidth(imp), 1e-7), 0.0, 1.0);
  float t = -b - sqrt(max(R * R - d2, 0.0));
  hit = ro + rd * t;
  return cover;
}
`;
