/**
 * Phase 7: the galaxy map (internal.ts GalaxyView; 1 unit = 1 ly, origin = Sol, galactic frame: disc in XZ, +Y north).
 *
 * Draws, in ≤ 9 draw calls, with fixed or per-revision buffers (nothing allocated per frame):
 *   systems   ONE Points draw over all `map.count` systems: apparent brightness from absMag and the camera distance
 *             (a star map, so every system keeps a floor), colour by spectral type, dimmer / greyer while unknown,
 *             rings for notable systems (home, colony, civilization, ruins, life, event, mission target, reachable),
 *             selection / hover by gl_VertexID.
 *   glare     diffraction spikes on the brightest / notable systems (PostFxInfo.glare; off on 'low').
 *   shells    ONE InstancedMesh: territories (Phase 8: drawn from the settled systems themselves — one soft glowing
 *             blob of TERRITORY_REACH_LY per settled system, so overlapping blobs merge into the civ's real shape
 *             instead of one sphere around its centre that swallowed its neighbours; per civ colour, hatched while
 *             estimated, redder with tension), the player's reach around each base (grid shell), event regions.
 *   routes    dashed lines (travelled part bright) + moving craft markers and event pings (one Points draw).
 *   grid      distance rings / spokes in the galactic plane through Sol, faded to the zoom.
 *   milky way disc / bulge / disc stars (milkyWay.ts), fading in as the camera pulls out.
 */
import * as THREE from 'three';
import {
  GALAXY_FLAG_ACCESSIBLE, GALAXY_FLAG_CIV, GALAXY_FLAG_EVENT, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE, GALAXY_FLAG_MISSION_TARGET,
  GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, type GalaxyMapView, type SystemId,
} from '@/sim/types';
import type { GalaxyView, GalaxyViewFrame, RenderContext } from '../../internal';
import { type MilkyWay, createMilkyWay } from './milkyWay';

const MAX_SHELLS = 256;
/**
 * Radius of a settled system's blob, ly: the sim's local reach of a settled system (sim/galaxy/territory.ts
 * LOCAL_REACH_LY = 6: border pressure is measured from settled systems with this reach), drawn a little inside it.
 */
export const TERRITORY_REACH_LY = 5;
const MAX_ROUTES = 64;
const ROUTE_SEGMENTS = 40;
const MAX_MARKERS = MAX_ROUTES + 32;
const MAX_GLARE = 64;
const GRID_RINGS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000];
const GRID_SPOKES = 12;
const RING_SEGMENTS = 160;

/** Ring styles (aInfo.y) — the colours live in the shader. */
export const RING = { none: 0, home: 1, colony: 2, civ: 3, ruins: 4, life: 5, event: 6, target: 7, reachable: 8 } as const;

export interface TerritoryBlob { centerLy: [number, number, number]; radiusLy: number; rgb: [number, number, number]; alpha: number; estimated: boolean }

/**
 * Phase 8: territories as blobs around their settled systems (positions from the map; `index` = system id → map
 * index). A territory none of whose systems is on the map keeps one blob of local reach at its centre — never its
 * sphere radius, which can span tens of light years and swallow its neighbours. Tension reddens alien colours.
 */
export function territoryBlobs(m: GalaxyMapView, index: ReadonlyMap<SystemId, number>): TerritoryBlob[] {
  const out: TerritoryBlob[] = [];
  for (const t of m.territories) {
    const tension = t.owner === 'alien' ? Math.min(1, Math.max(0, t.tension)) : 0;
    const rgb: [number, number, number] = [t.color[0] + (1.0 - t.color[0]) * tension * 0.6, t.color[1] * (1 - tension * 0.6), t.color[2] * (1 - tension * 0.6)];
    const alpha = (t.owner === 'player' ? 0.75 : 0.9) * (1 + tension * 0.5);
    let placed = 0;
    for (const id of t.systemIds) {
      const i = index.get(id);
      if (i === undefined) continue;
      out.push({ centerLy: [m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!], radiusLy: TERRITORY_REACH_LY, rgb, alpha, estimated: t.estimated });
      placed++;
    }
    if (!placed) out.push({ centerLy: [...t.centerLy], radiusLy: Math.min(t.radiusLy, TERRITORY_REACH_LY), rgb, alpha, estimated: t.estimated });
  }
  return out;
}

export function ringOf(flags: number): number {
  if (flags & GALAXY_FLAG_HOME) return RING.home;
  if (flags & GALAXY_FLAG_PLAYER_COLONY) return RING.colony;
  if (flags & GALAXY_FLAG_CIV) return RING.civ;
  if (flags & GALAXY_FLAG_EVENT) return RING.event;
  if (flags & GALAXY_FLAG_RUINS) return RING.ruins;
  if (flags & GALAXY_FLAG_LIFE) return RING.life;
  if (flags & GALAXY_FLAG_MISSION_TARGET) return RING.target;
  if (flags & GALAXY_FLAG_ACCESSIBLE) return RING.reachable;
  return RING.none;
}

/* ------------------------------------------------------------------ shaders */

/** Shared by the systems and glare draws: apparent brightness of a system from its absolute magnitude. */
const BRIGHTNESS_GLSL = /* glsl */ `
float apparentS(float absMag, float dLy) {
  float m = absMag + 5.0 * log(max(dLy, 0.02) / 3.2616) / log(10.0) - 5.0;
  return clamp((7.5 - m) / 9.0, 0.0, 1.0);
}`;

const SYS_VERT = /* glsl */ `
in vec3 aColor;
in float aMag;
in vec4 aInfo;   // x knowledge 0..3, y ring style, z home, w named (catalogue) system
uniform float uPx;
uniform float uTime;
uniform float uFocusDist;
uniform int uSel;
uniform int uHov;
out vec3 vColor;
out vec3 vRing;
out float vRingR;
out float vCoreR;
out float vPs;
out float vSel;
${BRIGHTNESS_GLSL}
vec3 ringColor(int t) {
  if (t == 1) return vec3(1.0, 0.8, 0.32);
  if (t == 2) return vec3(0.3, 0.85, 1.0);
  if (t == 3) return vec3(1.0, 0.32, 0.55);
  if (t == 4) return vec3(0.68, 0.58, 0.86);
  if (t == 5) return vec3(0.42, 1.0, 0.55);
  if (t == 6) return vec3(1.0, 0.55, 0.18);
  if (t == 7) return vec3(0.85, 0.92, 1.0);
  return vec3(0.35, 0.75, 1.0);
}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = length(mv.xyz);
  float s = apparentS(aMag, d);
  float k = aInfo.x;
  float kf = k < 0.5 ? 0.5 : k < 1.5 ? 0.78 : 1.0;
  vec3 c = aColor;
  if (k < 0.5) c = mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 0.45);
  bool home = aInfo.z > 0.5;
  // Zoomed out to the galaxy, the neighbourhood is a speck: only home keeps its marker.
  float fade = home ? 1.0 : 1.0 - smoothstep(2500.0, 14000.0, uFocusDist);
  // The listed neighbourhood ends at 200 ly: its outer shell thins out instead of ending in a hard-edged sphere.
  if (aInfo.w < 0.5) fade *= 1.0 - 0.8 * smoothstep(150.0, 200.0, length(position));
  float core = mix(2.0, 7.5, s * s);
  float glow = 0.4 + 4.0 * s * s * s;
  // Named systems (their labels are shown) never shrink below a visible star (Phase 7 review: sub-pixel dim stars left
  // labels floating over empty space).
  if (aInfo.w > 0.5) { core = max(core, 3.4); glow = max(glow, 1.5); }
  vColor = c * glow * kf * fade;
  int rt = int(aInfo.y + 0.5);
  bool sel = gl_VertexID == uSel;
  bool hov = gl_VertexID == uHov;
  float ring = rt == 0 ? 0.0 : rt == 8 ? 7.0 : 12.0;
  float ringA = rt == 0 ? 0.0 : rt == 8 ? 0.28 : 0.85;
  vec3 rc = ringColor(rt);
  if (hov) { ring = max(ring, 15.0); ringA = 1.0; rc = mix(rc, vec3(1.0), 0.6); }
  if (sel) { ring = 19.0 + 1.5 * sin(uTime * 3.0); ringA = 1.2; rc = vec3(1.0, 0.97, 0.9); }
  vRing = rc * ringA * fade;
  vSel = sel ? 1.0 : 0.0;
  float ps = max(core * 3.0, ring + 4.0);
  vPs = ps;
  vRingR = ring * 0.5;
  vCoreR = core * 0.5;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = ps * uPx;
  if (fade <= 0.0) gl_PointSize = 0.0;
}`;
const SYS_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
in vec3 vRing;
in float vRingR;
in float vCoreR;
in float vPs;
in float vSel;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float rpx = length(d) * vPs * 0.5;
  float x = rpx / max(vCoreR, 0.5);
  vec3 c = vColor * (exp(-x * x * 2.2) + 0.07 * exp(-x * 0.9));
  if (vRingR > 0.0) {
    float band = 1.0 - smoothstep(0.55, 1.35, abs(rpx - vRingR + 1.0));
    // The selection ring is broken into four arcs (a reticle).
    if (vSel > 0.5) {
      float a = atan(d.y, d.x);
      band *= smoothstep(0.15, 0.35, abs(sin(2.0 * a)));
    }
    c += vRing * band * 0.75;
  }
  outColor = vec4(c, 1.0);
}`;

const GLARE_VERT = /* glsl */ `
in vec3 aColor;
in float aMag;
in float aBoost;
uniform float uPx;
uniform float uFocusDist;
out vec3 vColor;
${BRIGHTNESS_GLSL}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float s = apparentS(aMag, length(mv.xyz)) + aBoost;
  float g = smoothstep(0.32, 0.9, s);
  float fade = 1.0 - smoothstep(2500.0, 14000.0, uFocusDist);
  vColor = aColor * g * 1.4 * fade;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (g > 0.0 && fade > 0.0) ? mix(18.0, 72.0, g) * uPx : 0.0;
}`;
const GLARE_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = length(d);
  if (r > 1.0) discard;
  float edge = 1.0 - r;
  float spikes = exp(-abs(d.y) * 60.0) * edge * edge + exp(-abs(d.x) * 60.0) * edge * edge;
  vec2 e = vec2(d.x + d.y, d.x - d.y) * 0.7071;
  spikes += 0.35 * (exp(-abs(e.y) * 90.0) + exp(-abs(e.x) * 90.0)) * edge * edge * edge;
  float halo = exp(-r * r * 10.0) * 0.35;
  outColor = vec4(vColor * (spikes + halo), 1.0);
}`;

const SHELL_VERT = /* glsl */ `
in vec4 aShell;    // rgb, alpha
in vec4 aStyle;    // x style (0 territory sphere, 1 reach, 2 event, 3 territory blob), y estimated, z seed
out vec3 vN;
out vec3 vV;
out vec3 vObj;
out vec4 vShell;
out vec4 vStyle;
void main() {
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  vec4 mv = modelViewMatrix * wp;
  vN = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
  vV = -mv.xyz;
  vObj = position;
  vShell = aShell;
  vStyle = aStyle;
  gl_Position = projectionMatrix * mv;
}`;
const SHELL_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
in vec3 vN;
in vec3 vV;
in vec3 vObj;
in vec4 vShell;
in vec4 vStyle;
layout(location = 0) out highp vec4 outColor;
void main() {
  float mu = abs(dot(normalize(vN), normalize(vV)));
  float rim = pow(1.0 - mu, 3.0);
  float a = vShell.a;
  float style = vStyle.x;
  vec3 c;
  if (style > 2.5) {
    // Territory blob around a settled system: a soft volume (brightest through the middle) with a faint rim, so
    // neighbouring blobs add up to one continuous region; hatched while only estimated.
    float body = pow(mu, 1.6) * 0.16 + rim * 0.32;
    if (vStyle.y > 0.5) body *= 0.55 + 0.45 * step(0.5, fract((vObj.y + vObj.x * 0.3) * 4.0 + uTime * 0.15));
    c = vShell.rgb * body;
  } else if (style < 0.5) {
    // Territory: soft glowing shell; hatched bands while its extent is only an estimate.
    float body = rim * 0.9 + 0.02;
    if (vStyle.y > 0.5) body *= 0.55 + 0.45 * step(0.5, fract((vObj.y + vObj.x * 0.3) * 9.0 + uTime * 0.15));
    c = vShell.rgb * body;
  } else if (style < 1.5) {
    // Reach of the drive: a thin rim and a faint latitude / longitude grid.
    float lat = asin(clamp(vObj.y, -1.0, 1.0));
    float lon = atan(vObj.z, vObj.x);
    float gl = max(1.0 - smoothstep(0.0, 0.035, abs(fract(lat / 0.2618 + 0.5) - 0.5)),
                   1.0 - smoothstep(0.0, 0.035, abs(fract(lon / 0.2618 + 0.5) - 0.5)));
    c = vShell.rgb * (rim * 0.8 + gl * 0.05 * rim);
  } else {
    // Event region: a slow pulse.
    float p = 0.55 + 0.45 * sin(uTime * 1.6 + vStyle.z);
    c = vShell.rgb * (rim * 1.3 + 0.05) * p;
  }
  outColor = vec4(c * a, 1.0);
}`;

const LINE_VERT = /* glsl */ `
in vec4 aColor;
in float aR;
uniform float uFocusDist;
uniform float uGrid;
out vec4 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float a = aColor.a;
  if (uGrid > 0.5) {
    // Distance rings / spokes: shown while their radius is a sensible fraction of the view.
    float q = aR / max(uFocusDist, 1e-3);
    a *= smoothstep(0.03, 0.14, q) * (1.0 - smoothstep(1.6, 5.0, q)) * (1.0 - smoothstep(3000.0, 12000.0, uFocusDist));
  } else {
    a *= 1.0 - smoothstep(2500.0, 14000.0, uFocusDist);
  }
  vColor = vec4(aColor.rgb * a, 1.0);
  gl_Position = projectionMatrix * mv;
}`;
const LINE_FRAG = /* glsl */ `
precision highp float;
in vec4 vColor;
layout(location = 0) out highp vec4 outColor;
void main() { outColor = vColor; }`;

const MARK_VERT = /* glsl */ `
in vec4 aColor;    // rgb, kind (0 craft, 1 event)
uniform float uPx;
uniform float uTime;
uniform float uFocusDist;
out vec3 vColor;
out float vKind;
out float vPhase;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float fade = 1.0 - smoothstep(2500.0, 14000.0, uFocusDist);
  vKind = aColor.a;
  vPhase = fract(uTime * 0.45 + position.x * 0.013);
  vColor = aColor.rgb * fade;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (vKind > 0.5 ? 46.0 : 13.0) * uPx * (fade > 0.0 ? 1.0 : 0.0);
}`;
const MARK_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
in float vKind;
in float vPhase;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = length(d);
  if (r > 1.0) discard;
  vec3 c;
  if (vKind > 0.5) {
    // An expanding ping.
    float ring = 1.0 - smoothstep(0.0, 0.08, abs(r - vPhase));
    c = vColor * (ring * (1.0 - vPhase) * 1.4 + exp(-r * r * 40.0) * 1.5);
  } else {
    // A craft: bright core, faint halo, diamond outline.
    float dia = abs(d.x) + abs(d.y);
    float outline = 1.0 - smoothstep(0.0, 0.12, abs(dia - 0.75));
    c = vColor * (exp(-r * r * 22.0) * 2.4 + outline * 0.8);
  }
  outColor = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------ implementation */

interface SystemsDraw {
  geo: THREE.BufferGeometry;
  points: THREE.Points;
  count: number;
}

export interface GalaxyViewExtras {
  /** Index of a system id in the current map, or -1. */
  indexOf(id: SystemId | null): number;
  /** Draw calls this view issues at most (for tests). */
  readonly drawables: number;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function createGalaxyViewImpl(ctx: RenderContext, opts: { seed?: number; glare?: boolean } = {}): GalaxyView & GalaxyViewExtras {
  const renderer = ctx.renderer;
  const object = new THREE.Group();
  object.name = 'galaxy';
  const content = new THREE.Group();
  object.add(content);

  const uPx = { value: 1 };
  const uTime = { value: 0 };
  const uFocusDist = { value: 30 };
  const uSel = { value: -1 };
  const uHov = { value: -1 };
  const additive = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending } as const;

  // ---- systems (rebuilt per map revision)
  const sysMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SYS_VERT, fragmentShader: SYS_FRAG,
    uniforms: { uPx, uTime, uFocusDist, uSel, uHov }, ...additive,
  });
  let systems: SystemsDraw | null = null;
  const index = new Map<SystemId, number>();

  // ---- glare (per revision: notable + intrinsically bright systems)
  const glareMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: GLARE_VERT, fragmentShader: GLARE_FRAG, uniforms: { uPx, uFocusDist }, ...additive,
  });
  const glareGeo = new THREE.BufferGeometry();
  const glarePos = new Float32Array(MAX_GLARE * 3), glareCol = new Float32Array(MAX_GLARE * 3);
  const glareMag = new Float32Array(MAX_GLARE), glareBoost = new Float32Array(MAX_GLARE);
  glareGeo.setAttribute('position', new THREE.BufferAttribute(glarePos, 3));
  glareGeo.setAttribute('aColor', new THREE.BufferAttribute(glareCol, 3));
  glareGeo.setAttribute('aMag', new THREE.BufferAttribute(glareMag, 1));
  glareGeo.setAttribute('aBoost', new THREE.BufferAttribute(glareBoost, 1));
  glareGeo.setDrawRange(0, 0);
  const glare = new THREE.Points(glareGeo, glareMat);
  glare.frustumCulled = false;
  glare.renderOrder = 6;
  glare.visible = opts.glare !== false;

  // ---- shells
  const shellGeo = new THREE.SphereGeometry(1, 48, 24);
  const shellCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHELLS * 4), 4);
  const shellStyle = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHELLS * 4), 4);
  shellGeo.setAttribute('aShell', shellCol);
  shellGeo.setAttribute('aStyle', shellStyle);
  const shellMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG, uniforms: { uTime }, side: THREE.DoubleSide, ...additive,
  });
  const shells = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELLS);
  shells.count = 0;
  shells.frustumCulled = false;
  shells.renderOrder = 3;

  // ---- routes (lines) + markers (points)
  const routeGeo = new THREE.BufferGeometry();
  const routePos = new Float32Array(MAX_ROUTES * ROUTE_SEGMENTS * 2 * 3);
  const routeCol = new Float32Array(MAX_ROUTES * ROUTE_SEGMENTS * 2 * 4);
  routeGeo.setAttribute('position', new THREE.BufferAttribute(routePos, 3).setUsage(THREE.DynamicDrawUsage));
  routeGeo.setAttribute('aColor', new THREE.BufferAttribute(routeCol, 4).setUsage(THREE.DynamicDrawUsage));
  routeGeo.setAttribute('aR', new THREE.BufferAttribute(new Float32Array(MAX_ROUTES * ROUTE_SEGMENTS * 2), 1));
  routeGeo.setDrawRange(0, 0);
  const routeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { uFocusDist, uGrid: { value: 0 } }, ...additive,
  });
  const routes = new THREE.LineSegments(routeGeo, routeMat);
  routes.frustumCulled = false;
  routes.renderOrder = 4;

  const markGeo = new THREE.BufferGeometry();
  const markPos = new Float32Array(MAX_MARKERS * 3), markCol = new Float32Array(MAX_MARKERS * 4);
  markGeo.setAttribute('position', new THREE.BufferAttribute(markPos, 3).setUsage(THREE.DynamicDrawUsage));
  markGeo.setAttribute('aColor', new THREE.BufferAttribute(markCol, 4).setUsage(THREE.DynamicDrawUsage));
  markGeo.setDrawRange(0, 0);
  const markMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: MARK_VERT, fragmentShader: MARK_FRAG, uniforms: { uPx, uTime, uFocusDist }, ...additive,
  });
  const marks = new THREE.Points(markGeo, markMat);
  marks.frustumCulled = false;
  marks.renderOrder = 7;

  // ---- grid in the galactic plane through Sol (static)
  const gridGeo = new THREE.BufferGeometry();
  {
    const pos: number[] = [], col: number[] = [], rad: number[] = [];
    const push = (x: number, z: number, r: number, a: number, tint: [number, number, number]): void => {
      pos.push(x, 0, z);
      col.push(tint[0], tint[1], tint[2], a);
      rad.push(r);
    };
    const ringTint: [number, number, number] = [0.32, 0.48, 0.7];
    for (const R of GRID_RINGS) {
      for (let i = 0; i < RING_SEGMENTS; i++) {
        const a0 = (i / RING_SEGMENTS) * Math.PI * 2, a1 = ((i + 1) / RING_SEGMENTS) * Math.PI * 2;
        push(R * Math.cos(a0), R * Math.sin(a0), R, 0.2, ringTint);
        push(R * Math.cos(a1), R * Math.sin(a1), R, 0.2, ringTint);
      }
    }
    // Spokes; spoke 0 points to the galactic centre (−X) and is warmer.
    const radii = [0, ...GRID_RINGS];
    for (let s = 0; s < GRID_SPOKES; s++) {
      const a = Math.PI + (s / GRID_SPOKES) * Math.PI * 2;
      const tint: [number, number, number] = s === 0 ? [0.9, 0.7, 0.4] : ringTint;
      const alpha = s === 0 ? 0.3 : 0.1;
      for (let k = 0; k + 1 < radii.length; k++) {
        const r0 = Math.max(radii[k]!, 1), r1 = radii[k + 1]!;
        push(r0 * Math.cos(a), r0 * Math.sin(a), r0, alpha, tint);
        push(r1 * Math.cos(a), r1 * Math.sin(a), r1, alpha, tint);
      }
    }
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gridGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 4));
    gridGeo.setAttribute('aR', new THREE.Float32BufferAttribute(rad, 1));
  }
  const gridMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { uFocusDist, uGrid: { value: 1 } }, ...additive,
  });
  const grid = new THREE.LineSegments(gridGeo, gridMat);
  grid.frustumCulled = false;
  grid.renderOrder = 1;

  let milky: MilkyWay | null = null;
  content.add(grid, shells, routes, glare, marks);

  let map: GalaxyMapView | null = null;
  let revision = -1;
  let disposed = false;

  function rebuildSystems(m: GalaxyMapView): void {
    const n = m.count;
    if (!systems || systems.count !== n) {
      if (systems) {
        content.remove(systems.points);
        systems.geo.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('aMag', new THREE.BufferAttribute(new Float32Array(n), 1));
      geo.setAttribute('aInfo', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
      const points = new THREE.Points(geo, sysMat);
      points.frustumCulled = false;
      points.renderOrder = 5;
      content.add(points);
      systems = { geo, points, count: n };
    }
    const g = systems.geo;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const col = g.getAttribute('aColor') as THREE.BufferAttribute;
    const mag = g.getAttribute('aMag') as THREE.BufferAttribute;
    const info = g.getAttribute('aInfo') as THREE.BufferAttribute;
    (pos.array as Float32Array).set(m.positions.subarray(0, n * 3));
    (col.array as Float32Array).set(m.colors.subarray(0, n * 3));
    (mag.array as Float32Array).set(m.absMag.subarray(0, n));
    const ia = info.array as Float32Array;
    index.clear();
    let glareN = 0;
    for (let i = 0; i < n; i++) {
      const f = m.flags[i]!;
      ia[i * 4] = m.knowledge[i]!;
      ia[i * 4 + 1] = ringOf(f);
      ia[i * 4 + 2] = f & GALAXY_FLAG_HOME ? 1 : 0;
      ia[i * 4 + 3] = m.ids[i]!.startsWith('gx-') ? 0 : 1;
      index.set(m.ids[i]!, i);
      // Glare: intrinsically luminous stars and the notable systems (home, colonies, civilizations).
      const notable = (f & (GALAXY_FLAG_HOME | GALAXY_FLAG_CIV | GALAXY_FLAG_PLAYER_COLONY)) !== 0;
      if (glareN < MAX_GLARE && (m.absMag[i]! < 1.5 || notable)) {
        glarePos.set(m.positions.subarray(i * 3, i * 3 + 3), glareN * 3);
        glareCol.set(m.colors.subarray(i * 3, i * 3 + 3), glareN * 3);
        glareMag[glareN] = m.absMag[i]!;
        glareBoost[glareN] = notable ? 0.25 : 0;
        glareN++;
      }
    }
    pos.needsUpdate = col.needsUpdate = mag.needsUpdate = info.needsUpdate = true;
    for (const name of ['position', 'aColor', 'aMag', 'aBoost']) glareGeo.getAttribute(name).needsUpdate = true;
    glareGeo.setDrawRange(0, glareN);
    g.computeBoundingSphere();

    // Shells: territories, the player's reach per base, event regions.
    const mtx = new THREE.Matrix4();
    let s = 0;
    const sc = shellCol.array as Float32Array, ss = shellStyle.array as Float32Array;
    const addShell = (c: readonly number[], r: number, rgb: readonly number[], alpha: number, style: number, est: number): void => {
      if (s >= MAX_SHELLS || !(r > 0)) return;
      mtx.makeScale(r, r, r).setPosition(c[0]!, c[1]!, c[2]!);
      shells.setMatrixAt(s, mtx);
      sc.set([rgb[0]!, rgb[1]!, rgb[2]!, alpha], s * 4);
      ss.set([style, est, s * 1.7, 0], s * 4);
      s++;
    };
    for (const b of territoryBlobs(m, index)) addShell(b.centerLy, b.radiusLy, b.rgb, b.alpha, 3, b.estimated ? 1 : 0);
    if (m.playerRange.rangeLy > 0) {
      for (const b of m.playerRange.bases) addShell(b.centerLy, m.playerRange.rangeLy, [0.35, 0.8, 1.0], 0.13, 1, 0);
    }
    for (const e of m.events) {
      const rgb = e.kind === 'supernova' || e.kind === 'gamma-ray-burst' ? [1.0, 0.5, 0.2] : e.kind === 'signal-wave' ? [0.5, 1.0, 0.75] : [0.95, 0.75, 0.45];
      addShell(e.centerLy, e.radiusLy, rgb, e.status === 'past' ? 0.25 : e.status === 'incoming' ? 0.55 : 0.85, 2, 0);
    }
    shells.count = s;
    shells.instanceMatrix.needsUpdate = true;
    shellCol.needsUpdate = shellStyle.needsUpdate = true;
  }

  /** Routes and markers follow the map object (progress may advance without a revision bump). */
  function rebuildRoutes(m: GalaxyMapView): void {
    let v = 0, k = 0;
    const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    const at = (id: SystemId, out: THREE.Vector3): boolean => {
      const i = index.get(id);
      if (i === undefined) return false;
      out.set(m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!);
      return true;
    };
    for (const r of m.routes.slice(0, MAX_ROUTES)) {
      if (!at(r.fromSystemId, a) || !at(r.toSystemId, b)) continue;
      const rgb = r.owner === 'player' ? (r.kind === 'colony' ? [0.35, 1.0, 0.8] : [0.4, 0.8, 1.0]) : [1.0, 0.4, 0.6];
      const prog = Math.min(1, Math.max(0, r.progress));
      for (let sgi = 0; sgi < ROUTE_SEGMENTS; sgi++) {
        const t0 = sgi / ROUTE_SEGMENTS, t1 = (sgi + 1) / ROUTE_SEGMENTS;
        const done = t1 <= prog;
        // Ahead of the craft the path is dashed and faint.
        if (!done && sgi % 2 === 1) continue;
        const alpha = done ? 0.75 : 0.32;
        for (const t of [t0, t1]) {
          p.copy(a).lerp(b, t);
          routePos.set([p.x, p.y, p.z], v * 3);
          routeCol.set([rgb[0]!, rgb[1]!, rgb[2]!, alpha], v * 4);
          v++;
        }
      }
      if (k < MAX_MARKERS) {
        p.copy(a).lerp(b, prog);
        markPos.set([p.x, p.y, p.z], k * 3);
        markCol.set([rgb[0]! * 1.6, rgb[1]! * 1.6, rgb[2]! * 1.6, 0], k * 4);
        k++;
      }
    }
    for (const e of m.events) {
      if (k >= MAX_MARKERS || e.status === 'past') continue;
      markPos.set(e.centerLy, k * 3);
      markCol.set([1.4, 0.7, 0.3, 1], k * 4);
      k++;
    }
    routeGeo.setDrawRange(0, v);
    markGeo.setDrawRange(0, k);
    routeGeo.getAttribute('position').needsUpdate = true;
    routeGeo.getAttribute('aColor').needsUpdate = true;
    markGeo.getAttribute('position').needsUpdate = true;
    markGeo.getAttribute('aColor').needsUpdate = true;
  }

  const rayTmp = new THREE.Vector3();

  return {
    object,
    drawables: 9,
    indexOf(id) {
      return id === null ? -1 : index.get(id) ?? -1;
    },
    update(f: GalaxyViewFrame) {
      if (disposed) return;
      const m = f.map;
      if (m !== map) {
        if (!milky) {
          const core = m.info.coreDirection;
          const center = new THREE.Vector3(core[0], core[1], core[2]).normalize().multiplyScalar(m.info.solRadiusLy);
          milky = createMilkyWay(renderer, ctx.quality, center, opts.seed ?? 1);
          content.add(milky.object);
        }
        if (m.revision !== revision || !systems || systems.count !== m.count) {
          rebuildSystems(m);
          revision = m.revision;
        }
        rebuildRoutes(m);
        map = m;
      }
      // Camera-relative: the camera sits at the origin of the pass.
      content.position.set(-f.cameraPosLy.x, -f.cameraPosLy.y, -f.cameraPosLy.z);
      uPx.value = renderer.getPixelRatio();
      uTime.value = f.time % 100000;
      uFocusDist.value = f.focusDistLy ?? f.cameraPosLy.length();
      uSel.value = f.selectedId ? index.get(f.selectedId) ?? -1 : -1;
      uHov.value = f.hoveredId ? index.get(f.hoveredId) ?? -1 : -1;
      milky?.update(uFocusDist.value, uPx.value);
    },
    pick(rayOrigin, rayDir, pxPerRadian, maxPx) {
      const m = map;
      if (!m) return -1;
      const far = uFocusDist.value > 2500 ? smoothstep(2500, 14000, uFocusDist.value) : 0;
      let best = -1, bestScore = Infinity;
      const P = m.positions;
      for (let i = 0; i < m.count; i++) {
        // Zoomed out, only home is still on the map.
        if (far >= 1 && !(m.flags[i]! & GALAXY_FLAG_HOME)) continue;
        rayTmp.set(P[i * 3]! - rayOrigin.x, P[i * 3 + 1]! - rayOrigin.y, P[i * 3 + 2]! - rayOrigin.z);
        const along = rayTmp.dot(rayDir);
        if (along <= 0) continue;
        const dist = rayTmp.length();
        const ang = Math.acos(Math.min(1, along / dist));
        const px = ang * pxPerRadian;
        if (px > maxPx) continue;
        // Prefer notable / known systems and the nearer one when two overlap.
        const score = px - (ringOf(m.flags[i]!) !== RING.none ? 3 : 0) - m.knowledge[i]! * 0.5 + Math.log10(dist + 1) * 0.3;
        if (score < bestScore) {
          bestScore = score;
          best = i;
        }
      }
      return best;
    },
    dispose() {
      disposed = true;
      if (systems) systems.geo.dispose();
      systems = null;
      sysMat.dispose();
      glareGeo.dispose();
      glareMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      shells.dispose();
      routeGeo.dispose();
      routeMat.dispose();
      markGeo.dispose();
      markMat.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      milky?.dispose();
      milky = null;
    },
  };
}
