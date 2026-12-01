/**
 * Phase 5: what a spacefaring civilization puts around its world, drawn by the planet view itself
 * (hero detail only; at system zoom it would be sub-pixel):
 *
 *   traffic   one Points draw of up to TRAFFIC_MAX satellites / stations on fixed pseudo-Kepler orbits,
 *             animated in the vertex shader (no per-frame CPU work). `orbitalActivity` sets how many are
 *             drawn (draw range): low orbits fill first, a belt of stations appears toward 1. Sunlit
 *             points glint; points in the planet's shadow show only a faint tinted station light.
 *   ring      BodyVisualState.megastructure 'orbital-ring': a segmented equatorial ring (band + deck),
 *             metallic, shadowed by the planet, with a string of lights on its night side.
 *
 * Both live in the body-fixed (spinning) frame with the planet radius as unit, so they share the view's
 * uCamPos / uSunDir uniforms. Built lazily on first need, compiled off the critical path, disposed with
 * the view.
 */
import * as THREE from 'three';
import type { BodyVisualState } from '@/sim/types';
import { GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_LOGDEPTH_VERT, GLSL_LOGDEPTH_VERT_PARS, GLSL_FRAME_UNIFORMS, RUNTIME_FRAGMENT_HEADER, RUNTIME_VERTEX_HEADER } from './glsl/runtimeCommon';
import { runtimeMaterial, type SharedUniforms } from './layers';
import type { QualityLevel } from '../api';
import { StationLayer } from './stations';
import type { RenderContext } from '../internal';
import { SAT_MODELS, SatelliteModels } from './satelliteModels';

export const ORDER_ORBITALS = 4;
export const TRAFFIC_MAX = 2400;
/** Share of the traffic budget on low / medium orbits; the rest is the station belt. */
const SWARM_SHARE = 0.72;
const BELT_RADIUS = 1.24;
const RING_RADIUS = 1.12;

/* ------------------------------------------------------------------ shaders */

const TRAFFIC_VERTEX = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
${GLSL_FRAME_UNIFORMS}
in vec4 aOrbit;    // x radius (planet radii), y inclination, z ascending node, w phase
in float aKind;    // 0 satellite, 1 station
uniform vec4 uTraffic;   // x time (s), y pixel ratio, z belt fade-in, w Phase 6 player satellites (brighter glints)
uniform vec3 uTint;
out vec3 vColor;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  float r = aOrbit.x;
  // Visual orbital rate: Kepler's r^-1.5, slowed to a calm drift.
  float a = aOrbit.w + uTraffic.x * 0.05 * pow(r, -1.5);
  vec3 p = vec3(cos(a), 0.0, sin(a)) * r;
  float ci = cos(aOrbit.y), si = sin(aOrbit.y);
  p = vec3(p.x, p.z * si, p.z * ci);
  float cn = cos(aOrbit.z), sn = sin(aOrbit.z);
  p = vec3(cn * p.x + sn * p.z, p.y, -sn * p.x + cn * p.z);

  // In the planet's shadow: behind it (relative to the sun) and inside its cylinder.
  float s = dot(p, uSunDir);
  float perp = length(p - uSunDir * s);
  float lit = s > 0.0 ? 1.0 : smoothstep(0.98, 1.02, perp);
  // Solar panels flash as they turn; stations are steadier and larger.
  float h = fract(sin(aOrbit.w * 91.7 + aOrbit.z * 13.1) * 43758.5);
  float flash = aKind > 0.5 ? 0.75 : 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTraffic.x * (0.6 + 1.7 * h) + h * 40.0), 6.0);
  float player = aKind > 0.5 ? 0.0 : uTraffic.w;
  // Phase 7 review: the player's satellites carry a cyan tint (white glints read as background stars).
  vec3 sunCol = uSunColor * (aKind > 0.5 ? 0.5 : mix(0.16, 1.35, player)) * flash * mix(vec3(1.0), vec3(0.45, 0.95, 1.5), player);
  vec3 night = uTint * (aKind > 0.5 ? 0.30 : 0.05);
  float belt = aKind > 0.5 ? uTraffic.z : 1.0;
  vColor = (sunCol * lit + night * (1.0 - lit)) * belt;
  // Player satellites step back once the planet is only a few pixels wide (they would blur it into a blob).
  vColor *= mix(1.0, 1.0 - smoothstep(14.0, 40.0, length(uCamPos)), player);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (aKind > 0.5 ? 2.4 : mix(1.3, 3.4, player)) * uTraffic.y;
  ${GLSL_LOGDEPTH_VERT}
}
`;

const TRAFFIC_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
in vec3 vColor;
layout(location = 0) out highp vec4 outColor;
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float k = exp(-d * 3.0);
  // Premultiplied with alpha 0: additive light.
  outColor = vec4(vColor * k, 0.0);
}
`;

const RING_VERTEX = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
in vec3 normal;
out vec3 vPos;
out vec3 vNormal;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vPos = position;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${GLSL_LOGDEPTH_VERT}
}
`;

const RING_FRAGMENT = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
${GLSL_FRAME_UNIFORMS}
uniform vec3 uTint;
uniform vec4 uRing;   // x seed, y opacity
in vec3 vPos;
in vec3 vNormal;
layout(location = 0) out highp vec4 outColor;
float hash1(float x) { return fract(sin(x * 127.1 + uRing.x * 3.7) * 43758.5453); }
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  float ang = atan(vPos.z, vPos.x) / 6.2831853 + 0.5;
  // 24 arcs, a few still missing (under construction / never finished), short gaps between modules.
  float arc = floor(ang * 24.0);
  if (hash1(arc) < 0.16) discard;
  float modCoord = ang * 24.0 * 18.0;
  // Module gaps only where they resolve (otherwise they alias into a dotted line).
  if (fract(modCoord) < 0.05 && fwidth(modCoord) < 0.25) discard;

  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = uSunDir;
  float s = dot(vPos, L);
  float perp = length(vPos - L * s);
  float lit = s > 0.0 ? 1.0 : smoothstep(0.985, 1.015, perp);
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 60.0) * 2.0;
  vec3 metal = vec3(0.34, 0.35, 0.37) * (0.85 + 0.3 * hash1(floor(ang * 24.0 * 18.0) + 5.0));
  vec3 col = uSunColor * lit * (metal * (0.15 + ndl) + spec * vec3(0.9));
  // Habitat windows: a dotted string of lights, seen where the ring is in shadow.
  float dots = smoothstep(0.75, 0.95, fract(ang * 24.0 * 18.0 * 6.0)) * step(0.3, hash1(floor(ang * 24.0 * 18.0 * 6.0)));
  col += uTint * dots * (1.0 - lit) * 0.6;
  col += metal * 0.01;
  outColor = vec4(col * uRing.y, uRing.y);
}
`;

/* ------------------------------------------------------------------ geometry */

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

/** Orbits in draw order: low orbits first (so a small activity fills them), the station belt last. */
export function trafficOrbits(seed: number, count = TRAFFIC_MAX): { orbit: Float32Array; kind: Float32Array } {
  const rnd = mulberry(seed ^ 0x9e3779b9);
  const orbit = new Float32Array(count * 4);
  const kind = new Float32Array(count);
  const swarm = Math.round(count * SWARM_SHARE);
  for (let i = 0; i < count; i++) {
    let r: number, inc: number;
    if (i < swarm) {
      // Mostly low orbits, some medium; a few orbital "shells" of preferred inclinations.
      const u = rnd();
      r = u < 0.85 ? 1.03 + 0.07 * rnd() * rnd() * 2.0 : 1.12 + 0.3 * rnd();
      const shell = Math.floor(rnd() * 4);
      inc = [0.93, 0.47, 1.4, 0.15][shell]! + (rnd() - 0.5) * 0.08;
    } else {
      r = BELT_RADIUS + (rnd() - 0.5) * 0.012;
      inc = (rnd() - 0.5) * 0.01;
      kind[i] = 1;
    }
    orbit[i * 4] = r;
    orbit[i * 4 + 1] = inc;
    orbit[i * 4 + 2] = rnd() * Math.PI * 2;
    orbit[i * 4 + 3] = rnd() * Math.PI * 2;
  }
  return { orbit, kind };
}

/** Points drawn for an orbital activity 0..1 (0 = none, 1 = the whole budget incl. the station belt). */
export function trafficCount(activity: number, count = TRAFFIC_MAX): number {
  const a = Math.min(Math.max(activity, 0), 1);
  if (a <= 0) return 0;
  // The first ~70 % of activity fills the low-orbit swarm (sqrt: a few hundred satellites show early).
  const swarm = Math.round(count * SWARM_SHARE);
  if (a < 0.7) return Math.max(24, Math.round(swarm * Math.sqrt(a / 0.7)));
  return swarm + Math.round((count - swarm) * ((a - 0.7) / 0.3));
}

/**
 * Phase 6: points of the low-orbit swarm drawn for the player's satellite units (BodyVisualState.satellites,
 * infrastructure units, not craft): log scale, 1 unit ≈ 140 glints, ~11 units ≈ 500, never the station belt.
 */
export function satelliteCount(units: number, count = TRAFFIC_MAX): number {
  if (!(units > 0)) return 0;
  return Math.min(Math.round(count * SWARM_SHARE), Math.round(140 * Math.log2(1 + units)));
}

/** Segmented ring: outer band (radial normals) + deck (normals ±Y). */
function createOrbitalRingGeometry(radius: number, segments: number): THREE.BufferGeometry {
  const halfH = 0.0045;
  const deck = 0.016;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    return pos.length / 3 - 1;
  };
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    // band: two vertices (bottom, top) per step
    push(c * radius, -halfH, s * radius, c, 0, s);
    push(c * radius, halfH, s * radius, c, 0, s);
    // deck: inner, outer
    push(c * (radius - deck), 0, s * (radius - deck), 0, 1, 0);
    push(c * radius, 0, s * radius, 0, 1, 0);
  }
  for (let i = 0; i < segments; i++) {
    const b = i * 4, n = (i + 1) * 4;
    idx.push(b, n, b + 1, b + 1, n, n + 1);
    idx.push(b + 2, n + 2, b + 3, b + 3, n + 2, n + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 1.01);
  return g;
}

/* ------------------------------------------------------------------ layer */

const DEFAULT_TINT = new THREE.Vector3(1.0, 0.72, 0.42);

export class OrbitalLayer {
  readonly object = new THREE.Group();
  private traffic: THREE.Points | null = null;
  private ring: THREE.Mesh | null = null;
  private stations: StationLayer | null = null;
  /** Phase 8: Blender satellites on the first swarm orbits (medium quality and up). */
  private satModels: SatelliteModels | null = null;
  private readonly tint = { value: DEFAULT_TINT.clone() };
  private readonly trafficU = { value: new THREE.Vector4(0, 1, 0, 0) };
  private readonly ringU: { value: THREE.Vector4 };
  private readonly disposables: { dispose(): void }[] = [];
  private pending = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly shared: SharedUniforms, private readonly seed: number, private readonly quality: QualityLevel = 'high', private readonly ctx?: RenderContext) {
    this.object.name = 'orbitals';
    this.ringU = { value: new THREE.Vector4(seed % 997, 1, 0, 0) };
  }

  /** True when this visual state needs the layer at all. */
  static wanted(v: BodyVisualState): boolean {
    return (v.orbitalActivity ?? 0) > 0.001 || v.megastructure === 'orbital-ring' || (v.satellites ?? 0) > 0 || (v.stations ?? 0) > 0;
  }

  update(v: BodyVisualState, time: number): void {
    const activity = Math.min(Math.max(v.orbitalActivity ?? 0, 0), 1);
    const t = v.cityLightsTint;
    if (t) this.tint.value.set(t[0], t[1], t[2]);
    else this.tint.value.copy(DEFAULT_TINT);

    // Phase 6: the player's satellites fill the same low-orbit swarm (whichever asks for more points).
    const n = Math.max(trafficCount(activity), satelliteCount(v.satellites ?? 0));
    if (n > 0 && !this.traffic) this.traffic = this.buildTraffic();
    if (this.traffic) {
      this.traffic.geometry.setDrawRange(0, n);
      this.traffic.visible = n > 0 && this.traffic.userData.compiled === true;
      this.trafficU.value.set(time % 100000, this.renderer.getPixelRatio(), Math.min(Math.max((activity - 0.7) / 0.1, 0), 1), (v.satellites ?? 0) > 0 ? 1 : 0);
    }

    // Phase 8: the player's satellites as models (one per unit, up to SAT_MODELS) riding the first swarm orbits.
    const satUnits = Math.max(0, Math.floor(v.satellites ?? 0));
    if (satUnits > 0 && !this.satModels && this.ctx && this.quality !== 'low') {
      this.satModels = new SatelliteModels(this.ctx, this.shared, trafficOrbits(this.seed).orbit.slice(0, SAT_MODELS * 4), this.tint);
      this.satModels.object.renderOrder = ORDER_ORBITALS;
      this.object.add(this.satModels.object);
    }
    this.satModels?.update(satUnits, time);

    const wantRing = v.megastructure === 'orbital-ring';
    if (wantRing && !this.ring) this.ring = this.buildRing();
    if (this.ring) this.ring.visible = wantRing && this.ring.userData.compiled === true;

    const stations = Math.max(0, Math.floor(v.stations ?? 0));
    if (stations > 0 && !this.stations) {
      this.stations = new StationLayer(this.renderer, this.shared, this.seed, this.tint, this.quality, this.ctx);
      this.stations.mesh.renderOrder = ORDER_ORBITALS;
      this.object.add(this.stations.object);
      this.compile(this.stations.object);
    }
    if (this.stations) {
      this.stations.update(stations, time);
      this.stations.object.visible = stations > 0 && this.stations.object.userData.compiled === true;
    }
  }

  private compile(obj: THREE.Object3D): void {
    this.pending++;
    obj.userData.compiled = false;
    obj.visible = false;
    const cam = new THREE.PerspectiveCamera();
    const done = (): void => { obj.userData.compiled = true; this.pending--; };
    this.renderer.compileAsync(obj, cam).then(done, done);
  }

  private buildTraffic(): THREE.Points {
    const { orbit, kind } = trafficOrbits(this.seed);
    const g = new THREE.BufferGeometry();
    // Positions are computed in the shader; `position` only satisfies three's attribute bookkeeping.
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAFFIC_MAX * 3), 3));
    g.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4));
    g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.7);
    const m = runtimeMaterial(this.renderer, TRAFFIC_VERTEX, TRAFFIC_FRAGMENT, {
      uCamPos: this.shared.uCamPos, uSunDir: this.shared.uSunDir, uSunColor: this.shared.uSunColor,
      uTraffic: this.trafficU, uTint: this.tint,
    }, {}, { depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.renderOrder = ORDER_ORBITALS;
    pts.frustumCulled = false;
    this.disposables.push(g, m);
    this.object.add(pts);
    this.compile(pts);
    return pts;
  }

  private buildRing(): THREE.Mesh {
    const g = createOrbitalRingGeometry(RING_RADIUS, 512);
    const m = runtimeMaterial(this.renderer, RING_VERTEX, RING_FRAGMENT, {
      uCamPos: this.shared.uCamPos, uSunDir: this.shared.uSunDir, uSunColor: this.shared.uSunColor,
      uTint: this.tint, uRing: this.ringU,
    }, {}, { depthWrite: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = ORDER_ORBITALS;
    this.disposables.push(g, m);
    this.object.add(mesh);
    this.compile(mesh);
    return mesh;
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.stations?.dispose();
    this.stations = null;
    this.satModels?.dispose();
    this.satModels = null;
    this.traffic = null;
    this.ring = null;
  }
}
