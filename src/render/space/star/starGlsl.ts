import { NOISE_GLSL } from '../shared';

const SHARED_UNIFORMS = /* glsl */ `
uniform vec3 uCamPos;     // camera relative to the star centre, object space
uniform float uRadius;
uniform vec3 uColor;
uniform float uGain;
uniform float uTime;
uniform float uDiscPx;    // apparent radius of the disc, target pixels
uniform float uPxScale;
uniform float uPxPerRad;
`;

export const PHOTOSPHERE_VERT = /* glsl */ `
out vec3 vPos;
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const PHOTOSPHERE_FRAG = /* glsl */ `
${SHARED_UNIFORMS}
in vec3 vPos;
layout(location = 0) out highp vec4 outColor;
${NOISE_GLSL}

/* Cellular pattern: bright convection cells separated by dark lanes. Returns F2 − F1. */
float cells(vec3 p, float t) {
  vec3 i = floor(p), f = fract(p);
  float f1 = 9.0, f2 = 9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 h = hash33(i + o);
    vec3 sp = o + 0.5 + 0.42 * sin(6.2831 * h + t * (0.6 + h.yzx));
    vec3 dv = sp - f;
    float d = dot(dv, dv);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return sqrt(f2) - sqrt(f1);
}

void main() {
  vec3 n = normalize(vPos);
  vec3 v = normalize(uCamPos - vPos);
  float mu = clamp(dot(n, v), 0.0, 1.0);

  // Slow rotation about the star's axis.
  float a = uTime * 0.012;
  float ca = cos(a), sa = sin(a);
  vec3 p = vec3(ca * n.x + sa * n.z, n.y, -sa * n.x + ca * n.z);

  // Detail fades out before it gets smaller than a pixel, toward its mean value — no shimmer.
  const float GRAN = 150.0, SUPER = 15.0;
  float wGran = smoothstep(2.5, 7.0, uDiscPx / GRAN * 2.0);
  float wSuper = smoothstep(2.5, 7.0, uDiscPx / SUPER * 2.0);
  float wSpot = smoothstep(4.0, 14.0, uDiscPx);

  // Granulation: bright cell centres, narrow dark intergranular lanes; low contrast in white light.
  float g = 0.0;
  if (wGran > 0.0) {
    float c = cells(p * GRAN, uTime * 0.25);
    float c2 = cells(p * GRAN * 2.1 + 17.0, uTime * 0.31);
    g += wGran * ((smoothstep(0.0, 0.30, c) - 0.78) * 0.30 + (smoothstep(0.0, 0.30, c2) - 0.78) * 0.12);
  }
  if (wSuper > 0.0) {
    // Supergranular mottling: broad and soft.
    g += wSuper * (fbm(p * SUPER + vec3(0.0, uTime * 0.02, 0.0), 4) - 0.5) * 0.32;
  }

  // Sunspots live in two activity belts, in groups; faculae (bright plage) surround them and are
  // only seen toward the limb. Groups come from a coarse field, individual spots from a finer one.
  float lat = abs(n.y);
  float belt = smoothstep(0.06, 0.18, lat) * (1.0 - smoothstep(0.42, 0.62, lat));
  float group = smoothstep(0.52, 0.70, fbm(p * 4.0 + vec3(3.1, uTime * 0.002, 7.7), 4)) * belt;
  float sf = fbm(p * 22.0 + vec3(1.7, uTime * 0.003, 5.3), 4);
  float s = sf * (0.62 + 0.45 * group);
  float pen = smoothstep(0.655, 0.675, s);
  float umb = smoothstep(0.675, 0.695, s);
  // Fine texture in the penumbra (filaments, unresolved).
  float fil = vnoise(p * vec3(180.0, 180.0, 180.0)) * 0.35 + 0.65;
  float fac = smoothstep(0.30, 0.9, group) * (1.0 - pen) * smoothstep(0.55, 0.64, s + 0.05);
  float spot = mix(1.0, mix(0.28 * fil, 0.04, umb), pen * wSpot);

  // Limb darkening (Neckel & Labs-like, stronger in blue): the limb turns deep orange-red.
  float m1 = 1.0 - mu;
  vec3 ld = 1.0 - vec3(0.50, 0.70, 0.86) * m1 - vec3(0.16, 0.14, 0.10) * (1.0 - mu * mu);
  ld = max(ld, vec3(0.0));
  float bright = (1.0 + g) * spot + fac * wSpot * 0.45 * pow(m1, 1.5);

  // A resolved disc keeps its texture below the clip point; a small one burns out to a point of light.
  float small = 1.0 - smoothstep(4.0, 60.0, uDiscPx);
  float gain = uGain * mix(2.1, 7.0, small);
  // Seen close, the surface shows its own (deeper) colour; from afar it is the star's white light.
  vec3 surface = mix(pow(uColor, vec3(12.0)), uColor, small);
  // Spots are cooler: redder as well as darker.
  surface *= mix(vec3(1.0), vec3(1.0, 0.66, 0.42), pen * wSpot);
  outColor = vec4(surface * ld * max(bright, 0.0) * gain, 1.0);
}`;

export const GLARE_VERT = /* glsl */ `
${SHARED_UNIFORMS}
uniform float uExtentPx;
out vec2 vPx;
out vec3 vObj;
void main() {
  float d = max(length(uCamPos), 1e-6);
  vec3 toCam = uCamPos / d;
  // The quad stands on the near side of the star, facing the camera: whatever is in front of the
  // star hides the glare, and the glare itself never intersects the photosphere.
  float dq = max(d - uRadius, d * 0.02);
  vec3 centre = toCam * (d - dq);
  vec3 right = normalize(vec3(1.0, 0.0, 0.0) * mat3(modelViewMatrix));
  vec3 up = normalize(cross(toCam, right));
  right = cross(up, toCam);
  float halfSize = uExtentPx * dq / uPxPerRad;
  vec3 pos = centre + (right * position.x + up * position.y) * halfSize;
  vPx = position.xy * uExtentPx;
  vObj = pos;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

export const GLARE_FRAG = /* glsl */ `
${SHARED_UNIFORMS}
uniform float uExtentPx;
in vec2 vPx;
in vec3 vObj;
layout(location = 0) out highp vec4 outColor;
${NOISE_GLSL}

void main() {
  float p = length(vPx);
  float window = 1.0 - smoothstep(0.7, 1.0, p / uExtentPx);
  if (window <= 0.0) discard;

  // Closest approach of the view ray to the star centre, in star radii.
  vec3 rd = normalize(vObj - uCamPos);
  float tca = -dot(uCamPos, rd);
  vec3 q = uCamPos + rd * tca;
  float b = length(q);
  float x = b / uRadius;
  vec3 qn = q / max(b, 1e-6);

  float s = max(uDiscPx, 1.3 * uPxScale);
  float far = 1.0 - smoothstep(6.0, 70.0, uDiscPx);      // 1 = point-like
  float reach = mix(0.6, 1.0, smoothstep(0.1, 3.0, uDiscPx));
  vec3 white = mix(uColor, vec3(1.0), 0.55);

  // Point core (takes over when the disc is below a pixel) and tight halo.
  float core = 5.0 * far * exp(-1.2 * (p * p) / (s * s));
  float halo = mix(0.045, 1.5, far) / (1.0 + pow(p / (0.9 * s + 1.5 * uPxScale), 2.6));
  // Wide veiling glare.
  float glare = mix(0.010, 0.22, far) * exp(-p / ((26.0 * uPxScale + 0.30 * uDiscPx) * reach));

  // Diffraction-like rays: six thin spikes plus fine irregular streaks.
  float spikes = 0.0;
  float len = (34.0 * uPxScale * reach + 1.2 * uDiscPx);
  for (int k = 0; k < 3; k++) {
    float a = 0.26 + float(k) * 1.0471976;
    vec2 ax = vec2(cos(a), sin(a));
    float along = abs(dot(vPx, ax));
    float perp = abs(dot(vPx, vec2(-ax.y, ax.x)));
    float w = 0.75 * uPxScale + along * 0.014;
    spikes += exp(-perp / w) * exp(-along / (len * (k == 0 ? 1.0 : 0.62)));
  }
  vec2 dir2 = vPx / max(p, 1e-4);
  float streak = vnoise(vec3(dir2 * 6.0, 1.3)) * vnoise(vec3(dir2 * 17.0, 5.1));
  // Once the disc is resolved the lens artefacts give way to the corona.
  float rays = (spikes * 0.26 + streak * streak * 0.7 * exp(-p / (0.6 * len))) * mix(0.03, 1.0, far);

  // Corona and prominences — only once the disc is resolved, and only outside the limb.
  float close = smoothstep(2.0, 12.0, uDiscPx);
  float outside = smoothstep(1.0 - 1.0 / max(uDiscPx, 1.0), 1.0 + 1.0 / max(uDiscPx, 1.0), x);
  float xr = max(x, 1.0);
  float stream = fbm(qn * 2.6 + vec3(0.0, uTime * 0.006, 0.0), 4);
  float fine = ridged(qn * 5.0 + vec3(uTime * 0.01, 0.0, 0.0), 3);
  // Streamers: radial structure (noise of the direction only, so it streaks outward), stronger
  // toward the equator, plus polar plumes.
  float radial = fbm(vec3(qn * 7.0) + vec3(0.0, 0.0, uTime * 0.004), 4);
  float shape = (0.30 + 1.9 * stream * stream) * (0.75 + 0.4 * fine) * (1.0 - 0.45 * qn.y * qn.y)
              * (0.55 + 0.9 * radial * radial);
  float corona = (0.16 * exp(-(xr - 1.0) * 9.0) + 0.09 * pow(xr, -2.6) * shape) * close * outside;
  // Chromosphere: a thin reddish rim right on the limb.
  float chromo = exp(-(xr - 1.0) * 90.0) * close * outside;
  float prom = pow(fbm(qn * 13.0 + vec3(0.0, uTime * 0.015, 0.0), 3), 8.0) * 70.0
             * exp(-(xr - 1.0) * 26.0) * close * outside;

  // Over a resolved disc the lens terms step back so the surface keeps its texture.
  float veil = mix(1.0, outside, close);
  vec3 col = white * (core + halo + glare + rays) * veil + mix(pow(uColor, vec3(3.0)), vec3(1.0), 0.25) * corona
           + vec3(1.0, 0.32, 0.24) * prom + vec3(1.0, 0.36, 0.22) * chromo * 0.9;
  outColor = vec4(col * uGain * window, 1.0);
}`;
