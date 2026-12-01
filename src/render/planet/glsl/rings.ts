/**
 * Planetary rings: a flat annulus in the equatorial plane (y = 0 of the body frame), shaded with
 * the classic single-scattering slab solution so the lit face, the unlit face (light filtering
 * through thin parts) and the planet's shadow all behave. The radial profile lives in a 1D texture
 * (rgb = particle colour, a = optical depth / uRingParams.z) shared with the globe's ring shadow.
 */
import { GLSL_MATH } from './common';
import {
  GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_LOGDEPTH_VERT, GLSL_LOGDEPTH_VERT_PARS,
  RUNTIME_FRAGMENT_HEADER, RUNTIME_VERTEX_HEADER,
} from './runtimeCommon';

const GLSL_RING_UNIFORMS = /* glsl */ `
uniform sampler2D uRingTex;
uniform vec4 uRingParams;   // x inner radius, y outer radius (planet radii), z optical depth at a = 1, w brightness
`;

/** Shadow of the rings on the globe: sunlight transmittance for a surface point p (unit) and sun direction l. */
export const GLSL_RING_SHADOW = /* glsl */ `
${GLSL_RING_UNIFORMS}
float gRingShadow(vec3 p, vec3 l) {
  if (abs(l.y) < 1e-4) return 1.0;
  float t = -p.y / l.y;
  if (t <= 0.0) return 1.0;
  float r = length((p + l * t).xz);
  float u = (r - uRingParams.x) / (uRingParams.y - uRingParams.x);
  if (u <= 0.0 || u >= 1.0) return 1.0;
  float tau = textureLod(uRingTex, vec2(u, 0.5), 1.5).a * uRingParams.z;
  return exp(-tau / max(abs(l.y), 0.08));
}
`;

export const RING_VERTEX = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
out vec3 vPos;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${GLSL_LOGDEPTH_VERT}
}
`;

export const RING_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_MATH}
${GLSL_FRAME_UNIFORMS}
${GLSL_RING_UNIFORMS}
in vec3 vPos;
layout(location = 0) out highp vec4 outColor;

void main() {
  ${GLSL_LOGDEPTH_FRAG}
  float r = length(vPos.xz);
  float span = uRingParams.y - uRingParams.x;
  float u = (r - uRingParams.x) / span;
  float fw = max(fwidth(u), 1e-5);
  float edge = clamp(u / fw, 0.0, 1.0) * clamp((1.0 - u) / fw, 0.0, 1.0);
  if (edge <= 0.0) discard;

  vec4 prof = texture(uRingTex, vec2(u, 0.5));
  float tau = prof.a * uRingParams.z;
  vec3 V = normalize(uCamPos - vPos);
  vec3 L = uSunDir;
  float muV = max(abs(V.y), 0.03);
  float muS = max(abs(L.y), 0.03);

  // Planet shadow: does the ray toward the sun pass through the unit sphere?
  float bl = dot(vPos, L);
  float d = sqrt(max(dot(vPos, vPos) - bl * bl, 0.0));
  float pen = max(fwidth(d) * 1.5, 0.004);
  float lit = bl < 0.0 ? smoothstep(1.0 - pen, 1.0 + pen, d) : 1.0;

  // Single scattering in a slab of optical depth tau.
  float cosA = dot(V, L);                       // cos of the phase angle complement: 1 = back-scatter
  float back = 0.55 + 0.75 * pow(max(cosA, 0.0), 2.0) + 0.25 * cosA;   // icy particles favour back-scatter
  float fb = max(-cosA, 0.0);
  float fwd = 0.30 + 1.2 * fb * fb * fb * fb + 2.4 * pow(fb, 16.0);    // fine dust lights up when back-lit
  float refl = muS / (muS + muV) * (1.0 - exp(-tau * (1.0 / muS + 1.0 / muV)));
  float dm = muS - muV;
  float trans = abs(dm) < 1e-3
    ? tau / muS * exp(-tau / muS)
    : muS / dm * (exp(-tau / muS) - exp(-tau / muV));
  bool sameSide = V.y * L.y > 0.0;
  // Multiple scattering brightens dense rings on the lit face.
  float I = sameSide ? refl * back * (1.0 + 0.2 * (1.0 - exp(-tau))) : trans * fwd;

  vec3 col = prof.rgb * uSunColor * (I * lit * uRingParams.w);
  // Faint light reflected by the planet keeps the shadowed arc from going pure black.
  col += prof.rgb * uSunColor * 0.012 * (1.0 - exp(-tau)) * (1.0 - lit);
  float alpha = (1.0 - exp(-tau / muV)) * edge;
  outColor = vec4(col * edge, alpha);
}
`;
