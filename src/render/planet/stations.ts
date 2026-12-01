/**
 * Phase 6: the player's space stations (BodyVisualState.stations) around a hero planet view.
 *
 * One InstancedMesh (≤ STATION_MAX instances, one draw) of a procedural station: a pressurised module
 * spine with a docking node, a slowly turning habitat ring on four spokes, a long truss carrying four
 * solar-array wings and white radiator panels. Materials are picked per vertex (`aMat`) in a single
 * RawShaderMaterial; the ring turns in the vertex shader. Lit by the star, shadowed by the planet
 * (cylinder test), with earthshine from below and window lights on the night side.
 *
 * Stations live in the body-fixed frame (planet radius = 1) next to the Phase 5 traffic, on low orbits
 * (≈ 1.05–1.08 radii), and are drawn larger than life so they read at planet zoom: an instance's size
 * follows its distance to the camera (≈ 1° on screen), down to its true-ish size for close-ups.
 *
 * Phase 8: when the Blender model 'space-station' is loaded (medium quality and up; tools/blender/space_station.py)
 * it replaces the procedural mesh — same frame (spine X, truss Z, up = radial), same instance matrices, ring turning
 * about X — drawn with the model shader (assets/modelBatch.ts: planet shadow, earthshine, window glow at night, nav
 * lights). The procedural mesh stays the fallback (low quality, loading, failure).
 */
import * as THREE from 'three';
import type { QualityLevel } from '../api';
import { GLSL_FRAME_UNIFORMS, GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_LOGDEPTH_VERT, GLSL_LOGDEPTH_VERT_PARS, RUNTIME_FRAGMENT_HEADER, RUNTIME_VERTEX_HEADER } from './glsl/runtimeCommon';
import { runtimeMaterial, type SharedUniforms } from './layers';
import type { RenderContext } from '../internal';
import { getModelData } from '../assets/loader';
import { ModelBatch, createModelLighting, type ModelLighting } from '../assets/modelBatch';

export const STATION_MAX = 6;
/** Phase 8: attitude of the model station (pitch about its truss, Z). */
const STATION_PITCH = new THREE.Matrix4().makeRotationZ(0.62);
/** Visual orbital rate factor, shared with the Phase 5 traffic shader (Kepler r^-1.5, slowed). */
const ORBIT_RATE = 0.05;
/** Apparent size (station span / camera distance) at planet zoom. */
const APPARENT = 0.06;
/** Smallest span, planet radii (Earth: ≈ 2.5 km — a large assembly station). */
const MIN_SPAN = 0.0004;
/** Phase 8 review: large enough that the model (not only its marker) reads at the default planet zoom (~2° across). */
const MAX_SPAN = 0.1;

/* ------------------------------------------------------------------ geometry */

const MAT_METAL = 0, MAT_PANEL = 1, MAT_RING = 2, MAT_RADIATOR = 3, MAT_FOIL = 4;

/** Procedural station, unit span (≈ −0.5..0.5 along the truss, Z). Attributes: position, normal, aMat. */
export function createStationGeometry(quality: QualityLevel = 'high'): THREE.BufferGeometry {
  const fine = quality === 'low' ? 0.5 : 1;
  const parts: { g: THREE.BufferGeometry; mat: number; m: THREE.Matrix4 }[] = [];
  const add = (g: THREE.BufferGeometry, mat: number, m: THREE.Matrix4): void => { parts.push({ g, mat, m }); };
  const T = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
  const RZ = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationZ(a);
  const RX = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(a);
  const seg = Math.max(8, Math.round(16 * fine));

  // Pressurised spine along X (cylinders are built along Y: rotate onto X).
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.42, seg, 1), MAT_METAL, T(0, 0, 0).multiply(RZ(Math.PI / 2)));
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.1, seg, 1), MAT_FOIL, T(0.16, 0, 0).multiply(RZ(Math.PI / 2)));
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.12, seg, 1), MAT_METAL, T(-0.25, 0, 0).multiply(RZ(Math.PI / 2)));
  add(new THREE.SphereGeometry(0.05, seg, Math.max(6, seg / 2)), MAT_METAL, T(-0.06, 0, 0));
  // Docking ports on the node.
  add(new THREE.CylinderGeometry(0.018, 0.018, 0.14, seg, 1), MAT_METAL, T(-0.06, 0, 0));
  // Habitat ring around the spine (plane ⟂ X), on four spokes; aMat RING turns in the shader.
  const ringR = 0.2;
  add(new THREE.TorusGeometry(ringR, 0.026, Math.max(6, Math.round(10 * fine)), Math.round(64 * fine)), MAT_RING, T(0.04, 0, 0).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(new THREE.CylinderGeometry(0.008, 0.008, ringR, 6, 1), MAT_RING, T(0.04, 0, 0).multiply(RX(a)).multiply(T(0, ringR / 2, 0)));
  }
  // Truss along Z (a long thin box with cross members), offset behind the ring.
  add(new THREE.BoxGeometry(0.03, 0.03, 1.0), MAT_METAL, T(-0.14, 0, 0));
  for (let k = -4; k <= 4; k++) add(new THREE.BoxGeometry(0.036, 0.036, 0.008), MAT_FOIL, T(-0.14, 0, k * 0.11));
  // Solar wings: two pairs at each end of the truss, flat in X-Z (facing ±Y).
  for (const zs of [-1, 1]) {
    for (const xs of [-1, 1]) {
      const z = zs * 0.38;
      add(new THREE.BoxGeometry(0.2, 0.004, 0.13), MAT_PANEL, T(-0.14 + xs * 0.12, 0, z));
      add(new THREE.BoxGeometry(0.04, 0.006, 0.01), MAT_METAL, T(-0.14 + xs * 0.03, 0, z));
    }
  }
  // Radiators: white fins standing out of the truss (in X-Y).
  for (const z of [-0.17, 0.17]) add(new THREE.BoxGeometry(0.004, 0.14, 0.07), MAT_RADIATOR, T(-0.14, 0.09, z));

  // Merge (non-indexed) into one buffer.
  let n = 0;
  const flat = parts.map((p) => {
    const g = p.g.index ? p.g.toNonIndexed() : p.g;
    if (g !== p.g) p.g.dispose();
    g.applyMatrix4(p.m);
    n += g.getAttribute('position').count;
    return { g, mat: p.mat };
  });
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const mat = new Float32Array(n);
  let o = 0;
  for (const { g, mat: id } of flat) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const q = g.getAttribute('normal') as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, o * 3);
    nor.set(q.array as Float32Array, o * 3);
    mat.fill(id, o, o + p.count);
    o += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('aMat', new THREE.BufferAttribute(mat, 1));
  out.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.6);
  return out;
}

/* ------------------------------------------------------------------ orbits */

export interface StationOrbit { r: number; inc: number; node: number; phase: number }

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

/** Seeded low orbits of the stations, in the order they appear. */
export function stationOrbits(seed: number): StationOrbit[] {
  const rnd = mulberry(seed ^ 0x5a7e11);
  const out: StationOrbit[] = [];
  for (let i = 0; i < STATION_MAX; i++) {
    out.push({ r: 1.055 + 0.006 * i + 0.01 * rnd(), inc: (i === 0 ? 0.9 : (rnd() - 0.5) * 1.6), node: rnd() * Math.PI * 2, phase: rnd() * Math.PI * 2 });
  }
  return out;
}

/**
 * Station frame at visual `time` (s), body-fixed, planet radii: position plus the attitude basis
 * (x = along-track, y = radial out, z = orbit normal). Writes into the given vectors.
 */
export function stationPose(o: StationOrbit, time: number, pos: THREE.Vector3, along: THREE.Vector3, normal: THREE.Vector3): void {
  const a = o.phase + time * ORBIT_RATE * Math.pow(o.r, -1.5);
  const ci = Math.cos(o.inc), si = Math.sin(o.inc), cn = Math.cos(o.node), sn = Math.sin(o.node);
  // Same rotation order as the traffic shader: orbit in XZ, tilt about X, then turn about Y.
  const map = (x: number, z: number, out: THREE.Vector3): void => {
    const py = z * si, pz = z * ci;
    out.set(cn * x + sn * pz, py, -sn * x + cn * pz);
  };
  map(Math.cos(a) * o.r, Math.sin(a) * o.r, pos);
  map(-Math.sin(a), Math.cos(a), along);
  // Right-handed basis (along, radial, along × radial).
  normal.copy(along).cross(pos).normalize();
}

/* ------------------------------------------------------------------ shaders */

const VERT = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
in vec3 normal;
in float aMat;
in mat4 instanceMatrix;
uniform vec4 uStation;   // x time (s)
out vec3 vPos;
out vec3 vNormal;
out vec3 vLocal;
out float vMat;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vec3 p = position;
  vec3 n = normal;
  if (aMat > 1.5 && aMat < 2.5) {
    // The habitat ring turns about the spine (X) for gravity.
    float a = uStation.x * 0.25;
    float c = cos(a), s = sin(a);
    vec3 q = p - vec3(0.04, 0.0, 0.0);
    p = vec3(q.x, c * q.y - s * q.z, s * q.y + c * q.z) + vec3(0.04, 0.0, 0.0);
    n = vec3(n.x, c * n.y - s * n.z, s * n.y + c * n.z);
  }
  vLocal = p;
  vMat = aMat;
  vec4 w = instanceMatrix * vec4(p, 1.0);
  vPos = w.xyz;
  vNormal = mat3(instanceMatrix) * n;
  gl_Position = projectionMatrix * modelViewMatrix * w;
  ${GLSL_LOGDEPTH_VERT}
}
`;

const FRAG = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_FRAME_UNIFORMS}
uniform vec3 uTint;
in vec3 vPos;
in vec3 vNormal;
in vec3 vLocal;
in float vMat;
layout(location = 0) out highp vec4 outColor;
float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = uSunDir;
  float s = dot(vPos, L);
  float perp = length(vPos - L * s);
  float lit = s > 0.0 ? 1.0 : smoothstep(0.985, 1.015, perp);
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float nh = max(dot(N, H), 0.0);
  vec3 up = normalize(vPos);
  // Earthshine: the lit planet below fills the shadows a little.
  float below = max(dot(N, -up), 0.0) * max(dot(up, L) * 0.5 + 0.5, 0.0);

  vec3 albedo; float shine; float rough;
  vec3 emit = vec3(0.0);
  int m = int(vMat + 0.5);
  if (m == 1) {
    // Solar cells: deep blue with a fine cell grid and a strong specular sheen.
    vec2 g = fract(vec2(vLocal.x * 90.0, vLocal.z * 60.0));
    float grid = step(0.08, g.x) * step(0.08, g.y);
    albedo = mix(vec3(0.5, 0.48, 0.42), vec3(0.025, 0.04, 0.11), grid);
    shine = 1.6; rough = 90.0;
  } else if (m == 2) {
    albedo = vec3(0.5, 0.5, 0.49);
    shine = 0.3; rough = 30.0;
    // Window bands on the ring: lit from inside, seen on the night side.
    float ang = atan(vLocal.z, vLocal.y);
    float win = step(0.6, fract(ang * 18.0)) * step(abs(vLocal.x - 0.04), 0.012) * step(0.3, hash3(floor(vec3(ang * 18.0))));
    emit = uTint * win * (0.15 + 0.85 * (1.0 - lit)) * 0.9;
  } else if (m == 3) {
    albedo = vec3(0.9, 0.92, 0.95);
    shine = 0.15; rough = 12.0;
  } else if (m == 4) {
    albedo = vec3(0.75, 0.55, 0.2);
    shine = 1.0; rough = 40.0;
  } else {
    albedo = vec3(0.52, 0.53, 0.55) * (0.85 + 0.3 * hash3(floor(vLocal * 40.0)));
    shine = 0.6; rough = 50.0;
  }
  vec3 col = uSunColor * (lit * (albedo * ndl + shine * pow(nh, rough) * vec3(1.0)) + albedo * 0.06 * below);
  col += albedo * 0.004;
  col += emit;
  outColor = vec4(col, 1.0);
}
`;

/** A station seen from afar: a steady glint in sunlight, blinking nav lights in the planet's shadow. */
const GLINT_VERT = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
${GLSL_FRAME_UNIFORMS}
in float aGlow;          // 0..1, fades out once the station mesh itself is large on screen
uniform vec4 uStation;   // x time (s), y pixel ratio
out vec3 vColor;
out vec3 vMark;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vec3 p = position;
  float s = dot(p, uSunDir);
  float perp = length(p - uSunDir * s);
  float lit = s > 0.0 ? 1.0 : smoothstep(0.985, 1.015, perp);
  float blink = pow(0.5 + 0.5 * sin(uStation.x * 3.0 + p.x * 50.0), 24.0);
  // Phase 7: HDR bright enough to bloom, so the station reads as a glint at the default planet zoom.
  vColor = (uSunColor * vec3(0.95, 0.97, 1.0) * 2.6 * lit + vec3(2.2, 0.4, 0.25) * blink * (1.0 - lit)) * aGlow;
  // Over the limb: hidden behind the planet.
  vec3 toCam = uCamPos - p;
  float b = dot(p, normalize(toCam));
  float d2 = dot(p, p) - b * b;
  // Phase 7 review: a cyan diamond marks the player's station so it cannot be mistaken for a background star.
  vMark = vec3(0.25, 0.85, 1.35) * 1.6 * aGlow;
  if (b < 0.0 && d2 < 1.0) { vColor = vec3(0.0); vMark = vec3(0.0); }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = 14.0 * uStation.y;
  ${GLSL_LOGDEPTH_VERT}
}
`;
const GLINT_FRAG = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
in vec3 vColor;
in vec3 vMark;
layout(location = 0) out highp vec4 outColor;
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  float m = abs(c.x) + abs(c.y);
  if (m > 1.0) discard;
  // Glint core (the point used to be half this size: the core keeps its old footprint) + a thin diamond outline.
  float core = exp(-d * 56.0) + 0.15 * exp(-d * 12.0);
  float outline = exp(-((m - 0.78) * (m - 0.78)) * 121.0);
  outColor = vec4(vColor * core + vMark * outline, 0.0);
}
`;

/* ------------------------------------------------------------------ layer */

export class StationLayer {
  readonly object = new THREE.Group();
  readonly mesh: THREE.InstancedMesh;
  private readonly glints: THREE.Points;
  private readonly glintGeo = new THREE.BufferGeometry();
  private readonly glintMat: THREE.RawShaderMaterial;
  private readonly glintPos = new Float32Array(STATION_MAX * 3);
  private readonly glintGlow = new Float32Array(STATION_MAX);
  private readonly uGlint = { value: new THREE.Vector4() };
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.RawShaderMaterial;
  private readonly orbits: StationOrbit[];
  private readonly u = { value: new THREE.Vector4() };
  private readonly pos = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly radial = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  /** Phase 8: the Blender station (null until loaded / when quality or loading rules it out). */
  private model: ModelBatch | null = null;
  private readonly light: ModelLighting;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly shared: SharedUniforms, seed: number, tint: { value: THREE.Vector3 }, quality: QualityLevel, private readonly ctx?: RenderContext) {
    this.light = createModelLighting({ uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uCamPos: shared.uCamPos, uTint: tint });
    this.light.uEnv.value.set(1, 0, 0.5, 0.15);
    this.geometry = createStationGeometry(quality);
    this.material = runtimeMaterial(renderer, VERT, FRAG, {
      uCamPos: shared.uCamPos, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uTint: tint, uStation: this.u,
    }, {}, { depthWrite: true, side: THREE.DoubleSide });
    this.material.transparent = false;
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, STATION_MAX);
    this.mesh.name = 'station-mesh';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.orbits = stationOrbits(seed);
    this.glintGeo.setAttribute('position', new THREE.BufferAttribute(this.glintPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.glintGeo.setAttribute('aGlow', new THREE.BufferAttribute(this.glintGlow, 1).setUsage(THREE.DynamicDrawUsage));
    this.glintMat = runtimeMaterial(renderer, GLINT_VERT, GLINT_FRAG, {
      uCamPos: shared.uCamPos, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uStation: this.uGlint,
    }, {}, { depthWrite: false, depthTest: false });
    this.glints = new THREE.Points(this.glintGeo, this.glintMat);
    this.glints.frustumCulled = false;
    this.glints.name = 'station-glints';
    this.object.name = 'stations';
    this.object.add(this.mesh, this.glints);
  }

  /** `count` stations at visual `time`; sizes follow the camera distance (uCamPos, body frame). */
  update(count: number, time: number): void {
    const n = Math.min(STATION_MAX, Math.max(0, Math.floor(count)));
    if (!this.model && this.ctx && n > 0) {
      const data = getModelData(this.ctx, 'space-station');
      if (data) {
        this.model = new ModelBatch(this.renderer, data, STATION_MAX, this.light);
        this.model.mesh.name = 'station-mesh';
        this.mesh.name = 'station-mesh:procedural';
        this.model.mesh.renderOrder = this.mesh.renderOrder;
        this.object.add(this.model.mesh);
      }
    }
    const model = this.model;
    this.mesh.visible = !model;
    this.mesh.count = model ? 0 : n;
    this.u.value.x = time % 100000;
    const cam = this.shared.uCamPos.value;
    for (let i = 0; i < n; i++) {
      stationPose(this.orbits[i]!, time, this.pos, this.along, this.normal);
      const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, APPARENT * this.pos.distanceTo(cam)));
      this.radial.copy(this.pos).normalize();
      // Columns: x along-track, y radial out, z orbit normal (truss + wings across the track, like the ISS).
      this.m.makeBasis(this.along, this.radial, this.normal);
      // Phase 8: pitched about the truss so the habitat ring and the arrays both read from above.
      if (model) this.m.multiply(STATION_PITCH);
      this.m.scale(this.scale.set(span, span, span));
      this.m.setPosition(this.pos);
      if (model) model.set(i, this.m, 0, i * 0.37);
      else this.mesh.setMatrixAt(i, this.m);
      this.glintPos[i * 3] = this.pos.x; this.glintPos[i * 3 + 1] = this.pos.y; this.glintPos[i * 3 + 2] = this.pos.z;
      // Apparent size (rad): the glint carries the station while the mesh is a few pixels across.
      const ap = span / Math.max(this.pos.distanceTo(cam), 1e-9);
      // Far out (the planet a few pixels wide) it steps back like the satellites.
      this.glintGlow[i] = (1 - smoothstep(0.02, 0.045, ap)) * (1 - smoothstep(14, 40, cam.length()));
    }
    this.glintGeo.setDrawRange(0, n);
    this.uGlint.value.set(time % 100000, this.renderer.getPixelRatio(), 0, 0);
    if (model) {
      const sc = this.shared.uSunColor.value;
      this.light.uFill.value.set(sc.x * 0.05, sc.y * 0.065, sc.z * 0.09, 0.002);
      this.light.uEnv.value.y = time % 100000;
      model.setSpin(time * 0.25);
      model.commit(n);
    }
    if (n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.glintGeo.getAttribute('position').needsUpdate = true;
      this.glintGeo.getAttribute('aGlow').needsUpdate = true;
    }
  }

  dispose(): void {
    this.object.removeFromParent();
    this.model?.dispose();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.glintGeo.dispose();
    this.glintMat.dispose();
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
