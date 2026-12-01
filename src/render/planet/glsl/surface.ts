/**
 * Runtime surface shader. One source, compile-time variants:
 *
 *   SURF_GAS      cloud-deck bodies (gas / ice giants, toxic worlds): colour map only
 *   SURF_LOW      low detail: no detail noise, clouds composited inline, closed-form atmosphere glow
 *   HAS_ATMO      body has an atmosphere (sun reddening, aerial perspective)
 *   HAS_CLOUDS    cloud cube available (shadows at hero detail, inline layer at low detail)
 *   HAS_RINGS     ring shadow on the globe
 *   HAS_GEO       world-map layer (territory fills, borders, selection) - see ../mapLayer.ts
 *   PROC_LIFE     procedural solid world (not Earth): vegetation recedes spatially with BodyVisualState
 *                 vegetation, microbial blooms / mats (uLifeA), alien light tint, ruins (uCivA) on the
 *                 baked settlement mask (map B alpha)
 *
 * Baked inputs (see glsl/bakeEarth.ts):  A rgb ice-free ground colour, a vegetation
 *                                        B rgb normal offset, a emissive mask (sqrt)
 *                                        C r height, g ice margin, b inland water, a lava field
 * Every BodyVisualState field is applied here, per pixel, from those maps - nothing is re-baked.
 */
import { GLSL_MATH } from './common';
import { GLSL_ENCODING } from './encoding';
import { GLSL_ATMOSPHERE, GLSL_ATMOSPHERE_UNIFORMS } from './atmosphere';
import { GLSL_CLOUD_SAMPLING, GLSL_CLOUD_UNIFORMS } from './clouds';
import { GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_SPHERE, HULL_VERTEX, RUNTIME_FRAGMENT_HEADER } from './runtimeCommon';
import { GLSL_RING_SHADOW } from './rings';

export const SURFACE_VERTEX = HULL_VERTEX;

export const SURFACE_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_MATH}
${GLSL_ENCODING}
${GLSL_FRAME_UNIFORMS}
${GLSL_SPHERE}

uniform samplerCube uMapA;
#ifndef SURF_GAS
uniform samplerCube uMapB;
uniform samplerCube uMapC;
#endif
#ifndef SURF_LOW
uniform sampler3D uNoise;
#endif

uniform vec4 uVisualA;      // x vegetation, y temperature anomaly (C), z sea level (km), w city lights
uniform vec4 uVisualB;      // x haze, y molten, z cloudiness, w time (s)

uniform vec3 uOceanShallow;
uniform vec3 uOceanMid;
uniform vec3 uOceanDeep;
uniform vec3 uSnowColor;
uniform vec3 uSeaIceColor;
uniform vec3 uBareA;
uniform vec3 uBareB;
uniform vec3 uEmissiveColor;   // city lights (or other baked emissive)
uniform vec3 uLavaColor;
uniform vec3 uSkyColor;        // ambient sky light on the day side (linear RGB, already scaled)
uniform vec3 uCloudColor;
uniform vec4 uShade;           // x relief strength, y lunar (Lommel-Seeliger) mix, z ocean roughness (alpha), w night ambient
uniform vec4 uShade2;          // x ocean amount (0 = no liquid), y ice amount, z polar amplification, w limb darkening (gas)
uniform vec4 uDetail;          // x detail noise frequency, y coast breakup (km), z ice-edge breakup (C), w detail normal strength
uniform vec4 uGlow;            // x baseline lava-field threshold (> 1 = none), y thermal glow strength (0 = none)
uniform vec3 uLightTone;       // tone of the dimmest night lights relative to uEmissiveColor (sodium fringe)
uniform vec4 uLifeA;           // rgb microbial bloom / mat tint, a strength (0 = no native life shown)
uniform vec4 uCivA;            // x ruins 0..1

in vec3 vPos;
layout(location = 0) out highp vec4 outColor;

#ifdef HAS_ATMO
${GLSL_ATMOSPHERE_UNIFORMS}
${GLSL_ATMOSPHERE}
#endif
#ifdef HAS_CLOUDS
${GLSL_CLOUD_UNIFORMS}
${GLSL_CLOUD_SAMPLING}
#endif
#ifdef HAS_RINGS
${GLSL_RING_SHADOW}
#endif

vec3 tangentPart(vec3 v, vec3 n) { return v - n * dot(v, n); }

#ifdef HAS_GEO
uniform mediump sampler2D uGeoIds;    // equirectangular territory index + 1 (R8, nearest)
uniform mediump sampler2D uGeoData;   // per territory: row 0 fill rgb + opacity, row 1 selected / hovered / owner
uniform vec4 uGeoParams;           // x layer on, y border strength, zw id texture size

int gGeoId(ivec2 p, ivec2 size) {
  p.x = p.x - size.x * int(floor(float(p.x) / float(size.x)));
  p.y = clamp(p.y, 0, size.y - 1);
  return int(texelFetch(uGeoIds, p, 0).r * 255.0 + 0.5);
}

/** Equirectangular uv of a body-fixed direction (core/geo.ts conventions). */
vec2 gGeoUv(vec3 n) {
  n = normalize(n);
  return vec2(atan(-n.z, n.x) / (2.0 * G_PI) + 0.5, acos(clamp(n.y, -1.0, 1.0)) / G_PI);
}

/**
 * Territory fill and border at a body-fixed direction. The four texels around the point vote with
 * bilinear weights: the winner fills, and the line where its share falls to one half is the border -
 * a smooth curve however far the id grid is magnified, one pixel wide at any zoom.
 * Returns the fill (linear rgb, opacity); \`line\` = xyz border colour, w coverage.
 */
vec4 gGeoLayer(vec3 N, out vec4 line) {
  line = vec4(0.0);
  vec2 size = uGeoParams.zw;
  vec2 st = gGeoUv(N) * size - 0.5;
  vec2 f = fract(st);
  ivec2 p0 = ivec2(floor(st));
  ivec2 isz = ivec2(size);
  int a = gGeoId(p0, isz);
  int b = gGeoId(p0 + ivec2(1, 0), isz);
  int c = gGeoId(p0 + ivec2(0, 1), isz);
  int d = gGeoId(p0 + ivec2(1, 1), isz);
  float wa = (1.0 - f.x) * (1.0 - f.y), wb = f.x * (1.0 - f.y), wc = (1.0 - f.x) * f.y, wd = f.x * f.y;
  float sa = wa + (b == a ? wb : 0.0) + (c == a ? wc : 0.0) + (d == a ? wd : 0.0);
  float sb = wb + (a == b ? wa : 0.0) + (c == b ? wc : 0.0) + (d == b ? wd : 0.0);
  float sc = wc + (a == c ? wa : 0.0) + (b == c ? wb : 0.0) + (d == c ? wd : 0.0);
  float sd = wd + (a == d ? wa : 0.0) + (b == d ? wb : 0.0) + (c == d ? wc : 0.0);
  int best = a; float sBest = sa;
  if (sb > sBest) { best = b; sBest = sb; }
  if (sc > sBest) { best = c; sBest = sc; }
  if (sd > sBest) { best = d; sBest = sd; }
  // The strongest territory on the other side of the nearest border.
  int other = best; float sOther = 0.0;
  if (a != best && sa > sOther) { other = a; sOther = sa; }
  if (b != best && sb > sOther) { other = b; sOther = sb; }
  if (c != best && sc > sOther) { other = c; sOther = sc; }
  if (d != best && sd > sOther) { other = d; sOther = sd; }

  vec4 fill = texelFetch(uGeoData, ivec2(best, 0), 0);
  vec4 flags = texelFetch(uGeoData, ivec2(best, 1), 0);
  vec4 flagsO = texelFetch(uGeoData, ivec2(other, 1), 0);
  vec3 rgb = pow(fill.rgb, vec3(2.2));
  float alpha = best == 0 ? 0.0 : fill.a;
  // Selection and hover lift the fill (and show even when the mode itself draws nothing).
  float lift = max(flags.r * 0.30, flags.g * 0.22);
  rgb = mix(rgb, vec3(1.0), lift * step(0.004, alpha));
  if (alpha < 0.004 && lift > 0.0 && best != 0) { rgb = vec3(0.85, 0.92, 1.0); alpha = lift; }

  // Texels per pixel, from the (seam-free) derivative of the direction.
  vec3 ddx = dFdx(N);
  vec3 ddy = dFdy(N);
  float tpp = max(length(ddx), length(ddy)) * size.y / G_PI / max(sqrt(1.0 - N.y * N.y), 0.25);
  float e = sBest - 0.5;
  float near = 1.0 - smoothstep(0.7, 1.3, tpp);
  float core = (1.0 - smoothstep(min(0.55 * tpp, 0.2), min(1.55 * tpp, 0.45), e)) * near;
  float wide = (1.0 - smoothstep(min(1.6 * tpp, 0.3), min(3.2 * tpp, 0.5), e)) * near;
  if (near < 1.0 && best != 0) {
    // Minified: the grid is finer than the screen, so compare with the neighbouring PIXELS instead
    // (a one-pixel line at any distance, where the texel-space test would only shimmer).
    int nx = gGeoId(ivec2(floor(gGeoUv(N + ddx) * size)), isz);
    int ny = gGeoId(ivec2(floor(gGeoUv(N + ddy) * size)), isz);
    int o2 = nx != best ? nx : ny;
    if (o2 != best) {
      other = o2;
      flagsO = texelFetch(uGeoData, ivec2(other, 1), 0);
      core = max(core, 1.0 - near);
      wide = max(wide, 1.0 - near);
    } else if (other != best) {
      core *= near; wide *= near;
    }
  }
  if (other != best && other != 0 && best != 0) {
    float selEdge = abs(flags.r - flagsO.r);
    float hovEdge = abs(flags.g - flagsO.g);
    float ownEdge = step(0.5 / 255.0, abs(flags.b - flagsO.b));
    // Ordinary borders thin out with distance and go once countries are a few pixels across.
    float far = 1.0 - smoothstep(5.0, 12.0, tpp);
    float plain = core * ownEdge * uGeoParams.y * far * mix(0.8, 0.5, smoothstep(1.0, 4.0, tpp));
    float marked = wide * max(selEdge, hovEdge * 0.8);
    line = vec4(mix(vec3(0.02, 0.025, 0.045), vec3(1.0), step(0.001, marked)), max(plain, marked));
  } else if (best != 0 && other == 0) {
    // Coast of a selected / hovered nation: outline it too (the sea itself stays untouched).
    line = vec4(vec3(1.0), wide * max(flags.r, flags.g * 0.8) * 0.9);
  }
  return vec4(rgb, alpha);
}
#endif

void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec3 ro = uCamPos;
  vec3 rd = normalize(vPos - ro);
  vec3 hit;
  float cover = gSphereCover(ro, rd, 1.0, hit);
  if (cover <= 0.0) discard;

  vec3 N = normalize(hit);
  vec3 V = -rd;
  vec3 L = uSunDir;
  float muS = dot(N, L);
  float muV = max(dot(N, V), 0.0);
  float camR = length(ro);

  // ---------------------------------------------------------------- sunlight reaching the ground
#ifdef HAS_ATMO
  vec3 sunT = gAtmSunTransmittance(1.0, muS);
#else
  vec3 sunT = vec3(smoothstep(-0.012, 0.012, muS));
#endif
  float shadow = 1.0;
#ifdef HAS_RINGS
  shadow *= gRingShadow(N, L);
#endif

  float cloudAbove = 0.0;
#ifdef HAS_CLOUDS
  // One lookup serves both the sun shadow (offset toward the sun by the shell altitude) and,
  // on the night side where the offset collapses, the cover straight above for dimming city lights.
  vec3 Lt = tangentPart(L, N);
  vec3 cDir = normalize(N + Lt * (uCloudParams.z / max(muS, 0.22)) * smoothstep(0.0, 0.12, muS));
  vec4 cf = gCloudField(cDir);
  cloudAbove = gCloudAlpha(cf.a) * uCloudParams2.x;
#ifndef SURF_LOW
  shadow *= 1.0 - 0.72 * cloudAbove;
#endif
#endif
  vec3 E = uSunColor * sunT * shadow;

#ifdef HAS_ATMO
  vec3 sky = uSkyColor * uSunColor * smoothstep(-0.14, 0.32, muS) * mix(vec3(1.0), sunT, 0.6) * (1.0 - 0.35 * cloudAbove);
#else
  vec3 sky = vec3(0.0);
#endif

  vec3 col;
  vec3 emissive = vec3(0.0);

#ifdef SURF_GAS
  // ---------------------------------------------------------------- cloud-deck bodies
  vec3 base = texture(uMapA, N).rgb;
  float lit = max(muS, 0.0) * mix(1.0, pow(max(muV, 1e-3), 0.35), uShade2.w);
  col = base * (E * lit + sky);
  col += base * uShade.w;
  if (uVisualA.w > 0.0) {
    // Unresolved disc (knowledge < 3) with detected night lights: a diffuse glow of the night side, as
    // bright as the resolved lights averaged over the disc (readable once lights are detected).
    emissive += uEmissiveColor * (0.01 + 0.04 * uVisualA.w) * smoothstep(0.1, -0.25, muS) * (0.55 + 0.45 * muV);
  }
  if (uGlow.y > 0.0) {
    // Hot giants glow in the infrared tail: darker belts (deeper, hotter) glow more.
    emissive += uLavaColor * uGlow.y * (0.4 + 0.8 * clamp(1.0 - gLuma(base) * 3.0, 0.0, 1.0)) * 0.06;
  }
#else
  // ---------------------------------------------------------------- solid bodies
  vec4 mA = texture(uMapA, N);
  vec4 mB = texture(uMapB, N);
  vec4 mC = texture(uMapC, N);
  float hKm = gDecodeHeight(mC.r);
  float margin = gDecodeMargin(mC.g);
  float inland = mC.b;
  float molten = uVisualB.y;

#ifndef SURF_LOW
  vec4 n1 = texture(uNoise, N * uDetail.x);
  vec4 n2 = texture(uNoise, N.zxy * (uDetail.x * 4.37) + 0.31);
  float dn1 = n1.a - 0.5;
  float dn2 = n2.a - 0.5;
  // A coarser octave (tens of km on Earth) bridges the gap between the baked texels and the fine detail.
  vec4 n0 = texture(uNoise, N.yzx * (uDetail.x * 0.23) + 0.17);
  // Its mips are not fine enough to average it out at orbital range, so it is faded by its own texel
  // footprint (64-texel tile): full strength close up, gone before it would read as whole-disc grain.
  float fp0 = length(fwidth(N)) * uDetail.x * 0.23 * 64.0;
  float dn0 = (n0.a - 0.5) * (1.0 - smoothstep(0.6, 3.0, fp0));
#else
  float dn0 = 0.0;
  float dn1 = 0.0;
  float dn2 = 0.0;
#endif

  // --- liquid: sea level against the baked height, antialiased in screen space so the shoreline
  //     stays crisp however far the map is magnified.
  float hd = hKm + (dn1 + 0.5 * dn2) * uDetail.y;
  float seaW = clamp((uVisualA.z - hd) / max(fwidth(hd), 1e-5) + 0.5, 0.0, 1.0);
  // Lake shores get the same sub-texel breakup as the coast, so magnified lakes are not round blobs.
  float inlandD = inland + (dn0 * 0.30 + dn1 * 0.18) * step(0.02, inland);
  float lakeW = clamp((inlandD - 0.5) / max(fwidth(inlandD), 1e-4) + 0.5, 0.0, 1.0);
  float boil = 1.0 - smoothstep(0.08, 0.45, molten);
  float water = max(seaW, lakeW) * uShade2.x * boil;
  float river = inland * (1.0 - lakeW) * (1.0 - seaW) * uShade2.x * boil;

  // --- ice and snow from the margin field; a warmer or colder climate just moves the threshold.
  float gain = 1.0 + uShade2.z * N.y * N.y;
  float mEff = margin - uVisualA.y * gain + (dn0 * 2.2 + dn1 * 1.4 + dn2) * uDetail.z;
  // The ramp widens to the screen-space rate of mEff, so a noisy margin never collapses to a speckled fringe.
  float iceW = max(1.5, fwidth(mEff) * 1.5);
  float ice = smoothstep(-iceW, iceW, mEff) * uShade2.y * (1.0 - smoothstep(0.0, 0.3, molten));

  // --- ground colour
  vec3 base = mA.rgb;
#ifndef SURF_LOW
  // Local contrast: put back the high frequencies that bicubic magnification of the bake smooths away
  // (a band-pass against a lower mip). The LOD bias leaves a residual at every mip, so the strength is
  // gated by the map's texel footprint: it only acts where the bake is magnified, not on whole-disc views.
  float fpMap = length(fwidth(N)) * float(textureSize(uMapA, 0).x);
  float lcK = 0.55 * (1.0 - smoothstep(0.6, 2.0, fpMap));
  vec3 baseBlur = texture(uMapA, N, 2.5).rgb;
  base = max(base + (base - baseBlur) * lcK, vec3(0.0));
#endif
#ifdef PROC_LIFE
  // The baked cover is the full potential; a partly realised biosphere keeps its lushest cores and
  // recedes from the margins (a patchy front, not a uniform fade).
  float vT = 1.0 - uVisualA.x;
  float realised = smoothstep(vT - 0.12, vT + 0.12, mA.a + dn1 * 0.35 + dn2 * 0.15) * step(0.002, uVisualA.x);
  float vegLoss = mA.a * (1.0 - realised);
#else
  float vegLoss = mA.a * (1.0 - uVisualA.x);
#endif
  float bl = gLuma(base);
  vec3 bare = mix(uBareA, uBareB, clamp(bl * 4.0 + dn1 * 0.8, 0.0, 1.0)) * (0.75 + 1.6 * bl);
  vec3 land = mix(base, bare, vegLoss);
  land *= 1.0 + dn2 * 0.30 + dn1 * 0.16 + dn0 * 0.30;
  land = mix(land, uOceanMid * 1.3 + 0.01, river * 0.75);
#ifdef PROC_LIFE
  // --- ruins of a dead civilization on its old settlement sites, readable from orbit: a wide blight of
  //     dead, ashen ground around them, dark scarred cores, and a dead street grid that resolves at two
  //     scales (districts from orbit, streets up close) - no lights, those are gone with the people.
  float ruinsAmt = uCivA.x;
  if (ruinsAmt > 0.0) {
    float rReach = (1.0 - ruinsAmt) * 0.35;
    float dry = 1.0 - seaW;
    float halo = smoothstep(rReach * 0.4, rReach * 0.4 + 0.22, mB.a + dn1 * 0.10 + dn2 * 0.05) * dry;
    float site = smoothstep(rReach, rReach + 0.14, mB.a + dn1 * 0.08) * dry;
    float k = sqrt(ruinsAmt);
    vec3 ash = vec3(0.30, 0.28, 0.25) * (0.55 + 0.9 * bl);
    land = mix(land, ash, halo * 0.55 * k);
    vec3 scar = vec3(0.035, 0.032, 0.03) * (0.7 + 0.8 * bl);
    land = mix(land, scar, site * 0.85 * k);
#ifndef SURF_LOW
    vec3 aN = abs(N);
    for (int gi = 0; gi < 2; gi++) {
      vec3 q = N * (gi == 0 ? 140.0 : 650.0);
      vec2 g = aN.x > aN.y && aN.x > aN.z ? q.yz : (aN.y > aN.z ? q.xz : q.xy);
      vec2 fw = fwidth(g);
      vec2 dl = abs(fract(g) - 0.5);
      vec2 lineW = (gi == 0 ? 0.10 : 0.07) + fw;
      float grid = max(1.0 - smoothstep(lineW.x - fw.x, lineW.x, 0.5 - dl.x), 1.0 - smoothstep(lineW.y - fw.y, lineW.y, 0.5 - dl.y));
      float resolve = 1.0 - smoothstep(0.12, 0.35, max(fw.x, fw.y));
      float on = (gi == 0 ? halo : site) * smoothstep(-0.1, 0.15, dn1 + 0.6 * dn2);
      land = mix(land, vec3(0.42, 0.40, 0.36) * (0.6 + 0.6 * bl), grid * resolve * on * k * (gi == 0 ? 0.55 : 0.6));
    }
#endif
  }
  // --- microbial mats on wet lowlands just above the shore
  if (uLifeA.a > 0.0) {
    float wet = exp(-max(hKm, 0.0) / 0.35) * (1.0 - seaW) * (1.0 - smoothstep(-1.0, 1.0, mEff));
    land = mix(land, uLifeA.rgb * (1.4 + 0.8 * bl), wet * uLifeA.a * 0.6 * clamp(0.7 + dn1 * 1.5, 0.0, 1.0));
  }
#endif
  vec3 snow = uSnowColor * (0.93 + 0.14 * (dn1 + dn2));
  land = mix(land, snow, ice);

  // --- ocean colour from depth: turquoise shelves -> blue -> deep navy
  float depth = max(uVisualA.z - hKm, 0.0);
  vec3 oc = mix(uOceanDeep, uOceanMid, exp(-depth / 1.3));
  // Shelves: only the shallowest water turns turquoise, and patchily (sediment, sea-grass, turbidity).
  float shelf = exp(-depth / 0.05) * clamp(0.75 + dn0 * 1.2 + dn1 * 0.6, 0.0, 1.0);
  oc = mix(oc, uOceanShallow, shelf * 0.8 * (1.0 - lakeW));
  // Lakes sit above sea level (no bathymetry): dark, deep-looking water, slightly greener at the margins.
  float lakeEdge = clamp(1.0 - (inland - 0.5) / max(fwidth(inland) * 3.0, 0.02), 0.0, 1.0);
  oc = mix(oc, mix(mix(uOceanMid, uOceanDeep, 0.45), uOceanShallow * 0.6, lakeEdge * 0.35), lakeW * (1.0 - seaW));
#ifdef PROC_LIFE
  if (uLifeA.a > 0.0) {
    // Blooms over the shelves: swirled by the currents, strongest in the shallows, absent under ice.
#ifndef SURF_LOW
    float swirl = smoothstep(0.42, 0.72, texture(uNoise, N * 6.0 + n1.rgb * 0.35).a + dn2 * 0.4);
#else
    float swirl = 0.5;
#endif
    float shelf = exp(-depth / 0.45);
    oc = mix(oc, uLifeA.rgb * (1.0 + 0.8 * shelf), uLifeA.a * (0.25 + 0.75 * shelf) * swirl * 0.8 * (1.0 - smoothstep(-1.5, 0.5, mEff)));
  }
#endif
  // Sea ice: pack ice breaks up toward its margin.
  float floe = smoothstep(0.25, 0.75, ice + (dn1 + dn2) * 0.9 * (1.0 - ice));
  float seaIce = ice * floe;
  oc = mix(oc, uSeaIceColor * (0.94 + 0.1 * dn2), seaIce);

  // --- molten crust
  float lavaAmt = 0.0;
  if (molten > 0.002) {
    float thr = 1.0 - molten * 0.92;
    lavaAmt = smoothstep(thr - 0.10, thr + 0.03, mC.a + dn1 * 0.12);
    vec3 crust = vec3(0.035, 0.028, 0.026) * (0.7 + 1.2 * bl);
    land = mix(land, crust, clamp(molten * 1.5, 0.0, 0.92));
    oc = mix(oc, crust, clamp(molten * 2.5, 0.0, 1.0));
    // Hottest where the lava field runs deepest, so a fully molten world keeps cooler, darker rafts
    // instead of saturating to a uniform glow.
    float excess = clamp((mC.a + dn1 * 0.12 - thr) / 0.9, 0.0, 1.0);
    float heat = lavaAmt * (0.3 + 1.2 * excess * excess);
    emissive += uLavaColor * heat * (0.8 + 0.5 * sin(uVisualB.w * 0.7 + mC.a * 40.0) * dn1 * 2.0);
    land = mix(land, vec3(0.02, 0.008, 0.004), lavaAmt * 0.8);
  }

  // --- baseline lava: lakes, vents and flows of volcanic / molten worlds (independent of the runtime
  //     molten state, which takes over when the crust melts)
  if (uGlow.y > 0.0) {
    float lv = smoothstep(uGlow.x - 0.035, uGlow.x + 0.015, mC.a + dn1 * 0.05) * (1.0 - smoothstep(0.05, 0.3, molten));
    if (lv > 0.0) {
      float heat = lv * (0.45 + 2.5 * clamp(mC.a - uGlow.x, 0.0, 0.3));
      land = mix(land, vec3(0.018, 0.008, 0.004), lv * 0.85);
      emissive += uLavaColor * heat * uGlow.y * (0.85 + 0.3 * dn2);
      water *= 1.0 - lv;
    }
  }

  // --- shading normals
  vec3 delta = gDecodeDelta(mB.rgb) * uShade.x;
#ifndef SURF_LOW
  float rough = clamp(length(delta) * 2.2 + 0.12, 0.0, 1.0);
  delta += tangentPart(n1.rgb - 0.5, N) * uDetail.w * rough;
  delta += tangentPart(n2.rgb - 0.5, N).yzx * uDetail.w * rough * 0.6;
  delta += tangentPart((n0.rgb - 0.5).zxy, N) * uDetail.w * rough * 0.8;
#endif
  vec3 Nl = normalize(N + delta * (1.0 - 0.75 * ice));
  float ndl = max(dot(Nl, L), 0.0);
  float lambert = ndl;
  float seeliger = 2.0 * ndl / (ndl + muV + 1e-3);
  float diffuse = mix(lambert, seeliger, uShade.y);
#ifdef HAS_GEO
  // ---------------------------------------------------------------- world map over the land
  vec3 geoGlow = vec3(0.0);
  float geoShown = 0.0;
  if (uGeoParams.x > 0.0) {
    vec4 geoLine;
    vec4 geoFill = gGeoLayer(N, geoLine);
    vec3 mapped = mix(land, geoFill.rgb * (0.9 + 0.6 * gLuma(land)), geoFill.a);
    mapped = mix(mapped, geoLine.rgb, geoLine.a);
    float shown = max(geoFill.a, geoLine.a);
    geoShown = shown;
    // A map must be readable on the night side as well: a faint unlit floor under the overlay.
    geoGlow = mapped * shown * 0.3 * smoothstep(0.3, -0.1, muS);
    land = mapped;
  }
#endif
  vec3 landRad = land * (E * diffuse + sky);

  // --- water: diffuse body colour + Fresnel sky reflection + GGX sun glint
#ifndef SURF_LOW
  vec3 wave = tangentPart(texture(uNoise, N * (uDetail.x * 2.1) + vec3(0.013, 0.007, -0.011) * uVisualB.w).rgb - 0.5, N);
  vec3 Nw = normalize(N + wave * 0.05);
#else
  vec3 Nw = N;
#endif
  float ndlw = max(dot(Nw, L), 0.0);
  float ndvw = max(dot(Nw, V), 1e-3);
  vec3 Hh = normalize(L + V);
  float ndh = max(dot(Nw, Hh), 0.0);
  float vdh = max(dot(V, Hh), 0.0);
  // Sea-state roughness: calm doldrums and horse latitudes, choppy trade-wind belts, rough westerlies
  // and Southern Ocean, with patchy gusts (glint streaks and dark calms, as seen from orbit).
  float sLat = abs(N.y);
  float windy = 0.62 + 0.38 * smoothstep(0.1, 0.25, sLat) * (1.0 - smoothstep(0.4, 0.5, sLat))
              + 0.75 * smoothstep(0.6, 0.8, sLat);
#ifndef SURF_LOW
  windy *= 0.8 + 0.7 * clamp((texture(uNoise, N * 7.0 + 0.5).a - 0.5) * 2.5 + 0.35, 0.0, 1.0);
#endif
  float alpha = uShade.z * windy * (1.0 + 0.5 * seaIce);
  float k = alpha * 0.5;
  float vis = 0.25 / ((ndvw * (1.0 - k) + k) * (ndlw * (1.0 - k) + k));
  float F = 0.02 + 0.98 * pow(1.0 - vdh, 5.0);
  // Two lobes: a tight core (the glint itself) and a broad sheen from the steepest wave facets.
  float aC = alpha * 0.45;
  float a2 = aC * aC;
  float dd = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = 0.55 * a2 / (G_PI * dd * dd);
  a2 = alpha * alpha * 2.2;
  dd = ndh * ndh * (a2 - 1.0) + 1.0;
  D += 0.45 * a2 / (G_PI * dd * dd);
  float spec = D * vis * F * ndlw * G_PI * (1.0 - seaIce);
  float Fv = 0.02 + 0.98 * pow(1.0 - ndvw, 5.0);
  // Deep water is dark but never black: a little up-welling light keeps its depth colour, and the
  // reflected sky (Fresnel) takes over toward the limb.
  vec3 waterRad = oc * (E * max(muS, 0.0) + sky) + E * spec + sky * Fv * 1.4 * (1.0 - seaIce);

  col = mix(landRad, waterRad, water);
  col += mix(land, oc, water) * uShade.w;

  // --- night lights: warm, only where the sun is down, hidden under cloud, drowned by a risen sea.
  //     A fine network (towns strung along roads, dark gaps between districts) where the detail resolves,
  //     tone-compressed cores that only just bloom, and a soft halo of light scattered by the air.
  float lightsOn = uVisualA.w;
  if (lightsOn > 0.0) {
    float reach = (1.0 - lightsOn) * 0.5;
    float on = smoothstep(reach, reach + 0.22, mB.a) * lightsOn;
    float lit = mB.a * mB.a * on;
    float halo = 0.0;
#ifndef SURF_LOW
    halo = texture(uMapB, N, 3.5).a;
    halo = halo * halo * on;
#endif
#ifndef SURF_LOW
    // Two octaves of ridged noise (towns strung along valleys and roads), each faded in only once its
    // cells span a few pixels, so the mean brightness is the same at every distance.
    float fill = smoothstep(0.4, 0.9, lit);
    for (int oi = 0; oi < 2; oi++) {
      vec3 q = N * (oi == 0 ? 22.0 : 105.0) + (oi == 0 ? 0.43 : 0.17);
      float rr = 1.0 - abs(texture(uNoise, oi == 0 ? q : q.yzx).a * 2.0 - 1.0);
      rr *= rr; rr *= rr;
      float resolve = 1.0 - smoothstep(0.03, 0.12, length(fwidth(q)));
      // Dense cores stay mostly filled in; the sprawl breaks up into the network.
      lit *= mix(1.0, mix(0.12 + 2.4 * rr, 0.7 + 0.6 * rr, fill), resolve);
    }
    lit *= 0.8 + 0.4 * clamp(0.5 + dn2 * 2.2, 0.0, 1.0);
#endif
    float night = smoothstep(0.10, -0.16, muS);
    // Dense cores burn whiter and just past the bloom threshold, the sprawl stays dim sodium; thin
    // cloud diffuses the glow instead of hiding it.
    vec3 tone = mix(uLightTone, vec3(1.0), smoothstep(0.15, 0.6, lit));
    tone = mix(tone, vec3(1.0, 0.93, 0.82) / max(uEmissiveColor, vec3(1e-3)) * max(max(uEmissiveColor.r, uEmissiveColor.g), uEmissiveColor.b), smoothstep(0.45, 0.9, lit) * 0.5);
    float core = lit * (0.65 + 0.5 * lit * lit) / (1.0 + 0.25 * lit);
    vec3 cityE = uEmissiveColor * tone * core + uEmissiveColor * uLightTone * halo * 0.15;
    emissive += cityE * night * (1.0 - 0.78 * cloudAbove) * (1.0 - water) * (1.0 - ice * 0.5);
  }
#ifdef HAS_GEO
  // City lights step back under the map so they do not read as data.
  emissive *= 1.0 - 0.75 * geoShown;
  emissive += geoGlow * (1.0 - water);
#endif
#endif

#if defined(SURF_LOW) && defined(HAS_CLOUDS)
  // ---------------------------------------------------------------- inline cloud layer (low detail)
  {
#ifdef HAS_ATMO
    vec3 cloudSun = gAtmSunTransmittance(1.0 + uCloudParams.z, muS);
#else
    vec3 cloudSun = sunT;
#endif
    vec3 cloudRad = uCloudColor * (uSunColor * cloudSun * max(muS + 0.08, 0.0) / 1.08 + sky);
    col = mix(col, cloudRad, cloudAbove);
    emissive *= 1.0 - 0.6 * cloudAbove;
  }
#endif

  col += emissive;

  // ---------------------------------------------------------------- atmosphere over the surface
#ifdef HAS_ATMO
  col *= gAtmViewTransmittance(N, 1.0, V, ro, camR);
#ifdef SURF_LOW
  col += uSunColor * gAtmSlabInscatter(muV, muS, -dot(L, V));
#endif
#endif

  outColor = vec4(col * cover, cover);
}
`;
