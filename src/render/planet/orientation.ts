/**
 * Body-fixed frame -> parent (non-rotating, ecliptic-aligned) frame.
 *
 * This is the one place that defines how a planet view is oriented, so anything that needs to map
 * a latitude / longitude to a direction in the engine's space (camera targets, markers, picking)
 * can use the same rotation the renderer uses:
 *
 *   dirParent = bodyRotation(body, spin) * latLonToDir(lat, lon)        (core/geo.ts)
 */
import * as THREE from 'three';
import type { BodyDescriptor } from '@/sim/types';
import { axisDirection } from '@/core/geo';

const Y = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();
const qSpin = new THREE.Quaternion();

/** Rotation taking the body's +Y (north pole) to its tilted spin axis. Independent of time. */
export function bodyTilt(body: BodyDescriptor, out: THREE.Quaternion = new THREE.Quaternion()): THREE.Quaternion {
  const a = axisDirection(body.rotation.axialTiltDeg, body.rotation.axisAzimuthDeg);
  axis.set(a[0], a[1], a[2]).normalize();
  return out.setFromUnitVectors(Y, axis);
}

/** Full body-fixed -> parent rotation for a spin angle (radians, PlanetFrame.rotation). */
export function bodyRotation(body: BodyDescriptor, spin: number, out: THREE.Quaternion = new THREE.Quaternion()): THREE.Quaternion {
  bodyTilt(body, out);
  qSpin.setFromAxisAngle(Y, spin);
  return out.multiply(qSpin);
}
