/**
 * Cloud shell (hero detail): a sphere just above the surface, shaded from the baked coverage field.
 * Bright on the day side, warm at the terminator (sunlight reddened by its long path through the
 * air), a hint of self-shadowing from the coverage gradient, dark - but still occluding - at night.
 */
import { GLSL_MATH } from './common';
import { GLSL_ATMOSPHERE, GLSL_ATMOSPHERE_UNIFORMS } from './atmosphere';
import { GLSL_CLOUD_SAMPLING, GLSL_CLOUD_UNIFORMS } from './clouds';
import { GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_SPHERE, HULL_VERTEX, RUNTIME_FRAGMENT_HEADER } from './runtimeCommon';

export const CLOUD_SHELL_VERTEX = HULL_VERTEX;

export const CLOUD_SHELL_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_MATH}
${GLSL_FRAME_UNIFORMS}
${GLSL_SPHERE}
${GLSL_CLOUD_UNIFORMS}
${GLSL_CLOUD_SAMPLING}
uniform sampler3D uNoise;
uniform vec3 uCloudColor;
uniform vec3 uSkyColor;
uniform vec4 uVisualB;       // x haze, y molten, z cloudiness, w time
in vec3 vPos;
layout(location = 0) out highp vec4 outColor;

#ifdef HAS_ATMO
${GLSL_ATMOSPHERE_UNIFORMS}
${GLSL_ATMOSPHERE}
#endif

void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec3 ro = uCamPos;
  vec3 rd = normalize(vPos - ro);
  float Rc = 1.0 + uCloudParams.z;
  vec3 hit;
  float cover = gSphereCover(ro, rd, Rc, hit);
  if (cover <= 0.0) discard;
  vec3 N = normalize(hit);
  vec3 V = -rd;
  vec3 L = uSunDir;
  float muS = dot(N, L);

  float lod = gCloudLod(N);
  vec4 cf = gCloudFieldLod(N, lod);
  // Sub-texel breakup of the coverage field: three octaves of tiling noise, eroding mostly the
  // edges (thick cores stay solid). The finest octave only matters up close, where the baked
  // field is magnified; there it turns texel-sized blobs into lumpy cumulus tops instead of smears.
  float t = uCloudParams2.z;
  vec4 d1 = texture(uNoise, N * 46.0 + vec3(0.004, 0.0, 0.003) * t);
  vec4 d2 = texture(uNoise, N.yzx * 173.0 - vec3(0.0, 0.006, 0.004) * t);
  vec4 d3 = texture(uNoise, N.zxy * 590.0 + vec3(0.005, 0.003, 0.0) * t);
  float close = 1.0 - smoothstep(0.0, 1.5, lod);
  float detail = (d1.a - 0.5) * 0.7 + (d2.a - 0.5) * 0.45 + (d3.a - 0.5) * 0.4 * close;
  float edge = 1.0 - smoothstep(0.0, 0.45, cf.a - uCloudParams.x);
  float field = cf.a + detail * uCloudParams2.y * mix(0.55, 1.0, edge);
  float a = gCloudAlpha(field);
  if (a <= 0.002) discard;

  // Optical thickness proxy: how far the field is above the threshold.
  float thick = clamp((field - uCloudParams.x) / 0.55, 0.0, 1.0);

#ifdef HAS_ATMO
  vec3 sunT = gAtmSunTransmittance(Rc, muS);
#else
  vec3 sunT = vec3(smoothstep(-0.02, 0.02, muS));
#endif
  // Cloud tops sit above the ground's horizon: they stay lit a little past the terminator, in light
  // reddened by its long path through the air (sunT).
  float lit = smoothstep(-0.06, 0.05, muS);

  // Relief: treat the coverage field as a height field and light its slope. Billows read most at
  // low sun; the detail gradients add lumpy tops up close.
  vec3 grad = cf.rgb + ((d1.rgb - 0.5) * 0.55 + (d2.rgb - 0.5) * 0.3 * close) * uCloudParams2.y;
  grad -= N * dot(grad, N);
  float relief = mix(0.55, 0.95, 1.0 - smoothstep(0.1, 0.6, muS));
  vec3 Nc = normalize(N - grad * relief);
  float wrap = 0.35;
  float ndl = clamp((dot(Nc, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float ndl0 = clamp((muS + wrap) / (1.0 + wrap), 0.0, 1.0);
  // Self-shadow: coverage rising toward the sun means thicker cloud between us and the light.
  vec3 Lt = L - N * muS;
  float occl = exp(-max(dot(grad, Lt), 0.0) * 1.8);
  float day = smoothstep(-0.10, 0.20, muS);
  // Sunlit tops: thick cores reflect most (multiple scattering), thin veils less; shaded flanks
  // keep some light from scattering inside the cloud.
  float shade = mix(0.5, 1.0, occl) * mix(0.8, 1.0, thick);
  vec3 direct = uSunColor * sunT * lit * mix(ndl0, ndl, 0.8) * shade;
  vec3 sky = uSkyColor * uSunColor * smoothstep(-0.14, 0.32, muS) * mix(vec3(1.0), sunT, 0.6);
  // Thin cloud is greyer and lets the ground show; thick cores are the brightest.
  vec3 albedo = uCloudColor * mix(0.8, 1.04, thick);
  vec3 col = albedo * (direct + sky * mix(0.95, 0.75, thick));
  // Forward scattering: looking toward the sun, thin cloud edges light up (silver lining).
  float cosT = dot(rd, L);
  float g = 0.7;
  float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * cosT, 1e-3), 1.5) * 0.08;
  float thin = (1.0 - thick) * (1.0 - thick);
  col += uCloudColor * uSunColor * sunT * lit * hg * thin * (0.35 + 0.65 * a);

#ifdef HAS_ATMO
  col *= gAtmViewTransmittance(N, Rc, V, ro, length(ro));
#endif

  // Opacity: thin veils are translucent; on the night side clouds only dim what is below.
  float alpha = a * mix(0.5, 1.0, smoothstep(0.0, 0.7, thick)) * uCloudParams2.x * mix(0.82, 1.0, day);
  alpha *= cover;
  outColor = vec4(col * alpha, alpha);
}
`;
