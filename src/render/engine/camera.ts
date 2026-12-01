/**
 * Orbit camera model. Pure float64 math, no DOM and no three.js: the engine copies the resulting
 * position and basis into the pass cameras.
 *
 * The camera always looks at a pivot. In steady state the pivot is the focused body (or the star)
 * and the camera sits at `distance` along the direction given by yaw (ecliptic longitude) and
 * pitch (ecliptic latitude). Changing focus runs a flight: the pivot glides from the old body to
 * the new one while the distance is interpolated in log space, so the camera position is always a
 * continuous function of time — there is never a cut.
 */
import type { BodyId } from '@/sim/types';
import type { CameraState, ViewInfo, ViewLevel } from '../api';
import {
  type BodyNode,
  MIN_DISTANCE_RADII,
  PLANET_LEVEL_LIMIT_RADII,
  SURFACE_LEVEL_ALTITUDE_RADII,
  type SystemModel,
} from './system-model';
import { type Vec3, clamp, cross, distance, expStep, length, normalize, sub, vec3, wrapAngle } from './vec';

const DEG = Math.PI / 180;

/** Vertical field of view on landscape screens; portrait screens keep this as the horizontal one. */
export const BASE_FOV = 45 * DEG;
const MAX_FOV = 100 * DEG;
export const PITCH_LIMIT = 85 * DEG;

/** Arrival view: the star stands this far to the side of the camera, so the terminator is in view. */
const ARRIVAL_SUN_AZIMUTH = 50 * DEG;
const ARRIVAL_PITCH = 16 * DEG;
const ARRIVAL_PITCH_STAR = 20 * DEG;
export const SYSTEM_VIEW_PITCH = 35 * DEG;
/** After handing the focus to a parent, its child's orbit should still fit the view. */
const HANDOVER_ORBIT_FRAMING = 2.6;
const HANDOVER_MIN_PITCH = 22 * DEG;

const ZOOM_TAU = 0.14; // seconds, easing of wheel / pinch zoom
const INERTIA_TAU = 0.32; // seconds, decay of rotation after a drag is released
const MAX_SPIN = 6; // rad/s
/** The zoom target may run this far past the hand-over distance so the eased distance crosses it. */
const HANDOVER_OVERSHOOT = 1.3;
/** At mid-flight the camera pulls back to about this multiple of the distance travelled. */
const FLIGHT_OVERVIEW = 1.0;
const TABLE_N = 128;

/** Unit vector from the pivot toward the camera. Yaw is measured from +X toward −Z (core/orbits.ts). */
export function orbitDirection(out: Vec3, yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  out[0] = c * Math.cos(yaw);
  out[1] = Math.sin(pitch);
  out[2] = -c * Math.sin(yaw);
  return out;
}

/** Ease 0→1 with an initial slope `v0` (0 = from rest) and zero slope at the end. */
function ease(s: number, v0: number): number {
  return v0 * s * (1 - s) * (1 - s) + s * s * (3 - 2 * s);
}

interface Flight {
  elapsed: number;
  duration: number;
  v0: number;
  /** Body (or star) the pivot path starts from, and its offset from that body at take-off (km). */
  fromRef: BodyId;
  resid: Vec3;
  yaw0: number;
  yaw1: number;
  pitch0: number;
  pitch1: number;
  ln0: number;
  ln1: number;
  /** Exact arrival distance (km) — never reconstructed from its logarithm. */
  dist1: number;
  /** Extra log-distance at mid-flight: pull back, travel, push in. */
  hop: number;
  /** Sideways swing (radians of yaw) used to steer the path around a body in the way. */
  swing: number;
  /** Pivot progress along its path, weighted by distance so the on-screen pan speed stays even. */
  table: Float64Array;
  tableSlope: Float64Array;
  /** Player input during the flight is layered on top and folded into the state on arrival. */
  yawBias: number;
  pitchBias: number;
  lnBias: number;
  lnBiasTarget: number;
}

interface PendingInput {
  yaw: number;
  pitch: number;
  zoom: number;
}
const NO_INPUT: PendingInput = { yaw: 0, pitch: 0, zoom: 0 };
const ORIGIN: Vec3 = [0, 0, 0];

export interface FocusOptions {
  instant?: boolean;
  distanceRadii?: number;
}

export class CameraRig {
  private model: SystemModel | null = null;

  /** Canvas size in CSS pixels. */
  width = 1;
  height = 1;
  /** Vertical field of view, radians. */
  fovY = BASE_FOV;
  tanHalfFovY = Math.tan(BASE_FOV / 2);
  /** CSS pixels per unit of view-space tangent. */
  focalPx = 1;

  focusId: BodyId | null = null;
  yaw = 0;
  pitch = ARRIVAL_PITCH;
  distKm = 1;
  private distTargetKm = 1;
  private yawVel = 0;
  private pitchVel = 0;
  private dragging = false;
  private pendingYaw = 0;
  private pendingPitch = 0;
  private pendingZoom = 0;
  private flight: Flight | null = null;
  /** Last non-star body that was focused; `zoomToLevel('planet')` returns to its planet. */
  private lastBodyId: BodyId | null = null;

  /* Per-frame results, all in kilometres relative to the star. */
  readonly pivotKm = vec3();
  readonly posKm = vec3();
  readonly right = vec3(0, 0, -1);
  readonly up = vec3(0, 1, 0);
  readonly forward = vec3(-1, 0, 0);
  /** Distance from the camera to the pivot as rendered this frame. */
  currentDistKm = 1;

  private readonly tA = vec3();
  private readonly tB = vec3();
  private readonly tC = vec3();
  private readonly tDir = vec3();

  /* ------------------------------------------------------------------ setup */

  /** Attach to a (new) system. Camera state is dropped; the engine re-applies any pending request. */
  setModel(model: SystemModel | null): void {
    this.model = model;
    this.flight = null;
    this.focusId = null;
    this.lastBodyId = null;
    this.yawVel = this.pitchVel = 0;
    this.pendingYaw = this.pendingPitch = this.pendingZoom = 0;
  }

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const aspect = this.width / this.height;
    const tanBase = Math.tan(BASE_FOV / 2);
    const tan = aspect >= 1 ? tanBase : Math.min(tanBase / aspect, Math.tan(MAX_FOV / 2));
    this.tanHalfFovY = tan;
    this.fovY = 2 * Math.atan(tan);
    this.focalPx = this.height / 2 / tan;
  }

  get aspect(): number {
    return this.width / this.height;
  }

  get transitioning(): boolean {
    return this.flight !== null;
  }

  /* ------------------------------------------------------------------ limits */

  private minDist(id: BodyId): number {
    return this.model!.minDistanceKm(id);
  }

  /** Farthest distance the player may hold around `id` (bodies hand over to their parent beyond it). */
  private maxDist(id: BodyId, overshoot: boolean): number {
    const m = this.model!;
    const n = m.body(id);
    if (!n) return m.maxSystemDistanceKm(this.tanHalfFovY, this.aspect);
    return m.handoverDistanceKm(n) * (overshoot ? HANDOVER_OVERSHOOT : 0.999);
  }

  /* ------------------------------------------------------------------ public camera API */

  /** Fly to (or jump to) a body or the star. Returns false when `id` is not part of the system. */
  focus(id: BodyId, opts: FocusOptions = {}): boolean {
    const m = this.model;
    if (!m || !m.has(id)) return false;
    const radius = m.radiusOf(id);
    const wanted = opts.distanceRadii !== undefined && opts.distanceRadii > 0 ? opts.distanceRadii * radius : m.defaultDistanceKm(id);
    const dist = clamp(wanted, this.minDist(id), this.maxDist(id, false));
    const arrival = this.arrivalView(id, opts.instant || this.focusId === null ? null : this.liveYaw());
    if (opts.instant || this.focusId === null) {
      this.jump(id, arrival.yaw, arrival.pitch, dist);
    } else {
      this.startFlight(id, arrival.yaw, arrival.pitch, dist, { hop: true });
    }
    return true;
  }

  zoomToLevel(level: ViewLevel): void {
    const m = this.model;
    if (!m) return;
    const star = m.star.id;
    if (level === 'surface' || level === 'planet') {
      const id = this.focusId;
      if (!id || m.isStar(id)) {
        // From the system view, return to the planet the player was last at.
        const last = m.body(this.lastBodyId);
        const planet = last ? (last.parent ?? last) : this.defaultPlanet();
        if (!planet) return;
        this.focus(planet.desc.id);
        return;
      }
      // Phase 1 stops at the closest orbit the hero textures hold; 'surface' means "as low as allowed".
      const dist = level === 'surface' ? m.radiusOf(id) * MIN_DISTANCE_RADII : m.defaultDistanceKm(id);
      const pose = this.livePose();
      this.startFlight(id, pose.yaw, pose.pitch, clamp(dist, this.minDist(id), this.maxDist(id, false)), { hop: false });
      return;
    }
    // 'system' — and, until later phases add them, 'galaxy' / 'universe' fall back to the widest view there is.
    const pitch = SYSTEM_VIEW_PITCH;
    let dist = m.systemFramingKm(this.tanHalfFovY, this.aspect, pitch);
    if (level !== 'system') dist = m.maxSystemDistanceKm(this.tanHalfFovY, this.aspect);
    if (this.focusId === null) {
      this.jump(star, this.yaw, pitch, dist);
    } else {
      this.startFlight(star, this.liveYaw(), pitch, dist, { hop: false });
    }
  }

  getState(): CameraState | null {
    if (!this.focusId) return null;
    const f = this.flight;
    if (f) {
      // Mid-flight the pose is not expressible as an orbit; report where the camera will settle.
      return {
        focusId: this.focusId,
        distanceKm: f.lnBiasTarget === 0 ? f.dist1 : f.dist1 * Math.exp(f.lnBiasTarget),
        yaw: wrapAngle(f.yaw1 + f.yawBias),
        pitch: clamp(f.pitch1 + f.pitchBias, -PITCH_LIMIT, PITCH_LIMIT),
      };
    }
    return { focusId: this.focusId, distanceKm: this.distKm, yaw: this.yaw, pitch: this.pitch };
  }

  /** Jump to an exact orbit pose. In-range values are stored bit-for-bit. Returns false if the focus is unknown. */
  setState(s: CameraState): boolean {
    const m = this.model;
    if (!m || !m.has(s.focusId)) return false;
    const dist = Number.isFinite(s.distanceKm) ? s.distanceKm : m.defaultDistanceKm(s.focusId);
    this.jump(
      s.focusId,
      Number.isFinite(s.yaw) ? s.yaw : 0,
      Number.isFinite(s.pitch) ? s.pitch : ARRIVAL_PITCH,
      clamp(dist, this.minDist(s.focusId), this.maxDist(s.focusId, false)),
    );
    return true;
  }

  viewInfo(): ViewInfo {
    const m = this.model;
    const id = this.focusId;
    if (!m || !id) return { level: 'system', focusId: null, distanceKm: 0, altitudeKm: 0, transitioning: false };
    const radius = m.radiusOf(id);
    const dist = distance(this.posKm, m.positionOf(id, this.tA));
    const altitude = Math.max(0, dist - radius);
    let level: ViewLevel = 'system';
    if (!m.isStar(id)) {
      if (altitude < radius * SURFACE_LEVEL_ALTITUDE_RADII) level = 'surface';
      else if (dist <= radius * PLANET_LEVEL_LIMIT_RADII) level = 'planet';
    }
    return { level, focusId: id, distanceKm: dist, altitudeKm: altitude, transitioning: this.flight !== null };
  }

  /** Body whose planet `zoomToLevel('planet')` returns to. */
  get lastBody(): BodyId | null {
    return this.lastBodyId;
  }

  /* ------------------------------------------------------------------ player input (applied on the next update) */

  /** Radians of orbit per CSS pixel dragged: the surface under the cursor follows it; capped far away. */
  private radiansPerPixel(): number {
    const m = this.model;
    if (!m || !this.focusId) return Math.PI / this.height;
    const radius = m.radiusOf(this.focusId);
    const altitude = Math.max(this.currentDistKm - radius, radius * 0.02);
    const grab = ((altitude / radius) * 2 * this.tanHalfFovY) / this.height;
    return clamp(grab, 0.15 / this.height, Math.PI / this.height);
  }

  beginDrag(): void {
    this.dragging = true;
    this.yawVel = this.pitchVel = 0;
  }

  /** Drag by `dx`, `dy` CSS pixels (right / down positive): the scene follows the pointer. */
  dragBy(dx: number, dy: number): void {
    const k = this.radiansPerPixel();
    this.pendingYaw -= dx * k;
    this.pendingPitch += dy * k;
  }

  /** Release a drag with the pointer moving at `vx`, `vy` CSS pixels per second. */
  endDrag(vx: number, vy: number): void {
    this.dragging = false;
    const k = this.radiansPerPixel();
    this.yawVel = clamp(-vx * k, -MAX_SPIN, MAX_SPIN);
    this.pitchVel = clamp(vy * k, -MAX_SPIN, MAX_SPIN);
  }

  /** Multiply the distance by e^`logDelta` (positive = away). */
  zoomBy(logDelta: number): void {
    this.pendingZoom += logDelta;
  }

  /* ------------------------------------------------------------------ per-frame update */

  update(dt: number): void {
    const m = this.model;
    if (!m || !this.focusId) return;
    // Consume the input gathered since the previous frame exactly once.
    const input = { yaw: this.pendingYaw, pitch: this.pendingPitch, zoom: this.pendingZoom };
    this.pendingYaw = this.pendingPitch = this.pendingZoom = 0;
    if (this.flight) this.updateFlight(m, this.flight, dt, input);
    else this.updateOrbit(m, dt, input);
    this.keepClear(m);
  }

  /** Decay of the rotation left over from a released drag. */
  private decayInertia(dt: number): void {
    if (this.dragging || (this.yawVel === 0 && this.pitchVel === 0)) return;
    const decay = Math.exp(-dt / INERTIA_TAU);
    this.yawVel = Math.abs(this.yawVel * decay) < 1e-4 ? 0 : this.yawVel * decay;
    this.pitchVel = Math.abs(this.pitchVel * decay) < 1e-4 ? 0 : this.pitchVel * decay;
  }

  private updateOrbit(m: SystemModel, dt: number, input: PendingInput): void {
    const id = this.focusId!;
    // Rotation: direct drag plus decaying inertia. Untouched values stay bit-exact.
    const dYaw = input.yaw + (this.dragging ? 0 : this.yawVel * dt);
    const dPitch = input.pitch + (this.dragging ? 0 : this.pitchVel * dt);
    if (dYaw !== 0) this.yaw = wrapAngle(this.yaw + dYaw);
    if (dPitch !== 0) {
      const p = this.pitch + dPitch;
      this.pitch = clamp(p, -PITCH_LIMIT, PITCH_LIMIT);
      if (p !== this.pitch) this.pitchVel = 0;
    }
    this.decayInertia(dt);

    // Zoom: eased in log space toward the target.
    if (input.zoom !== 0) {
      this.distTargetKm = clamp(this.distTargetKm * Math.exp(input.zoom), this.minDist(id), this.maxDist(id, true));
    }
    if (this.distKm !== this.distTargetKm) {
      const r = Math.log(this.distTargetKm / this.distKm);
      this.distKm = Math.abs(r) < 1e-4 ? this.distTargetKm : this.distKm * Math.exp(r * expStep(dt, ZOOM_TAU));
    }

    // Zooming out past a body's sphere of interest hands the focus to its parent.
    const node = m.body(id);
    if (node) {
      const limit = m.handoverDistanceKm(node);
      if (this.distKm >= limit && this.distTargetKm > limit) {
        this.startHandover(m, node);
        // Evaluate the new flight at its very start: same pivot, same pose, so the hand-over frame is seamless.
        this.updateFlight(m, this.flight!, 0, NO_INPUT);
        return;
      }
    }

    m.positionOf(id, this.pivotKm);
    this.place(this.yaw, this.pitch, this.distKm);
  }

  private updateFlight(m: SystemModel, f: Flight, dt: number, input: PendingInput): void {
    const to = this.focusId!;
    f.elapsed += dt;
    const s = Math.min(1, f.elapsed / f.duration);
    const e = ease(s, f.v0);

    // Player input keeps working during a flight, layered on top of the path.
    f.yawBias += input.yaw + (this.dragging ? 0 : this.yawVel * dt);
    f.pitchBias += input.pitch + (this.dragging ? 0 : this.pitchVel * dt);
    this.decayInertia(dt);
    if (input.zoom !== 0) {
      const lo = Math.log(this.minDist(to) / f.dist1);
      const hi = Math.log(this.maxDist(to, true) / f.dist1);
      f.lnBiasTarget = clamp(f.lnBiasTarget + input.zoom, Math.min(lo, 0), Math.max(hi, 0));
    }
    if (f.lnBias !== f.lnBiasTarget) {
      const r = f.lnBiasTarget - f.lnBias;
      f.lnBias = Math.abs(r) < 1e-4 ? f.lnBiasTarget : f.lnBias + r * expStep(dt, ZOOM_TAU);
    }

    if (s >= 1) {
      // Arrive exactly: the pivot is the body, the distance is the requested one.
      this.flight = null;
      this.yaw = wrapAngle(f.yaw1 + f.yawBias);
      this.pitch = clamp(f.pitch1 + f.pitchBias, -PITCH_LIMIT, PITCH_LIMIT);
      this.distKm = f.lnBias === 0 ? f.dist1 : f.dist1 * Math.exp(f.lnBias);
      this.distTargetKm = f.lnBiasTarget === 0 ? f.dist1 : f.dist1 * Math.exp(f.lnBiasTarget);
      m.positionOf(to, this.pivotKm);
      this.place(this.yaw, this.pitch, this.distKm);
      return;
    }

    const pose = this.flightPose(m, f, e, this.pivotKm);
    const pitch = clamp(pose.pitch + f.pitchBias, -PITCH_LIMIT, PITCH_LIMIT);
    // Keep the bias from winding up against the pole limit.
    f.pitchBias = pitch - pose.pitch;
    this.place(pose.yaw + f.yawBias, pitch, Math.exp(pose.lnDist + f.lnBias));
  }

  /** Pivot (written to `outPivot`) and orbit parameters of a flight at eased progress `e`, without player bias. */
  private flightPose(m: SystemModel, f: Flight, e: number, outPivot: Vec3): { yaw: number; pitch: number; lnDist: number } {
    const x = e * TABLE_N;
    const i = Math.min(TABLE_N - 1, Math.floor(x));
    const t = x - i;
    // Cubic Hermite through the table so the pivot velocity is continuous.
    const t2 = t * t, t3 = t2 * t;
    const u =
      (2 * t3 - 3 * t2 + 1) * f.table[i] + (t3 - 2 * t2 + t) * f.tableSlope[i] +
      (-2 * t3 + 3 * t2) * f.table[i + 1] + (t3 - t2) * f.tableSlope[i + 1];
    const from = m.positionOf(f.fromRef, this.tA);
    const to = m.positionOf(this.focusId!, this.tB);
    outPivot[0] = (from[0] + f.resid[0]) * (1 - u) + to[0] * u;
    outPivot[1] = (from[1] + f.resid[1]) * (1 - u) + to[1] * u;
    outPivot[2] = (from[2] + f.resid[2]) * (1 - u) + to[2] * u;
    return {
      yaw: f.yaw0 + (f.yaw1 - f.yaw0) * e + f.swing * Math.sin(Math.PI * e),
      pitch: f.pitch0 + (f.pitch1 - f.pitch0) * e,
      lnDist: f.ln0 + (f.ln1 - f.ln0) * e + f.hop * 4 * e * (1 - e),
    };
  }

  /** Set position and basis from the pivot and an orbit pose. */
  private place(yaw: number, pitch: number, dist: number): void {
    const dir = orbitDirection(this.tDir, yaw, pitch);
    this.currentDistKm = dist;
    this.posKm[0] = this.pivotKm[0] + dir[0] * dist;
    this.posKm[1] = this.pivotKm[1] + dir[1] * dist;
    this.posKm[2] = this.pivotKm[2] + dir[2] * dist;
    this.forward[0] = -dir[0]; this.forward[1] = -dir[1]; this.forward[2] = -dir[2];
    this.updateBasis();
  }

  private updateBasis(): void {
    const f = this.forward;
    // right = forward × north; never degenerate because pitch stops short of the poles.
    const rx = -f[2], rz = f[0];
    const rl = Math.hypot(rx, rz) || 1;
    this.right[0] = rx / rl; this.right[1] = 0; this.right[2] = rz / rl;
    cross(this.up, this.right, f);
  }

  /**
   * Safety net: the camera never ends up inside a body. Flights are planned around obstacles, but
   * bodies move and a moon can drift through a parked camera.
   */
  private keepClear(m: SystemModel): void {
    let pushed = false;
    const push = (centre: Vec3, radius: number): void => {
      const dx = this.posKm[0] - centre[0], dy = this.posKm[1] - centre[1], dz = this.posKm[2] - centre[2];
      const d = Math.hypot(dx, dy, dz);
      const safe = radius * 1.05;
      if (d >= safe) return;
      const k = d > 1e-9 ? safe / d : 0;
      if (k === 0) {
        this.posKm[0] = centre[0]; this.posKm[1] = centre[1] + safe; this.posKm[2] = centre[2];
      } else {
        this.posKm[0] = centre[0] + dx * k; this.posKm[1] = centre[1] + dy * k; this.posKm[2] = centre[2] + dz * k;
      }
      pushed = true;
    };
    push(ORIGIN, m.star.radiusKm);
    for (const n of m.bodies) push(n.posKm, n.desc.radiusKm);
    if (pushed) {
      const look = sub(this.tC, this.pivotKm, this.posKm);
      const l = length(look);
      if (l > 1e-6) {
        normalize(this.forward, look);
        // Keep clear of the poles of the up vector.
        if (Math.abs(this.forward[1]) > 0.9995) {
          this.forward[0] += 0.03;
          normalize(this.forward, this.forward);
        }
        this.updateBasis();
        this.currentDistKm = l;
      }
    }
  }

  /* ------------------------------------------------------------------ transitions */

  private jump(id: BodyId, yaw: number, pitch: number, dist: number): void {
    const m = this.model!;
    this.flight = null;
    this.setFocus(id);
    this.yaw = yaw;
    this.pitch = clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.distKm = this.distTargetKm = dist;
    this.yawVel = this.pitchVel = 0;
    m.positionOf(id, this.pivotKm);
    this.place(this.yaw, this.pitch, this.distKm);
  }

  private setFocus(id: BodyId): void {
    this.focusId = id;
    if (this.model && !this.model.isStar(id)) this.lastBodyId = id;
  }

  /** Yaw as currently rendered (flight or orbit). */
  private liveYaw(): number {
    return this.livePose().yaw;
  }

  private livePose(): { yaw: number; pitch: number; lnDist: number } {
    const f = this.flight;
    const m = this.model;
    if (f && m) {
      const e = ease(Math.min(1, f.elapsed / f.duration), f.v0);
      const p = this.flightPose(m, f, e, this.tC);
      return { yaw: p.yaw + f.yawBias, pitch: clamp(p.pitch + f.pitchBias, -PITCH_LIMIT, PITCH_LIMIT), lnDist: p.lnDist + f.lnBias };
    }
    return { yaw: this.yaw, pitch: this.pitch, lnDist: Math.log(this.distKm) };
  }

  /**
   * A lit three-quarter view: the camera stands 50° to the side of the star direction and a little
   * above the ecliptic, so about four fifths of the disc is lit and the terminator is in frame.
   * `nearYaw` picks the side that needs the smaller swing.
   */
  private arrivalView(id: BodyId, nearYaw: number | null): { yaw: number; pitch: number } {
    const m = this.model!;
    if (m.isStar(id)) return { yaw: nearYaw ?? this.yaw, pitch: ARRIVAL_PITCH_STAR };
    const p = m.positionOf(id, this.tA);
    // Direction from the body to the star is −p; yaw is measured from +X toward −Z.
    const sunYaw = Math.atan2(p[2], -p[0]);
    const a = sunYaw + ARRIVAL_SUN_AZIMUTH;
    const b = sunYaw - ARRIVAL_SUN_AZIMUTH;
    if (nearYaw === null) return { yaw: wrapAngle(a), pitch: ARRIVAL_PITCH };
    const da = Math.abs(wrapAngle(a - nearYaw));
    const db = Math.abs(wrapAngle(b - nearYaw));
    return { yaw: wrapAngle(da <= db ? a : b), pitch: ARRIVAL_PITCH };
  }

  private defaultPlanet(): BodyNode | null {
    const m = this.model!;
    const planets = m.bodies.filter((n) => !n.parent);
    return planets.find((n) => n.desc.class === 'terran') ?? planets[0] ?? null;
  }

  private startHandover(m: SystemModel, child: BodyNode): void {
    const parentId = child.parent ? child.parent.desc.id : m.star.id;
    let dist = Math.max(HANDOVER_ORBIT_FRAMING * child.apoapsisKm, this.distKm * 1.5);
    dist = clamp(dist, this.minDist(parentId), this.maxDist(parentId, false) * 0.8);
    const pitch = (this.pitch < 0 ? -1 : 1) * Math.max(Math.abs(this.pitch), HANDOVER_MIN_PITCH);
    // Carry the zoom speed the player already has into the pull-back, so the motion does not hesitate.
    const zoomSpeed = Math.max(0, Math.log(this.distTargetKm / this.distKm) / ZOOM_TAU);
    this.startFlight(parentId, this.yaw, pitch, dist, { hop: false, zoomSpeed });
  }

  private startFlight(
    to: BodyId,
    yaw1: number,
    pitch1: number,
    dist1: number,
    opts: { hop: boolean; zoomSpeed?: number },
  ): void {
    const m = this.model!;
    const pose = this.livePose();
    const pivot = this.tC;

    // Where does the pivot path start? Normally at the focused body; mid-flight, at whichever end is nearer.
    let fromRef = this.focusId!;
    const prev = this.flight;
    if (prev) {
      const e = ease(Math.min(1, prev.elapsed / prev.duration), prev.v0);
      this.flightPose(m, prev, e, pivot);
      const dTo = distance(pivot, m.positionOf(this.focusId!, this.tA));
      const dFrom = distance(pivot, m.positionOf(prev.fromRef, this.tA));
      if (dFrom < dTo) fromRef = prev.fromRef;
    } else {
      m.positionOf(this.focusId!, pivot);
    }
    const resid = sub(vec3(), pivot, m.positionOf(fromRef, this.tA));
    const travel = distance(pivot, m.positionOf(to, this.tA));

    const ln0 = pose.lnDist;
    const ln1 = Math.log(dist1);
    const yaw0 = pose.yaw;
    const yawEnd = yaw0 + wrapAngle(yaw1 - yaw0); // shortest way round

    // Pull back at mid-flight until origin and destination both fit the view, then push in.
    let hop = 0;
    if (opts.hop && travel > 0) {
      const lnOverview = Math.log(FLIGHT_OVERVIEW * travel);
      if (lnOverview > Math.max(ln0, ln1)) {
        const k = lnOverview - (ln0 + ln1) / 2;
        const d = ln1 - ln0;
        hop = (k + Math.sqrt(Math.max(0, k * k - (d * d) / 4))) / 2;
      }
    }

    // Duration follows how much zooming the path contains (1.2 – 3 s).
    const lnMid = (ln0 + ln1) / 2 + hop;
    const zoomPath = hop > 0 ? Math.abs(lnMid - ln0) + Math.abs(lnMid - ln1) : Math.abs(ln1 - ln0);
    const sameBody = travel === 0;
    const turn = Math.abs(yawEnd - yaw0) + Math.abs(pitch1 - pose.pitch);
    const duration = sameBody
      ? clamp(0.55 + 0.3 * zoomPath + 0.35 * turn, 0.6, 2.4)
      : clamp(1.2 + 0.22 * zoomPath, 1.2, 3);

    const span = ln1 - ln0;
    const v0 = opts.zoomSpeed && span > 1e-6 ? clamp((opts.zoomSpeed * duration) / span, 0, 2.5) : 0;

    const f: Flight = {
      elapsed: 0, duration, v0, fromRef, resid,
      yaw0, yaw1: yawEnd, pitch0: pose.pitch, pitch1: clamp(pitch1, -PITCH_LIMIT, PITCH_LIMIT),
      ln0, ln1, dist1, hop, swing: 0,
      table: new Float64Array(TABLE_N + 1), tableSlope: new Float64Array(TABLE_N + 1),
      yawBias: 0, pitchBias: 0, lnBias: 0, lnBiasTarget: 0,
    };
    // Pivot progress ∝ ∫ distance: it travels fast while the camera is far and creeps while it is close.
    let total = 0;
    let prevD = Math.exp(f.ln0);
    f.tableSlope[0] = prevD;
    for (let i = 1; i <= TABLE_N; i++) {
      const e = i / TABLE_N;
      const d = Math.exp(f.ln0 + span * e + hop * 4 * e * (1 - e));
      total += (prevD + d) * 0.5;
      f.table[i] = total;
      f.tableSlope[i] = d;
      prevD = d;
    }
    for (let i = 0; i <= TABLE_N; i++) {
      f.table[i] /= total;
      f.tableSlope[i] /= total; // already per table step: d(u)/d(step) = D / Σ
    }

    this.setFocus(to);
    this.flight = f;
    if (!sameBody) f.swing = this.planSwing(m, f);
  }

  /**
   * Check the planned camera path against the bodies it could run into (bodies are treated as
   * standing still for the couple of seconds a flight takes) and pick a sideways swing that clears them.
   */
  private planSwing(m: SystemModel, f: Flight): number {
    const obstacles: { p: Vec3; r: number }[] = [{ p: ORIGIN, r: m.star.radiusKm }];
    for (const n of m.bodies) obstacles.push({ p: n.posKm, r: n.desc.radiusKm });
    const cam = vec3();
    const pivot = vec3();
    const dir = vec3();
    /** Smallest distance to any body, in that body's radii, at eased progress `e`. */
    const clearanceAt = (e: number): number => {
      const pose = this.flightPose(m, f, e, pivot);
      orbitDirection(dir, pose.yaw, pose.pitch);
      const d = Math.exp(pose.lnDist);
      cam[0] = pivot[0] + dir[0] * d; cam[1] = pivot[1] + dir[1] * d; cam[2] = pivot[2] + dir[2] * d;
      let worst = Infinity;
      for (const o of obstacles) worst = Math.min(worst, distance(cam, o.p) / o.r);
      return worst;
    };
    const SAMPLES = 48;
    const clearance = (swing: number): number => {
      f.swing = swing;
      let worst = Infinity;
      for (let i = 1; i < SAMPLES; i++) worst = Math.min(worst, clearanceAt(i / SAMPLES));
      return worst;
    };
    // The ends of the path are given (and may legitimately be low); the middle must not come closer than them.
    const needed = Math.max(1.02, Math.min(1.5, 0.95 * Math.min(clearanceAt(0), clearanceAt(1))));
    let best = 0;
    let bestClear = clearance(0);
    if (bestClear >= needed) return 0;
    for (const swing of [0.5, -0.5, 1.0, -1.0]) {
      const c = clearance(swing);
      if (c >= needed) return swing;
      if (c > bestClear) { bestClear = c; best = swing; }
    }
    return best;
  }
}
