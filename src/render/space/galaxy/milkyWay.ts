/**
 * Phase 7: the Milky Way around the neighbourhood map (galaxy view, 1 unit = 1 ly, origin = Sol).
 *
 *   disc   one quad in the galactic plane, 110,000 ly across, sampling a texture baked ONCE at creation: exponential
 *          disc, bar + bulge, two major and two minor logarithmic arms (pitch 12°) warped by noise, the Orion spur
 *          near Sol, dust lanes on the arms' inner edges, pink HII knots. Premultiplied alpha (dust hides what is behind).
 *   bulge  a soft ellipsoidal glow at the centre (reads edge-on, where the flat disc vanishes).
 *   cloud  a few thousand seeded disc stars (same density law) as 1–2 px points, for parallax at galactic zoom.
 *
 * All three fade in with the camera distance (`update(camDistLy)`), so the local map is never cluttered.
 * Seeded by the render seed only; nothing here is game state.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../../api';
import { NOISE_GLSL, mulberry32 } from '../shared';

/** Half-size of the baked disc, ly. */
export const DISC_HALF_LY = 55_000;
const TEX_SIZE: Record<QualityLevel, number> = { low: 512, medium: 1024, high: 2048, ultra: 2048 };
const CLOUD_COUNT: Record<QualityLevel, number> = { low: 4000, medium: 12000, high: 24000, ultra: 32000 };
const PITCH = (14 * Math.PI) / 180;

/** Shared density law (CPU and GPU keep the same constants). Distances in kly from the centre. */
function armSignal(xk: number, zk: number): { disc: number; arms: number; bulge: number } {
  const r = Math.hypot(xk, zk);
  const th = Math.atan2(zk, xk);
  const s = th - Math.log(Math.max(r, 0.4) / 4) / Math.tan(PITCH);
  const prof = (ph: number, w: number): number => {
    const d = Math.abs((((ph + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
    return Math.exp(-(d * d) / (w * w));
  };
  const arms = prof(2 * s, 0.55) + 0.45 * prof(2 * s + Math.PI, 0.42);
  const disc = Math.exp(-r / 8.5) * (1 - smooth(40, 52, r));
  const bulge = Math.exp(-Math.pow(r / 1.8, 1.2));
  return { disc, arms: arms * smooth(2.6, 5.5, r) * (1 - smooth(36, 50, r)), bulge };
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const BAKE_VERT = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BAKE_FRAG = /* glsl */ `
precision highp float;
uniform float uHalfKly;
uniform float uSeed;
uniform vec2 uSol;      // Sol, kly from the centre (disc plane x, z)
in vec2 vUv;
out vec4 outColor;
${NOISE_GLSL}
const float PITCH = ${PITCH.toFixed(6)};
float armProfile(float phase, float width) {
  // Distance to the nearest arm crest in phase space → a gaussian across the arm.
  float d = abs(mod(phase + 3.14159265, 6.2831853) - 3.14159265);
  return exp(-d * d / (width * width));
}
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uHalfKly;     // kly, x / z of the galactic plane
  float r = length(p);
  float th = atan(p.y, p.x);
  float warp = (fbm(vec3(p * 0.12, uSeed), 4) - 0.5) * 1.6 + (fbm(vec3(p * 0.5, uSeed + 1.0), 3) - 0.5) * 0.5;
  float lnr = log(max(r, 0.4) / 4.0) / tan(PITCH);
  float s = th - lnr + warp;
  // Two major arms and two minor ones half-way between them (as phases of a 2-arm pattern).
  float major = armProfile(2.0 * s, 0.55) ;
  float minor = armProfile(2.0 * s + 3.14159, 0.42) * 0.45;
  float armMask = smoothstep(2.6, 5.5, r) * (1.0 - smoothstep(24.0, 50.0, r)) * (0.45 + 1.1 * fbm(vec3(p * 0.09, uSeed + 9.0), 3));
  // The Orion spur: a short arm fragment through Sol.
  float spur = exp(-pow(length(p - uSol) / 5.0, 2.0)) * armProfile(2.0 * s + 1.9, 0.5) * 0.6;
  float clump = fbm(vec3(p * 0.9, uSeed + 3.0), 5);
  float fine = fbm(vec3(p * 3.2, uSeed + 7.0), 5);
  float knots = clamp(clump * 1.6 - 0.45, 0.0, 1.0);
  // Arms are chains of star clouds, not smooth ropes: brightness follows the clumps with high contrast,
  // and fine 'feathers' break the arm edges.
  float feather = 0.65 + 0.7 * fbm(vec3(p * 1.8 + vec2(s * 3.0, 0.0), uSeed + 13.0), 3);
  float arms = (major + minor) * armMask * (0.15 + 1.9 * knots * knots) * feather + spur * (0.4 + knots);
  float disc = exp(-r / 8.5) * (1.0 - smoothstep(40.0, 52.0, r));
  // Bar (~27° to the Sun-centre line) and bulge.
  float ca = cos(0.47), sa = sin(0.47);
  vec2 bb = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y);
  float bar = exp(-pow(length(bb / vec2(4.2, 1.3)), 2.0));
  float bulge = exp(-pow(r / 1.8, 1.2));

  vec3 old = vec3(1.0, 0.82, 0.62);
  vec3 young = vec3(0.50, 0.67, 1.0);
  vec3 core = vec3(1.0, 0.8, 0.52);
  vec3 col = old * disc * (0.12 + 0.18 * clump)
           + young * disc * arms * 1.15
           + core * (bulge * 2.6 + bar * 1.5);
  // HII regions: pink knots strung along the arms; young clusters: blue-white sparks.
  float hii = pow(clamp(fine * 1.35 - 0.38, 0.0, 1.0), 6.0) * (major + minor) * armMask * disc;
  col += vec3(1.0, 0.3, 0.5) * hii * 10.0;
  float cl = pow(clamp(fbm(vec3(p * 7.0, uSeed + 11.0), 3) * 1.45 - 0.42, 0.0, 1.0), 7.0) * (major + minor + spur) * disc;
  col += vec3(0.75, 0.88, 1.0) * cl * 9.0;
  // Dust: lanes hugging the arms' inner (trailing) edge, filaments over the inner disc.
  float lane = armProfile(2.0 * s - 0.55, 0.22) * armMask + armProfile(2.0 * s + 3.14159 - 0.5, 0.18) * armMask * 0.6;
  float fil = ridged(vec3(p * 1.4, uSeed + 5.0), 4);
  float dust = clamp((lane * (0.5 + 0.8 * fil) + 0.35 * fil * smoothstep(0.55, 0.8, clump)) * smoothstep(1.0, 3.5, r) * (1.0 - smoothstep(20.0, 40.0, r)), 0.0, 0.92);
  // Soft-edged lanes (Phase 7 review: a hard near-black crack at mid zoom): a smooth falloff, never fully opaque.
  dust = 0.72 * smoothstep(0.0, 0.92, dust);
  col *= 1.0 - dust;
  float a = clamp(dot(col, vec3(0.3, 0.5, 0.2)) * 1.2 + dust * 0.9 * disc * 6.0, 0.0, 1.0);
  outColor = vec4(col, a);
}`;

const DISC_VERT = /* glsl */ `
out vec2 vUv;
out vec3 vView;
out vec3 vNorm;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  vNorm = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
  gl_Position = projectionMatrix * mv;
}`;
const DISC_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uDisc;
uniform float uAlpha;
in vec2 vUv;
in vec3 vView;
in vec3 vNorm;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec4 t = texture(uDisc, vUv);
  // A thin slab seen at a grazing angle is brighter (longer path), within reason.
  float mu = abs(dot(normalize(vView), normalize(vNorm)));
  float path = 1.0 / max(mu, 0.18);
  outColor = vec4(t.rgb * uAlpha * min(path, 3.0) * 0.9, clamp(t.a * uAlpha * min(path, 2.0), 0.0, 1.0));
}`;

const BULGE_VERT = /* glsl */ `
out vec3 vN;
out vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const BULGE_FRAG = /* glsl */ `
precision highp float;
uniform float uAlpha;
in vec3 vN;
in vec3 vV;
layout(location = 0) out highp vec4 outColor;
void main() {
  float mu = abs(dot(normalize(vN), normalize(vV)));
  float g = pow(mu, 2.6);
  outColor = vec4(vec3(1.0, 0.8, 0.55) * g * 1.1 * uAlpha, 1.0);
}`;

const CLOUD_VERT = /* glsl */ `
in vec3 aColor;
in float aSize;
uniform float uAlpha;
uniform float uPx;
out vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = length(mv.xyz);
  // Stars close to the camera would pop as the eye moves through them: they step back.
  float near = smoothstep(600.0, 3000.0, d);
  vColor = aColor * uAlpha * near;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPx;
}`;
const CLOUD_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  outColor = vec4(vColor * exp(-r2 * 4.0), 1.0);
}`;

export interface MilkyWay {
  readonly object: THREE.Group;
  /** `camDistLy` = camera distance from the orbit target; fades the parts in / out. */
  update(camDistLy: number, pixelRatio: number): void;
  dispose(): void;
}

/**
 * `centerLy` = galactic centre relative to Sol (GalaxyInfo.coreDirection × solRadiusLy). The disc lies in the plane
 * through it with normal +Y (galactic north).
 */
export function createMilkyWay(renderer: THREE.WebGLRenderer, quality: QualityLevel, centerLy: THREE.Vector3, seed: number): MilkyWay {
  const object = new THREE.Group();
  object.name = 'milky-way';
  object.position.copy(centerLy);
  const solKly = new THREE.Vector2(-centerLy.x / 1000, -centerLy.z / 1000);

  // ---- bake the disc once
  const size = Math.min(TEX_SIZE[quality] ?? 1024, renderer.capabilities.maxTextureSize);
  const hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const target = new THREE.WebGLRenderTarget(size, size, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
  });
  target.texture.name = 'galaxy:disc';
  {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false,
      uniforms: { uHalfKly: { value: DISC_HALF_LY / 1000 }, uSeed: { value: ((seed >>> 0) % 997) * 0.37 }, uSol: { value: solKly } },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    const scene = new THREE.Scene();
    scene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    quad.geometry.dispose();
    mat.dispose();
  }

  // ---- disc quad (XZ plane; uv (0,0) at -x / -z so uv*2-1 = (x, z) / half)
  const discGeo = new THREE.PlaneGeometry(DISC_HALF_LY * 2, DISC_HALF_LY * 2);
  discGeo.rotateX(Math.PI / 2); // plane normal −Z → +Y; uv.y now runs along +Z
  const discMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: DISC_VERT, fragmentShader: DISC_FRAG,
    uniforms: { uDisc: { value: target.texture }, uAlpha: { value: 0 } },
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.frustumCulled = false;
  disc.renderOrder = 0;

  const bulgeGeo = new THREE.SphereGeometry(1, 32, 16);
  const bulgeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: BULGE_VERT, fragmentShader: BULGE_FRAG, uniforms: { uAlpha: { value: 0 } },
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const bulge = new THREE.Mesh(bulgeGeo, bulgeMat);
  bulge.scale.set(5200, 2600, 3600);
  bulge.rotation.y = -0.47;
  bulge.frustumCulled = false;
  bulge.renderOrder = 1;

  // ---- disc star cloud (rejection-sampled from the density law)
  const n = CLOUD_COUNT[quality] ?? 12000;
  const rand = mulberry32(seed ^ 0x6a1a);
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), siz = new Float32Array(n);
  for (let i = 0; i < n; ) {
    const xk = (rand() * 2 - 1) * 50, zk = (rand() * 2 - 1) * 50;
    const g = armSignal(xk, zk);
    const dens = g.disc * (0.25 + 1.4 * g.arms) + g.bulge * 1.6;
    if (rand() * 1.8 > dens) continue;
    const r = Math.hypot(xk, zk);
    const h = (0.25 + 1.2 * g.bulge) * 1000 * (rand() + rand() + rand() - 1.5);
    pos[i * 3] = xk * 1000; pos[i * 3 + 1] = h; pos[i * 3 + 2] = zk * 1000;
    const young = g.arms > 0.3 && r > 4 ? 1 : 0;
    const t = rand();
    const c = young ? (t < 0.6 ? [0.62, 0.74, 1.0] : t < 0.85 ? [1.0, 0.96, 0.9] : [1.0, 0.45, 0.6]) : t < 0.5 ? [1.0, 0.82, 0.6] : [1.0, 0.66, 0.42];
    const b = (0.12 + 0.45 * rand() * rand() * rand()) * (young ? 1.3 : 0.9);
    col[i * 3] = c[0]! * b; col[i * 3 + 1] = c[1]! * b; col[i * 3 + 2] = c[2]! * b;
    siz[i] = 1.0 + 1.2 * rand() * rand() * rand();
    i++;
  }
  const cloudGeo = new THREE.BufferGeometry();
  cloudGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  cloudGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  cloudGeo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  const cloudMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
    uniforms: { uAlpha: { value: 0 }, uPx: { value: 1 } },
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const cloud = new THREE.Points(cloudGeo, cloudMat);
  cloud.frustumCulled = false;
  cloud.renderOrder = 2;

  object.add(disc, bulge, cloud);

  return {
    object,
    update(camDistLy, pixelRatio) {
      // The galaxy comes in as the neighbourhood shrinks to a speck.
      const a = smooth(700, 9000, camDistLy);
      discMat.uniforms.uAlpha.value = a;
      bulgeMat.uniforms.uAlpha.value = a;
      cloudMat.uniforms.uAlpha.value = smooth(1200, 12000, camDistLy);
      cloudMat.uniforms.uPx.value = pixelRatio;
      object.visible = a > 0.001;
    },
    dispose() {
      target.dispose();
      discGeo.dispose();
      discMat.dispose();
      bulgeGeo.dispose();
      bulgeMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
    },
  };
}
