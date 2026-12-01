/**
 * Phase 7: the galaxy-map camera. Orbits a target point (ly, relative to Sol, galactic frame, +Y = north) at a
 * distance from ~0.5 ly to the whole Milky Way; drag rotates (with inertia), wheel / pinch zooms in log space, and
 * `flyTo` eases target and distance together. The system camera (CameraRig) is untouched while this one is in use.
 */
import * as THREE from 'three';
import { clamp, expStep, wrapAngle } from './vec';

export const GALAXY_MIN_DIST_LY = 0.4;
export const GALAXY_MAX_DIST_LY = 180_000;
const PITCH_LIMIT = 1.52;
const ZOOM_TAU = 0.12;
const INERTIA_TAU = 0.35;
const MAX_SPIN = 4;

/** Radius of the region to frame → camera distance (the region fills about the shorter half of the view). */
export function distanceForRadius(radiusLy: number, fovY: number): number {
  return clamp(radiusLy / Math.tan(fovY / 2), GALAXY_MIN_DIST_LY, GALAXY_MAX_DIST_LY);
}

interface Flight {
  from: THREE.Vector3;
  to: THREE.Vector3;
  lnD0: number;
  lnD1: number;
  elapsed: number;
  duration: number;
}

export class GalaxyCamera {
  readonly target = new THREE.Vector3();
  /** Camera position relative to Sol, ly. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly right = new THREE.Vector3(1, 0, 0);
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly forward = new THREE.Vector3(0, 0, -1);
  dist = 30;
  yaw = 0.5;
  pitch = 0.55;
  height = 1;

  private distTarget = 30;
  private pendingYaw = 0;
  private pendingPitch = 0;
  private pendingZoom = 0;
  private yawVel = 0;
  private pitchVel = 0;
  private dragging = false;
  private flight: Flight | null = null;
  private readonly m = new THREE.Matrix4();

  get transitioning(): boolean {
    return this.flight !== null;
  }

  setViewport(height: number): void {
    this.height = Math.max(1, height);
  }

  jumpTo(target: THREE.Vector3, dist: number): void {
    this.flight = null;
    this.target.copy(target);
    this.dist = this.distTarget = clamp(dist, GALAXY_MIN_DIST_LY, GALAXY_MAX_DIST_LY);
    this.place();
  }

  flyTo(target: THREE.Vector3, dist: number): void {
    const d = clamp(dist, GALAXY_MIN_DIST_LY, GALAXY_MAX_DIST_LY);
    const hop = this.target.distanceTo(target);
    // Long hops pull out on the way (a gentle arc in log distance) and take a little longer.
    const duration = clamp(1.0 + 0.25 * Math.log10(1 + hop / Math.max(this.dist, 1e-3)), 1.0, 2.2);
    this.flight = { from: this.target.clone(), to: target.clone(), lnD0: Math.log(this.dist), lnD1: Math.log(d), elapsed: 0, duration };
    this.distTarget = d;
  }

  /* ---- input (same interface as CameraRig for Controls) */
  beginDrag(): void {
    this.dragging = true;
    this.yawVel = this.pitchVel = 0;
  }

  dragBy(dx: number, dy: number): void {
    const k = Math.PI / this.height;
    this.pendingYaw -= dx * k;
    this.pendingPitch += dy * k;
  }

  endDrag(vx: number, vy: number): void {
    this.dragging = false;
    const k = Math.PI / this.height;
    this.yawVel = clamp(-vx * k, -MAX_SPIN, MAX_SPIN);
    this.pitchVel = clamp(vy * k, -MAX_SPIN, MAX_SPIN);
  }

  zoomBy(logDelta: number): void {
    this.pendingZoom += logDelta;
  }

  update(dt: number): void {
    const dYaw = this.pendingYaw + (this.dragging ? 0 : this.yawVel * dt);
    const dPitch = this.pendingPitch + (this.dragging ? 0 : this.pitchVel * dt);
    const zoom = this.pendingZoom;
    this.pendingYaw = this.pendingPitch = this.pendingZoom = 0;
    if (dYaw !== 0) this.yaw = wrapAngle(this.yaw + dYaw);
    if (dPitch !== 0) this.pitch = clamp(this.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT);
    if (!this.dragging && (this.yawVel !== 0 || this.pitchVel !== 0)) {
      const decay = Math.exp(-dt / INERTIA_TAU);
      this.yawVel = Math.abs(this.yawVel * decay) < 1e-4 ? 0 : this.yawVel * decay;
      this.pitchVel = Math.abs(this.pitchVel * decay) < 1e-4 ? 0 : this.pitchVel * decay;
    }

    const f = this.flight;
    if (f) {
      f.elapsed += dt;
      const s = Math.min(1, f.elapsed / f.duration);
      const e = s * s * (3 - 2 * s);
      this.target.copy(f.from).lerp(f.to, e);
      const lift = Math.log(1 + f.from.distanceTo(f.to) / Math.exp(Math.max(f.lnD0, f.lnD1))) * 0.8;
      let ln = f.lnD0 + (f.lnD1 - f.lnD0) * e + lift * Math.sin(Math.PI * e);
      if (zoom !== 0) f.lnD1 = clamp(f.lnD1 + zoom, Math.log(GALAXY_MIN_DIST_LY), Math.log(GALAXY_MAX_DIST_LY));
      ln = clamp(ln, Math.log(GALAXY_MIN_DIST_LY), Math.log(GALAXY_MAX_DIST_LY));
      this.dist = Math.exp(ln);
      if (s >= 1) {
        this.flight = null;
        this.target.copy(f.to);
        this.dist = this.distTarget = Math.exp(f.lnD1);
      }
    } else {
      if (zoom !== 0) this.distTarget = clamp(this.distTarget * Math.exp(zoom), GALAXY_MIN_DIST_LY, GALAXY_MAX_DIST_LY);
      if (this.dist !== this.distTarget) {
        const r = Math.log(this.distTarget / this.dist);
        this.dist = Math.abs(r) < 1e-4 ? this.distTarget : this.dist * Math.exp(r * expStep(dt, ZOOM_TAU));
      }
    }
    this.place();
  }

  private place(): void {
    const cp = Math.cos(this.pitch);
    const dir = this.forward.set(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw));
    this.position.copy(this.target).addScaledVector(dir, this.dist);
    // dir points from the target to the camera; the camera looks down −dir.
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.up.crossVectors(dir, this.right).normalize();
    this.m.makeBasis(this.right, this.up, dir);
    this.quaternion.setFromRotationMatrix(this.m);
    this.forward.copy(dir).negate();
  }
}
