/**
 * Atmosphere shell (hero detail): single scattering (Rayleigh + Mie) integrated along the view ray,
 * with closed-form (Chapman) optical depth toward the sun at every sample - so the planet's shadow,
 * the reddening of grazing sunlight and the forward-scattering rim of a back-lit limb all come out
 * of the same integral.
 *
 * Compositing: the surface and cloud shaders already attenuate themselves by the view transmittance,
 * so over the disc this pass only ADDS in-scattered light (alpha 0); beyond the limb it also dims the
 * sky behind by the path transmittance (premultiplied alpha). With clouds, in-scatter from below the
 * cloud deck is hidden in proportion to the cloud opacity under the ray.
 */
import { GLSL_MATH } from './common';
import { GLSL_ATMOSPHERE, GLSL_ATMOSPHERE_UNIFORMS } from './atmosphere';
import { GLSL_CLOUD_SAMPLING, GLSL_CLOUD_UNIFORMS } from './clouds';
import { GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, HULL_VERTEX, RUNTIME_FRAGMENT_HEADER } from './runtimeCommon';

export const ATMOSPHERE_VERTEX = HULL_VERTEX;

export const ATMOSPHERE_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_MATH}
${GLSL_FRAME_UNIFORMS}
${GLSL_ATMOSPHERE_UNIFORMS}
${GLSL_ATMOSPHERE}
#ifdef HAS_CLOUDS
${GLSL_CLOUD_UNIFORMS}
${GLSL_CLOUD_SAMPLING}
#endif
uniform float uScatterGain;
in vec3 vPos;
layout(location = 0) out highp vec4 outColor;

void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec3 ro = uCamPos;
  vec3 rd = normalize(vPos - ro);
  float Rt = uAtmShape.z;
  float b = dot(ro, rd);
  float d2 = dot(ro, ro) - b * b;
  if (d2 >= Rt * Rt) discard;
  float hOut = sqrt(Rt * Rt - d2);
  float t0 = max(-b - hOut, 0.0);
  float t1 = -b + hOut;
  if (t1 <= 0.0) discard;

  bool ground = false;
  if (d2 < 1.0 && b < 0.0) {
    float tg = -b - sqrt(1.0 - d2);
    if (tg > 0.0) { t1 = tg; ground = true; }
  }

  // Samples are concentrated around the densest point of the path (closest approach to the
  // planet, or the ground hit) with quadratic spacing on either side.
  float tc = clamp(-b, t0, t1);
  float la = tc - t0;
  float lb = t1 - tc;
  float sa = sqrt(la), sb = sqrt(lb);
  float us = sa / max(sa + sb, 1e-6);
  float jitter = gIGN(gl_FragCoord.xy);

  float cloudR = 0.0;
  float cloudHide = 0.0;
#ifdef HAS_CLOUDS
  cloudR = 1.0 + uCloudParams.z;
  if (ground) {
    float tcl = -b - sqrt(max(cloudR * cloudR - d2, 0.0));
    // Inside a branch (no derivatives): a fixed, moderately filtered level - it only dims the haze.
    vec4 cf = gCloudFieldLod(normalize(ro + rd * tcl), 2.0);
    cloudHide = gCloudAlpha(cf.a) * uCloudParams2.x;
  }
#endif

  float cosT = -dot(uSunDir, -rd);   // scattering angle between incoming light and the direction to the camera
  float odR = 0.0, odM = 0.0;
  vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  vec3 extR = uAtmBetaR + uAtmBetaA;
  // Twilight wedge. Straight-line single scattering leaves the limb of a back-lit planet inside the
  // geometric shadow (seen from a few radii the limb lies 10-20 degrees past the terminator), while
  // the real ring comes from refraction and multiple scattering. Stand-in: light that grazed the
  // planet about 1.5 scale heights up (hence sunset-coloured) bleeds a limited angle into the shadow.
  const float TWILIGHT_WRAP = 0.11;   // 1 - cos(27 deg)
  vec3 twilight = 0.6 * exp(-(extR * sqrt(6.2832 * uAtmShape.x) * 0.223
    + uAtmBetaMExt * sqrt(6.2832 * uAtmShape.y) * exp(-1.5 * uAtmShape.x / uAtmShape.y)));
  // Over the disc the wedge would paint a broad orange band across the night side: keep it to the limb.
  if (ground) twilight *= 0.1;
  for (int i = 0; i < STEPS; i++) {
    float u = (float(i) + jitter) / float(STEPS);
    float t, dt;
    if (u < us) {
      float x = 1.0 - u / us;
      t = tc - la * x * x;
      dt = la * 2.0 * x / us;
    } else {
      float x = (u - us) / max(1.0 - us, 1e-6);
      t = tc + lb * x * x;
      dt = lb * 2.0 * x / max(1.0 - us, 1e-6);
    }
    dt /= float(STEPS);
    vec3 p = ro + rd * t;
    float r = length(p);
    float rhoR = exp(min((1.0 - r) / uAtmShape.x, 40.0));
    float rhoM = exp(min((1.0 - r) / uAtmShape.y, 40.0));
    vec3 tauView = extR * (odR + 0.5 * rhoR * dt) + uAtmBetaMExt * (odM + 0.5 * rhoM * dt);
    odR += rhoR * dt;
    odM += rhoM * dt;
    float muS = dot(p, uSunDir) / r;
    vec3 sunT = gAtmSunTransmittance(r, muS);
    if (muS < 0.0) {
      float rt = r * sqrt(max(1.0 - muS * muS, 0.0));
      sunT = max(sunT, twilight * smoothstep(1.0 - TWILIGHT_WRAP, 1.0, rt));
    }
    vec3 att = sunT * exp(-tauView);
    float vis = 1.0 - cloudHide * step(r, cloudR);
    sumR += att * (rhoR * dt * vis);
    sumM += att * (rhoM * dt * vis);
  }

  vec3 inscatter = uSunColor * uScatterGain * (sumR * uAtmBetaR * (gPhaseR(cosT) * gMsRayleigh()) + sumM * uAtmBetaM * gPhaseMs(cosT, uAtmShape.w));
  // Looking toward the sun through the limb: the real forward peak (and multiple scattering) is far
  // brighter than single scattering against a sun normalised to 1, and the lit layer is only a pixel
  // or two tall - lift it so a back-lit planet keeps its glowing ring.
  float fwd = max(cosT, 0.0);
  fwd *= fwd; fwd *= fwd;
  inscatter *= 1.0 + 7.0 * fwd * fwd;
  if (ground) {
    // Twilight band over the disc: just past the terminator the ground is dark but the air above it
    // still catches grazing, reddened sunlight, and the higher scattering orders it feeds (which the
    // marched single scattering leaves out) glow orange-red. Estimated from the sunlight actually
    // reaching three heights of the column above the ground point (planet shadow and Chapman
    // reddening included), so it only appears where that air is lit and fades smoothly into the night.
    vec3 pg = ro + rd * t1;
    float muG = dot(pg, uSunDir) / length(pg);
    float night = 1.0 - smoothstep(-0.05, 0.01, muG);
    if (night > 0.0 && muG > -0.4) {
      vec3 lit = vec3(0.0);
      for (int k = 0; k < 3; k++) {
        float h = uAtmShape.x * (1.0 + 1.6 * float(k));
        // Squared: the light the higher orders redistribute has crossed the grazing path again.
        vec3 tr = gAtmSunTransmittance(1.0 + h, muG);
        lit += tr * tr * exp(-h / uAtmShape.x);
      }
      vec3 column = 1.0 - exp(-(uAtmBetaR * uAtmShape.x + uAtmBetaM * uAtmShape.y));
      float fwdT = 0.7 + 0.6 * max(cosT, 0.0);
      inscatter += uSunColor * uScatterGain * lit * column * (night * fwdT * 0.6);
    }
  }
  // Break up 8-bit banding in the smooth glow (the tone-mapped gradient is very shallow).
  float grain = gIGN(gl_FragCoord.xy + 37.0) + gIGN(gl_FragCoord.yx + 91.0) - 1.0;
  inscatter *= 1.0 + grain * 0.02;

  float alpha = 0.0;
  if (!ground) {
    vec3 T = exp(-(extR * odR + uAtmBetaMExt * odM));
    alpha = 1.0 - gLuma(T);
  }
  outColor = vec4(inscatter, alpha);
}
`;
