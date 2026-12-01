/**
 * Keplerian ephemeris shared by the simulation (travel distances) and the renderer (body placement).
 *
 * Frame: ecliptic = XZ plane, +Y = ecliptic north, right-handed. Orbits run counter-clockwise
 * seen from +Y. Distances in kilometres, time in years. Pure functions, float64.
 */
import type { BodyDescriptor, BodyId, OrbitElements, SystemDescriptor, Years } from '@/sim/types';
import type { Vec3 } from './geo';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export const KM_PER_AU = 149_597_870.7;
export const KM_PER_LY = 9.460_730_472_580_8e12;

/** Solve Kepler's equation E − e·sin E = M for the eccentric anomaly. */
export function eccentricAnomaly(meanAnomaly: number, e: number): number {
  let M = meanAnomaly % TAU;
  if (M > Math.PI) M -= TAU;
  if (M < -Math.PI) M += TAU;
  let E = e < 0.8 ? M : Math.PI * Math.sign(M || 1);
  for (let i = 0; i < 8; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-10) break;
  }
  return E;
}

/** Position relative to the parent body at time t (years), in km. */
export function orbitPosition(o: OrbitElements, tYears: Years, out: Vec3 = [0, 0, 0]): Vec3 {
  const M = o.meanAnomalyDeg * DEG + (o.periodYears > 0 ? (TAU * tYears) / o.periodYears : 0);
  const e = o.eccentricity;
  const E = eccentricAnomaly(M, e);
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  const r = o.semiMajorAxisKm * (1 - e * Math.cos(E));
  const u = o.argPeriapsisDeg * DEG + nu;
  const i = o.inclinationDeg * DEG;
  const O = o.ascendingNodeDeg * DEG;
  const cu = Math.cos(u), su = Math.sin(u), ci = Math.cos(i), si = Math.sin(i), cO = Math.cos(O), sO = Math.sin(O);
  // Classical orbital frame (z = ecliptic north) …
  const x = r * (cO * cu - sO * su * ci);
  const y = r * (sO * cu + cO * su * ci);
  const z = r * (su * si);
  // … mapped to the engine frame (Y up).
  out[0] = x;
  out[1] = z;
  out[2] = -y;
  return out;
}

/** Sample the orbit path (relative to the parent) as `segments + 1` points, km. */
export function orbitPath(o: OrbitElements, segments = 256): Float64Array {
  const pts = new Float64Array((segments + 1) * 3);
  const tmp: Vec3 = [0, 0, 0];
  // Sample uniformly in mean anomaly offset so the curve closes exactly.
  for (let s = 0; s <= segments; s++) {
    const t = (s / segments) * o.periodYears;
    orbitPosition({ ...o, meanAnomalyDeg: 0 }, t, tmp);
    pts[s * 3] = tmp[0];
    pts[s * 3 + 1] = tmp[1];
    pts[s * 3 + 2] = tmp[2];
  }
  return pts;
}

/**
 * Fraction 0..1 along `orbitPath` (which starts at periapsis and is uniform in time)
 * where the body is at time t.
 */
export function orbitProgress(o: OrbitElements, tYears: Years): number {
  const f = o.meanAnomalyDeg / 360 + (o.periodYears > 0 ? tYears / o.periodYears : 0);
  return f - Math.floor(f);
}

export function findBody(system: SystemDescriptor, id: BodyId): BodyDescriptor | null {
  for (const b of system.bodies) if (b.id === id) return b;
  return null;
}

/** Position of a body (or the star) relative to the system's star at time t, km. */
export function systemPosition(system: SystemDescriptor, id: BodyId, tYears: Years, out: Vec3 = [0, 0, 0]): Vec3 {
  out[0] = 0; out[1] = 0; out[2] = 0;
  const tmp: Vec3 = [0, 0, 0];
  let cur: BodyDescriptor | null = id === system.star.id ? null : findBody(system, id);
  let guard = 0;
  while (cur && guard++ < 8) {
    orbitPosition(cur.orbit, tYears, tmp);
    out[0] += tmp[0]; out[1] += tmp[1]; out[2] += tmp[2];
    cur = cur.parentId === system.star.id ? null : findBody(system, cur.parentId);
  }
  return out;
}

/** Rotation angle (radians) of a body about its spin axis after `tHours` of visual time. */
export function rotationAngle(periodHours: number, tHours: number): number {
  if (!periodHours) return 0;
  return (TAU * tHours) / periodHours;
}

/* ---- Phase 6: transfers (shared by the sim's mission planner and the renderer's craft arcs) ---- */

/** Earth's mass in solar masses (for transfers around the home planet). */
export const EARTH_MASS_SOLAR = 3.003_489e-6;

/** Orbital period (years) of an orbit with semi-major axis `aKm` around a body of `centralMassSolar` (Kepler III). */
export function keplerPeriodYears(aKm: number, centralMassSolar: number): number {
  const aAu = aKm / KM_PER_AU;
  return Math.sqrt((aAu * aAu * aAu) / Math.max(centralMassSolar, 1e-12));
}

/** Hohmann transfer time (years, half the transfer ellipse) between circular orbits of radii r1, r2 (km). */
export function hohmannYears(r1Km: number, r2Km: number, centralMassSolar: number): number {
  return 0.5 * keplerPeriodYears((r1Km + r2Km) / 2, centralMassSolar);
}

/** Synodic period (years) of two orbits with periods p1, p2 (years); Infinity for equal periods. */
export function synodicYears(p1: number, p2: number): number {
  const d = Math.abs(1 / p1 - 1 / p2);
  return d > 0 ? 1 / d : Infinity;
}

/**
 * Phase angle (radians, target ahead of origin, in (−π, π]) at departure for a Hohmann transfer
 * r1 → r2: the target must arrive where the craft does after sweeping π.
 */
export function hohmannPhaseRad(r1Km: number, r2Km: number): number {
  const p = Math.PI * (1 - Math.pow((r1Km + r2Km) / (2 * r2Km), 1.5));
  let a = p % TAU;
  if (a > Math.PI) a -= TAU;
  if (a <= -Math.PI) a += TAU;
  return a;
}

/**
 * Position along a coplanar transfer ellipse (km, relative to the central body, engine frame, in the
 * ecliptic plane) at `fraction` 0..1 of the flight time (Kepler-timed, so it moves fast near periapsis).
 * The craft departs at radius r1 in ecliptic longitude `departLonRad` (measured like atan2(−z, x)) and
 * arrives at r2 after sweeping π (outward: periapsis → apoapsis; inward: the reverse). Counter-clockwise from +Y.
 */
export function transferArcPosition(r1Km: number, r2Km: number, departLonRad: number, fraction: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const f = Math.min(1, Math.max(0, fraction));
  const outward = r2Km >= r1Km;
  const rp = Math.min(r1Km, r2Km), ra = Math.max(r1Km, r2Km);
  const a = (rp + ra) / 2;
  const e = (ra - rp) / (ra + rp);
  // Mean anomaly from periapsis: outward 0 → π, inward π → 2π.
  const M = (outward ? 0 : Math.PI) + Math.PI * f;
  const E = eccentricAnomaly(M, e);
  let nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  if (nu < 0) nu += TAU;
  const r = a * (1 - e * Math.cos(E));
  // Periapsis longitude: the departure point is periapsis (outward) or apoapsis (inward).
  const periLon = outward ? departLonRad : departLonRad - Math.PI;
  const lon = periLon + nu;
  out[0] = r * Math.cos(lon);
  out[1] = 0;
  out[2] = -r * Math.sin(lon);
  return out;
}
