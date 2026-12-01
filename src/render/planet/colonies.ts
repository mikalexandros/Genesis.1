/**
 * Phase 6: the player's settlements on a hero planet view (BodyVisualState.colonyLights / colonyDomes).
 *
 * One Points draw in the body-fixed frame (planet radius = 1). Every point has a threshold: it shows once
 * its kind's amount reaches it, so a small outpost is a tight knot around the landing site and a large
 * colony spreads into a main settlement with outlying towns along a few corridors.
 *
 *   lights   warm night lights (night side only), growing with `colonyLights` (log of population)
 *   domes    sealed habitats: pale specks on the day side that glint when the sun / camera line up, with a
 *            soft interior glow at night (`colonyDomes`; 0 for open-air colonies)
 *   pads     landing-pad beacons: a few slow red / white blinks, shown with any settlement
 *
 * Sites: hand-placed on Sol bodies so they read where expected (the Moon's near side at Mare
 * Tranquillitatis, Mars at Jezero), seeded on every other body. Visibility over the limb is analytic
 * (the surface hull's depth is not the sphere's), so the layer draws without a depth test.
 */
import * as THREE from 'three';
import { latLonToDir } from '@/core/geo';
import type { BodyDescriptor, BodyVisualState } from '@/sim/types';
import type { QualityLevel } from '../api';
import { GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_LOGDEPTH_VERT, GLSL_LOGDEPTH_VERT_PARS, RUNTIME_FRAGMENT_HEADER, RUNTIME_VERTEX_HEADER } from './glsl/runtimeCommon';
import { runtimeMaterial, type SharedUniforms } from './layers';
import type { RenderContext } from '../internal';
import { OutpostModels } from './outpost';

/** Just after the surface, before clouds (layers.ts ORDER_*). */
export const ORDER_COLONIES = 0.5;

/** Landing sites of Sol bodies (lat, lon degrees). */
const SOL_SITES: Record<string, [number, number]> = {
  'sol:earth:moon': [0.7, 23.5],
  'sol:mars': [18.4, 77.5],
  'sol:mercury': [-15, 30],
  'sol:jupiter:europa': [10, 20],
  'sol:jupiter:ganymede': [5, 30],
  'sol:jupiter:callisto': [5, 30],
  'sol:saturn:titan': [10, 15],
};

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Main settlement site of a body, unit vector, body-fixed. */
export function colonySite(body: BodyDescriptor): [number, number, number] {
  const preset = SOL_SITES[body.id];
  if (preset) return latLonToDir(preset[0], preset[1]);
  const rnd = mulberry((body.seed >>> 0) ^ 0xc01ab5);
  return latLonToDir((rnd() - 0.5) * 70, rnd() * 360 - 180);
}

const KIND_LIGHT = 0, KIND_DOME = 1, KIND_PAD = 2;

/**
 * Points: (x, y, z) direction and w = threshold (the amount 0..1 at which it appears), kind per point.
 * Angular extents are in kilometres so a colony has the same physical size on the Moon and on Mars.
 */
export function colonyPoints(body: BodyDescriptor, quality: QualityLevel): { site: Float32Array; kind: Float32Array; count: number } {
  const lights = quality === 'low' ? 420 : 900;
  const domes = quality === 'low' ? 60 : 120;
  const pads = 6;
  const count = lights + domes + pads;
  const site = new Float32Array(count * 4);
  const kind = new Float32Array(count);
  const rnd = mulberry((body.seed >>> 0) ^ 0x7e11a);
  const c = new THREE.Vector3(...colonySite(body));
  // Tangent frame at the site.
  const e1 = new THREE.Vector3(0, 1, 0).cross(c);
  if (e1.lengthSq() < 1e-6) e1.set(1, 0, 0);
  e1.normalize();
  const e2 = new THREE.Vector3().crossVectors(c, e1).normalize();
  const kmToRad = 1 / Math.max(body.radiusKm, 100);
  // Outlying towns along three corridors, 70–380 km out.
  const towns: { u: number; v: number; at: number }[] = [];
  for (let k = 0; k < 3; k++) {
    const dir = rnd() * Math.PI * 2;
    for (let j = 1; j <= 3; j++) {
      const d = (70 + 90 * j + 40 * rnd()) * kmToRad;
      towns.push({ u: Math.cos(dir) * d, v: Math.sin(dir) * d, at: 0.35 + 0.18 * j + 0.08 * rnd() });
    }
  }
  const p = new THREE.Vector3();
  const put = (i: number, u: number, v: number, threshold: number, k: number): void => {
    p.copy(c).addScaledVector(e1, u).addScaledVector(e2, v).normalize();
    site[i * 4] = p.x; site[i * 4 + 1] = p.y; site[i * 4 + 2] = p.z; site[i * 4 + 3] = threshold;
    kind[i] = k;
  };
  let i = 0;
  for (let n = 0; n < lights; n++, i++) {
    const t = (n + 1) / lights;
    // Early lights: the main settlement, whose radius grows with the threshold (6 km → 70 km).
    if (n < lights * 0.4 || towns.length === 0) {
      const r = (6 + 64 * t) * kmToRad * Math.sqrt(rnd());
      const a = rnd() * Math.PI * 2;
      put(i, Math.cos(a) * r, Math.sin(a) * r, t, KIND_LIGHT);
    } else if (n < lights * 0.6) {
      // Lit corridors (roads, pipelines) from the main settlement out to a town, once that town exists.
      const town = towns[Math.floor(rnd() * towns.length)]!;
      const f = rnd();
      const j = 3 * kmToRad * (rnd() - 0.5) / Math.max(Math.hypot(town.u, town.v), 1e-9);
      put(i, town.u * f - town.v * j, town.v * f + town.u * j, Math.max(t, town.at), KIND_LIGHT);
    } else {
      const town = towns[Math.floor(rnd() * towns.length)]!;
      const r = 12 * kmToRad * Math.sqrt(rnd());
      const a = rnd() * Math.PI * 2;
      put(i, town.u + Math.cos(a) * r, town.v + Math.sin(a) * r, Math.max(t, town.at), KIND_LIGHT);
    }
  }
  for (let n = 0; n < domes; n++, i++) {
    const t = (n + 1) / domes;
    const r = (2 + 26 * Math.sqrt(t)) * kmToRad * Math.sqrt(rnd());
    const a = rnd() * Math.PI * 2;
    put(i, Math.cos(a) * r, Math.sin(a) * r, t, KIND_DOME);
  }
  for (let n = 0; n < pads; n++, i++) {
    const a = (n / pads) * Math.PI * 2 + rnd();
    const r = (8 + 10 * rnd()) * kmToRad;
    put(i, Math.cos(a) * r, Math.sin(a) * r, n / pads, KIND_PAD);
  }
  return { site, kind, count };
}

const VERT = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
${GLSL_FRAME_UNIFORMS}
in vec4 aSite;     // xyz direction (body frame), w threshold
in float aKind;    // 0 light, 1 dome, 2 pad
uniform vec4 uColony;   // x lights 0..1, y domes 0..1, z time (s), w pixel ratio
uniform vec3 uTint;
uniform float uModels;  // Phase 8: 1 while the outpost models (outpost.ts) stand at the site
out vec3 vColor;
out float vHalo;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vec3 n = aSite.xyz;
  vHalo = 0.0;
  vec3 p = n * 1.0006;
  float amount = aKind < 0.5 ? uColony.x : aKind < 1.5 ? uColony.y : max(uColony.x, uColony.y);
  float on = step(aSite.w, amount) * step(0.0005, amount);
  // Over the limb: the surface point must face the camera.
  vec3 toCam = uCamPos - p;
  float facing = dot(n, normalize(toCam));
  on *= smoothstep(0.0, 0.04, facing);
  float muS = dot(n, uSunDir);
  float night = smoothstep(0.08, -0.12, muS);
  float h = fract(sin(dot(aSite.xyz, vec3(91.7, 13.1, 47.3))) * 43758.5);
  vec3 col;
  float size;
  // Phase 7 LOD: seen from orbit the settlement would vanish against a sunlit regolith; domes and pads become
  // brighter, larger site beacons (HDR, so they bloom) as the camera pulls away.
  float far = smoothstep(1.5, 4.0, length(uCamPos));
  // Site marker (Phase 7 review): from the default zoom on, a pulsing amber ring of fixed screen size marks a settlement
  // even on a sunlit surface (additive white alone barely lifts a bright regolith).
  float mark = smoothstep(1.15, 2.2, length(uCamPos));
  if (aKind < 0.5) {
    col = uTint * (0.22 + 0.5 * h) * night;
    size = 1.4 + 1.4 * h;
  } else if (aKind < 1.5) {
    // Day: a pale dome catching the sun, glinting near the mirror direction; night: warm interior glow.
    vec3 H = normalize(uSunDir + normalize(toCam));
    float glint = pow(max(dot(n, H), 0.0), 40.0);
    col = uSunColor * max(muS, 0.0) * (0.35 + 3.0 * glint) * vec3(0.9, 0.95, 1.0) + uTint * 0.5 * night;
    col *= 1.0 + far * (3.5 + 4.0 * glint) * (1.0 - uModels);
    size = 2.0 + 1.0 * h + far * 1.2;
  } else {
    float blink = pow(0.5 + 0.5 * sin(uColony.z * 2.4 + h * 37.0), 18.0);
    col = (h > 0.5 ? vec3(1.6, 0.18, 0.1) : vec3(1.4, 1.4, 1.5)) * (0.15 + 1.6 * blink) * (1.0 + 2.5 * far);
    // Site beacon: a steady cool-white HDR glint marking the settlement from orbit, by day as well, inside a pulsing
    // amber ring (HDR, so it blooms and stays saturated against bright ground).
    float pulse = 0.65 + 0.35 * sin(uColony.z * 2.0);
    col += vec3(0.85, 0.95, 1.15) * max(far, mark) * (2.6 + 0.8 * blink) * (1.0 - 0.6 * mark) * (1.0 - 0.85 * uModels);
    col += vec3(1.6, 0.62, 0.08) * mark * pulse * (1.0 + 0.8 * max(muS, 0.0));
    size = max(2.2 + far * 12.0, 18.0 * mark);
    vHalo = max(far, mark);
    // Phase 8: with the outpost models standing there, only the amber ring marks the site (no core over the domes).
    if (uModels > 0.5) {
      col = vec3(1.6, 0.62, 0.08) * max(mark, far) * pulse * (1.0 + 0.8 * max(muS, 0.0));
      size = 26.0 * max(mark, far);
      vHalo = 2.0;
    }
  }
  vColor = col * on;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = on > 0.0 ? size * uColony.w : 0.0;
  ${GLSL_LOGDEPTH_VERT}
}
`;

const FRAG = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
in vec3 vColor;
in float vHalo;
layout(location = 0) out highp vec4 outColor;
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  // Beacons seen from orbit: a pin-sharp core with a soft halo and a faint cross glint.
  float r = sqrt(d);
  if (vHalo > 1.5) {
    outColor = vec4(vColor * 0.9 * exp(-((r - 0.82) * (r - 0.82)) * 220.0), 0.0);
    return;
  }
  float beacon = exp(-d * 40.0) * 2.0 + 0.12 * exp(-d * 5.0) + 0.5 * (exp(-abs(c.x) * 40.0) + exp(-abs(c.y) * 40.0)) * (1.0 - d)
    + 0.9 * exp(-((r - 0.72) * (r - 0.72)) * 100.0);
  outColor = vec4(vColor * mix(exp(-d * 2.5), beacon, vHalo), 0.0);
}
`;

const WARM = new THREE.Vector3(1.0, 0.72, 0.42);

export class ColonyLayer {
  readonly object: THREE.Points;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.RawShaderMaterial;
  private readonly u = { value: new THREE.Vector4() };
  private readonly tint = { value: WARM.clone() };
  private readonly uModels = { value: 0 };
  /** Phase 8: domes and pads as Blender models (null on 'low' or without a render context). */
  private readonly outpost: OutpostModels | null;

  constructor(private readonly renderer: THREE.WebGLRenderer, shared: SharedUniforms, body: BodyDescriptor, quality: QualityLevel, private readonly ctx?: RenderContext) {
    const { site, kind, count } = colonyPoints(body, quality);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geometry.setAttribute('aSite', new THREE.BufferAttribute(site, 4));
    this.geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.01);
    this.material = runtimeMaterial(renderer, VERT, FRAG, {
      uCamPos: shared.uCamPos, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uColony: this.u, uTint: this.tint, uModels: this.uModels,
    }, {}, { depthWrite: false, depthTest: false });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.name = 'colonies';
    // The main settlement site (body frame), for tools that frame it (engine debug.localObjectKm('colony-site')).
    const marker = new THREE.Object3D();
    marker.name = 'colony-site';
    marker.position.set(...colonySite(body));
    this.object.add(marker);
    this.outpost = ctx && quality !== 'low' ? new OutpostModels(ctx, shared, body, colonySite(body), this.tint) : null;
    if (this.outpost) this.object.add(this.outpost.object);
    this.object.renderOrder = ORDER_COLONIES;
    this.object.frustumCulled = false;
  }

  static wanted(v: BodyVisualState): boolean {
    return (v.colonyLights ?? 0) > 0.0005 || (v.colonyDomes ?? 0) > 0.0005;
  }

  update(v: BodyVisualState, time: number): void {
    const l = clamp01(v.colonyLights ?? 0), d = clamp01(v.colonyDomes ?? 0);
    this.u.value.set(l, d, time % 100000, this.renderer.getPixelRatio());
    this.object.visible = l > 0.0005 || d > 0.0005;
    if (this.outpost) {
      this.outpost.update(v, time);
      this.uModels.value = this.outpost.object.children.length > 0 ? 1 : 0;
    }
  }

  dispose(): void {
    this.outpost?.dispose();
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
