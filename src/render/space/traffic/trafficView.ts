/**
 * Phase 6: the player's craft in the SYSTEM pass (SpaceTrafficView, internal.ts).
 *
 *   arcs     transfer ellipses (core/orbits.ts transferArcPosition) as one LineSegments draw: the flown
 *            part is a bright trail fading back from the craft, the part still ahead a faint dashed path
 *   markers  one Points draw: the craft (a hot core in its kind's colour with a soft halo), a pulsing
 *            ascent glow at the launch body, a small parking orbit at the target once arrived
 *   probes   interstellar craft: a streak from the home body along `direction` to the edge of the
 *            system (leaving), or from the edge toward the target (arriving)
 *
 * The orbit clock is visual, not the sim's: each arc is anchored so it ENDS on the target's current
 * visual position (departure longitude = target longitude − π, plus a small smooth correction toward
 * the target for eccentric / inclined orbits), and `CraftVisual.progress` only gives the fraction along
 * it. Fixed buffers sized for MAX_CRAFT, filled in place each frame (no allocation); one geometry and one
 * material per draw, disposed with the view (the SceneManager rebuilds it on every system switch).
 */
import * as THREE from 'three';
import { transferArcPosition } from '@/core/orbits';
import type { BodyId, CraftVisual, SystemDescriptor } from '@/sim/types';
import type { RenderContext, SpaceTrafficFrame, SpaceTrafficView } from '../../internal';
import { CraftModels } from './craftModels';

export const MAX_CRAFT = 48;
/** Points per craft: the craft, plus up to PARK_DOTS for a parking orbit. */
const PARK_DOTS = 10;
const PTS_PER_CRAFT = 1 + PARK_DOTS;

/** Linear RGB per craft kind. */
export const CRAFT_COLORS: Record<CraftVisual['kind'], [number, number, number]> = {
  rocket: [1.0, 0.62, 0.3],
  probe: [0.35, 0.85, 1.0],
  crewed: [1.0, 0.85, 0.4],
  ship: [0.45, 1.0, 0.6],
  interstellar: [0.8, 0.6, 1.0],
};

const LINE_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aColor;          // rgb, alpha
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec4 uCam;       // xyz camera (object units), w near-fade distance (object units)
out vec4 vColor;
void main() {
  float d = length(position - uCam.xyz);
  vColor = aColor * smoothstep(uCam.w * 0.25, uCam.w, d);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const LINE_FRAG = /* glsl */ `
precision highp float;
in vec4 vColor;
layout(location = 0) out highp vec4 outColor;
void main() { outColor = vec4(vColor.rgb * vColor.a * 2.2, 0.0); }
`;

const POINT_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aColor;          // rgb (HDR), size in CSS px
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec4 uCam;       // xyz camera, w near-fade distance
uniform float uPixelRatio;
out vec3 vColor;
out float vSize;
void main() {
  float d = length(position - uCam.xyz);
  vColor = aColor.rgb * smoothstep(uCam.w * 0.25, uCam.w, d);
  vSize = aColor.a;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aColor.a * uPixelRatio;
}
`;
const POINT_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
in float vSize;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  // Phase 8: sprites larger than 30 px are ring-only markers around a craft model (craftModels.ts).
  float ringOnly = step(30.0, vSize);
  float core = exp(-d * 30.0) * 1.6 * (1.0 - ringOnly);
  float halo = exp(-d * 4.0) * 0.25 * (1.0 - ringOnly);
  // Craft markers (large sprites) carry a thin ring so they read apart from planets' dots.
  float ring = vSize > 7.5 ? exp(-pow((sqrt(d) - 0.82) * mix(9.0, 22.0, ringOnly), 2.0)) * 0.7 : 0.0;
  outColor = vec4(vColor * (core + halo + ring), 0.0);
}
`;

type V3 = [number, number, number];
/** Engine flare colour (HDR, blooms). */
const FLARE: readonly number[] = [0.7, 0.85, 1.25];
const X_AXIS: readonly [number, number, number] = [1, 0, 0];

export class TrafficView implements SpaceTrafficView {
  readonly object = new THREE.Group();
  private readonly segs: number;
  private readonly linePos: Float32Array;
  private readonly lineCol: Float32Array;
  private readonly pointPos: Float32Array;
  private readonly pointCol: Float32Array;
  private readonly lineGeo = new THREE.BufferGeometry();
  private readonly pointGeo = new THREE.BufferGeometry();
  private readonly lineMat: THREE.RawShaderMaterial;
  private readonly pointMat: THREE.RawShaderMaterial;
  private readonly lines: THREE.LineSegments;
  private readonly points: THREE.Points;
  private readonly uCam = { value: new THREE.Vector4() };
  private readonly uPixelRatio = { value: 1 };
  private readonly starId: BodyId;
  private readonly radiusKm = new Map<BodyId, number>();
  /** Edge of the system for interstellar streaks, km. */
  private readonly edgeKm: number;
  // scratch
  private readonly central: V3 = [0, 0, 0];
  private readonly target: V3 = [0, 0, 0];
  private readonly from: V3 = [0, 0, 0];
  private readonly arcEnd: V3 = [0, 0, 0];
  private readonly q: V3 = [0, 0, 0];
  private readonly prev: V3 = [0, 0, 0];
  private readonly fwd: V3 = [0, 0, 0];
  private readonly obj: V3 = [0, 0, 0];
  private readonly stern: V3 = [0, 0, 0];
  /** Phase 8: Blender craft models (null on 'low': point markers only). */
  private readonly models: CraftModels | null;
  private readonly camObj = new THREE.Vector3();
  private time = 0;

  constructor(private readonly ctx: RenderContext, system: SystemDescriptor) {
    this.segs = ctx.quality === 'low' ? 48 : 96;
    this.starId = system.star.id;
    let outer = 0;
    for (const b of system.bodies) {
      this.radiusKm.set(b.id, b.radiusKm);
      if (b.parentId === system.star.id) outer = Math.max(outer, b.orbit.semiMajorAxisKm * (1 + b.orbit.eccentricity));
    }
    this.edgeKm = Math.max(outer, 1.5e8) * 1.25;
    // Parking ring around the star (interstellar probe on station at a whole system): clear of its glow, inside the first orbit.
    let inner = Infinity;
    for (const b of system.bodies) if (b.parentId === system.star.id) inner = Math.min(inner, b.orbit.semiMajorAxisKm);
    this.radiusKm.set(this.starId, Math.max(system.star.radiusKm * 4, 0.2 * (Number.isFinite(inner) ? inner : 1.5e8)) / 2.2);

    this.linePos = new Float32Array(MAX_CRAFT * this.segs * 2 * 3);
    this.lineCol = new Float32Array(MAX_CRAFT * this.segs * 2 * 4);
    this.pointPos = new Float32Array(MAX_CRAFT * PTS_PER_CRAFT * 3);
    this.pointCol = new Float32Array(MAX_CRAFT * PTS_PER_CRAFT * 4);
    const dyn = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.lineGeo.setAttribute('position', dyn(this.linePos, 3));
    this.lineGeo.setAttribute('aColor', dyn(this.lineCol, 4));
    this.pointGeo.setAttribute('position', dyn(this.pointPos, 3));
    this.pointGeo.setAttribute('aColor', dyn(this.pointCol, 4));
    this.lineGeo.setDrawRange(0, 0);
    this.pointGeo.setDrawRange(0, 0);
    const common = {
      glslVersion: THREE.GLSL3, transparent: true, premultipliedAlpha: true, blending: THREE.AdditiveBlending,
      depthTest: true, depthWrite: false, toneMapped: false,
    } as const;
    this.lineMat = new THREE.RawShaderMaterial({ ...common, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { uCam: this.uCam } });
    this.pointMat = new THREE.RawShaderMaterial({ ...common, vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: { uCam: this.uCam, uPixelRatio: this.uPixelRatio } });
    this.lines = new THREE.LineSegments(this.lineGeo, this.lineMat);
    this.points = new THREE.Points(this.pointGeo, this.pointMat);
    for (const o of [this.lines, this.points]) {
      o.frustumCulled = false;
      o.renderOrder = 12;
      this.object.add(o);
    }
    this.models = ctx.quality === 'low' ? null : new CraftModels(ctx, system.star, MAX_CRAFT);
    if (this.models) this.object.add(this.models.object);
    this.lines.name = 'traffic:arcs';
    this.points.name = 'traffic:craft';
    this.object.name = 'space-traffic';
  }

  /** Copies a body's visual position (km, star-relative) into `out`; false when it is not drawn. */
  private pos(f: SpaceTrafficFrame, id: BodyId | null, out: V3): boolean {
    if (id === null || id === this.starId) {
      out[0] = 0; out[1] = 0; out[2] = 0;
      return id !== null;
    }
    const p = f.bodyPositionKm(id);
    if (!p) return false;
    out[0] = p.x; out[1] = p.y; out[2] = p.z;
    return true;
  }

  update(f: SpaceTrafficFrame): void {
    const k = 1 / f.kmPerUnit;
    this.uCam.value.set(f.cameraPosKm.x * k, f.cameraPosKm.y * k, f.cameraPosKm.z * k, 3000 * k);
    this.uPixelRatio.value = this.ctx.renderer.getPixelRatio();
    this.camObj.set(f.cameraPosKm.x * k, f.cameraPosKm.y * k, f.cameraPosKm.z * k);
    this.time = f.time;
    this.models?.begin(this.camObj, f.time);
    let lv = 0; // line vertices written
    let pv = 0; // points written
    const n = Math.min(f.crafts.length, MAX_CRAFT);
    for (let c = 0; c < n; c++) {
      const craft = f.crafts[c]!;
      const col = CRAFT_COLORS[craft.kind] ?? CRAFT_COLORS.probe;
      const prog = Math.min(1, Math.max(0, Number.isFinite(craft.progress) ? craft.progress : 0));

      if (craft.status === 'in-transit' && craft.arc) {
        const arc = craft.arc;
        if (!this.pos(f, arc.centralId, this.central)) continue;
        const hasTarget = this.pos(f, craft.toBodyId, this.target);
        const cx = this.central[0], cy = this.central[1], cz = this.central[2];
        // Departure longitude: the arc (sweep π) ends where the target is now.
        let depart: number;
        if (hasTarget) depart = Math.atan2(-(this.target[2] - cz), this.target[0] - cx) - Math.PI;
        else depart = 0;
        transferArcPosition(arc.r1Km, arc.r2Km, depart, 1, this.arcEnd);
        // Smooth correction so the arc lands exactly on the target (eccentric / inclined orbits).
        const ex = hasTarget ? this.target[0] - cx - this.arcEnd[0] : 0;
        const ey = hasTarget ? this.target[1] - cy - this.arcEnd[1] : 0;
        const ez = hasTarget ? this.target[2] - cz - this.arcEnd[2] : 0;
        const S = this.segs;
        for (let i = 0; i <= S; i++) {
          const u = i / S;
          this.arcPoint(arc.r1Km, arc.r2Km, depart, u, cx, cy, cz, ex, ey, ez, this.q);
          if (i > 0) {
            const mid = (i - 0.5) / S;
            let a: number;
            if (mid <= prog) a = 0.12 + 0.88 * Math.exp(-(prog - mid) / 0.16);
            else a = (i & 2) === 0 ? 0 : 0.22;   // dashed path ahead
            lv = this.writeLine(lv, this.prev, this.q, k, col, a);
          }
          this.prev[0] = this.q[0]; this.prev[1] = this.q[1]; this.prev[2] = this.q[2];
        }
        // Heading: the arc tangent at the craft.
        const p2 = Math.min(1, prog + 0.004), p1 = p2 - 0.004;
        this.arcPoint(arc.r1Km, arc.r2Km, depart, p2, cx, cy, cz, ex, ey, ez, this.fwd);
        this.arcPoint(arc.r1Km, arc.r2Km, depart, p1, cx, cy, cz, ex, ey, ez, this.q);
        this.fwd[0] -= this.q[0]; this.fwd[1] -= this.q[1]; this.fwd[2] -= this.q[2];
        this.arcPoint(arc.r1Km, arc.r2Km, depart, prog, cx, cy, cz, ex, ey, ez, this.q);
        pv = this.craftMarker(pv, craft, k, col, 2.5, 13, 1);
      } else if (craft.kind === 'interstellar' || craft.direction) {
        const d = craft.direction ?? X_AXIS;
        const leaving = this.pos(f, craft.fromBodyId, this.from);
        if (!leaving && !this.pos(f, craft.toBodyId ?? this.starId, this.from)) continue;
        if (craft.status === 'arrived') {
          pv = this.parking(pv, craft, f, k, col);
          continue;
        }
        // Distance out from the anchor: leaves the system early in a decades-long flight, then lingers
        // at the edge as a marker pointing toward its target; arriving mirrors it.
        const s = leaving ? 1 - Math.exp(-prog * 40) : 1 - Math.exp(-(1 - prog) * 40);
        const dist = Math.max(0.02, s) * this.edgeKm;
        const sign = leaving ? 1 : -1;
        this.q[0] = this.from[0] + sign * d[0] * dist;
        this.q[1] = this.from[1] + sign * d[1] * dist;
        this.q[2] = this.from[2] + sign * d[2] * dist;
        // Streak: bright at the probe, fading back toward where it came from.
        const S = Math.min(24, this.segs);
        const tail = Math.min(dist, this.edgeKm * 0.5);
        for (let i = 0; i < S; i++) {
          const u0 = i / S, u1 = (i + 1) / S;
          this.prev[0] = this.q[0] - sign * d[0] * tail * u0; this.prev[1] = this.q[1] - sign * d[1] * tail * u0; this.prev[2] = this.q[2] - sign * d[2] * tail * u0;
          this.arcEnd[0] = this.q[0] - sign * d[0] * tail * u1; this.arcEnd[1] = this.q[1] - sign * d[1] * tail * u1; this.arcEnd[2] = this.q[2] - sign * d[2] * tail * u1;
          lv = this.writeLine(lv, this.prev, this.arcEnd, k, col, 0.9 * (1 - u0) * (1 - u0));
        }
        const pulse = 0.75 + 0.25 * Math.sin(f.time * 3);
        this.fwd[0] = sign * d[0]; this.fwd[1] = sign * d[1]; this.fwd[2] = sign * d[2];
        pv = this.craftMarker(pv, craft, k, col, 2.8 * pulse, 13, leaving ? 1 : 0.6);
      } else if (craft.status === 'launched') {
        if (!this.pos(f, craft.fromBodyId, this.q)) continue;
        // Ascent: a pulsing plume glow at the launch body.
        const pulse = 0.6 + 0.4 * Math.sin(f.time * 5 + c);
        pv = this.writePoint(pv, this.q, k, CRAFT_COLORS.rocket, 3.0 * pulse, 13 * (0.8 + 0.2 * pulse));
      } else {
        // Arrived (or in transit without an arc: an orbit leg) — a small parking orbit at the target.
        pv = this.parking(pv, craft, f, k, col);
      }
    }
    this.models?.end(f.time);
    (this.lineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = lv > 0;
    (this.lineGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = lv > 0;
    (this.pointGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = pv > 0;
    (this.pointGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = pv > 0;
    this.lineGeo.setDrawRange(0, lv);
    this.pointGeo.setDrawRange(0, pv);
    this.lines.visible = lv > 0;
    this.points.visible = pv > 0;
  }

  /**
   * The craft at `this.q` (km) heading along `this.fwd`: its Blender model with a ring marker around it and an engine
   * flare at the stern, or (no model) the point marker of earlier phases.
   */
  private craftMarker(pv: number, craft: CraftVisual, k: number, col: readonly number[], intensity: number, sizePx: number, engine: number): number {
    if (this.models) {
      const o = this.obj;
      o[0] = this.q[0] * k; o[1] = this.q[1] * k; o[2] = this.q[2] * k;
      const dist = Math.hypot(o[0] - this.camObj.x, o[1] - this.camObj.y, o[2] - this.camObj.z);
      const len = Math.hypot(this.fwd[0], this.fwd[1], this.fwd[2]) || 1;
      const fx = this.fwd[0] / len, fy = this.fwd[1] / len, fz = this.fwd[2] / len;
      this.fwd[0] = fx; this.fwd[1] = fy; this.fwd[2] = fz;
      const scale = this.models.add(craft, o, this.fwd, dist, engine);
      if (scale > 0) {
        // Ring marker (kind colour, ring-only sprite) enclosing the model + engine flare behind it.
        pv = this.writePoint(pv, this.q, k, col, 0.55, 52);
        const back = (scale * 0.55) / k;
        this.stern[0] = this.q[0] - fx * back; this.stern[1] = this.q[1] - fy * back; this.stern[2] = this.q[2] - fz * back;
        const flicker = 0.85 + 0.15 * Math.sin(craft.missionId * 1.7 + this.time * 23);
        if (engine > 0) pv = this.writePoint(pv, this.stern, k, FLARE, 2.0 * engine * flicker, 7);
        return pv;
      }
    }
    return this.writePoint(pv, this.q, k, col, intensity, sizePx);
  }

  private arcPoint(r1: number, r2: number, depart: number, u: number, cx: number, cy: number, cz: number, ex: number, ey: number, ez: number, out: V3): void {
    transferArcPosition(r1, r2, depart, u, out);
    const w = u * u * (3 - 2 * u);
    out[0] += cx + ex * w;
    out[1] += cy + ey * w;
    out[2] += cz + ez * w;
  }

  /** Craft circling its target (a home-system craft without a target body: its origin): marker + dotted orbit. */
  private parking(pv: number, craft: CraftVisual, f: SpaceTrafficFrame, k: number, col: readonly number[]): number {
    // An interstellar craft on station circles its target body or, for a whole-system target, the star — never its origin.
    const interstellar = craft.kind === 'interstellar' || craft.direction !== null;
    const id = craft.toBodyId ?? (interstellar ? this.starId : craft.fromBodyId);
    if (!this.pos(f, id, this.target)) return pv;
    const r = Math.max((this.radiusKm.get(id) ?? 3000) * 2.2, 2500);
    const phase = craft.missionId * 2.399;
    const a0 = phase + f.time * 0.6;
    const tilt = 0.35 + (craft.missionId % 5) * 0.2;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    for (let i = 0; i <= PARK_DOTS; i++) {
      const a = a0 - (i / PARK_DOTS) * Math.PI * 1.4;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      this.q[0] = this.target[0] + x;
      this.q[1] = this.target[1] + z * st;
      this.q[2] = this.target[2] + z * ct;
      if (i === 0) pv = this.writePoint(pv, this.q, k, col, 2.2, 11);
      else pv = this.writePoint(pv, this.q, k, col, 0.5 * (1 - i / (PARK_DOTS + 1)), 3);
    }
    return pv;
  }

  private writeLine(lv: number, a: V3, b: V3, k: number, col: readonly number[], alpha: number): number {
    if (lv + 2 > this.linePos.length / 3) return lv;
    const P = this.linePos, C = this.lineCol;
    P[lv * 3] = a[0] * k; P[lv * 3 + 1] = a[1] * k; P[lv * 3 + 2] = a[2] * k;
    P[lv * 3 + 3] = b[0] * k; P[lv * 3 + 4] = b[1] * k; P[lv * 3 + 5] = b[2] * k;
    for (let j = 0; j < 2; j++) {
      const o = (lv + j) * 4;
      C[o] = col[0]!; C[o + 1] = col[1]!; C[o + 2] = col[2]!; C[o + 3] = alpha;
    }
    return lv + 2;
  }

  private writePoint(pv: number, p: V3, k: number, col: readonly number[], intensity: number, sizePx: number): number {
    if (pv >= this.pointPos.length / 3) return pv;
    const P = this.pointPos, C = this.pointCol;
    P[pv * 3] = p[0] * k; P[pv * 3 + 1] = p[1] * k; P[pv * 3 + 2] = p[2] * k;
    C[pv * 4] = col[0]! * intensity; C[pv * 4 + 1] = col[1]! * intensity; C[pv * 4 + 2] = col[2]! * intensity; C[pv * 4 + 3] = sizePx;
    return pv + 1;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.models?.dispose();
    this.lineGeo.dispose();
    this.pointGeo.dispose();
    this.lineMat.dispose();
    this.pointMat.dispose();
  }
}

export function createSpaceTrafficViewImpl(ctx: RenderContext, system: SystemDescriptor): SpaceTrafficView {
  return new TrafficView(ctx, system);
}
