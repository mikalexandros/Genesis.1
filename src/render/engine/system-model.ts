/**
 * Static structure of the displayed star system plus its ephemeris at the current visual time.
 * Pure float64 data, no three.js: the camera, the scene manager, labels and picking all read it.
 */
import { KM_PER_AU, orbitPath, orbitPosition } from '@/core/orbits';
import type { BodyDescriptor, BodyId, StarDescriptor, SystemDescriptor } from '@/sim/types';
import { type Vec3, vec3 } from './vec';

export const HOURS_PER_YEAR = 8765.8128;

/** Camera distance limits and canonical distances, in body radii. */
export const MIN_DISTANCE_RADII = 1.2; // hero textures do not hold closer in Phase 1
export const MIN_DISTANCE_RADII_STAR = 1.5;
export const PLANET_LEVEL_RADII = 3;
export const STAR_CLOSEUP_RADII = 5;
/** `ViewInfo.level` is 'planet' while within this many radii of a body. */
export const PLANET_LEVEL_LIMIT_RADII = 80;
export const SURFACE_LEVEL_ALTITUDE_RADII = 0.15;

const ORBIT_SAMPLES = 64;

export interface BodyNode {
  readonly desc: BodyDescriptor;
  readonly index: number;
  /** null when the body orbits the star directly. */
  readonly parent: BodyNode | null;
  readonly moons: BodyNode[];
  /** Radius enclosing everything its view may draw (rings, atmosphere), km. */
  readonly boundRadiusKm: number;
  /** Rotation period equals the orbital period: the body keeps one face toward its parent. */
  readonly tidallyLocked: boolean;
  readonly apoapsisKm: number;
  readonly periapsisKm: number;
  /** Coarse closed polyline of the orbit relative to the parent (km), for distance queries. */
  readonly orbitSamples: Float64Array;
  /** Position relative to the star at the current visual time (km). */
  readonly posKm: Vec3;
}

function isTidallyLocked(b: BodyDescriptor): boolean {
  const orbitHours = b.orbit.periodYears * HOURS_PER_YEAR;
  if (!(orbitHours > 0) || !b.rotation.periodHours) return false;
  return Math.abs(b.rotation.periodHours - orbitHours) < orbitHours * 0.02;
}

export class SystemModel {
  readonly system: SystemDescriptor;
  readonly star: StarDescriptor;
  /** Same order as `system.bodies`. */
  readonly bodies: BodyNode[] = [];
  /** Parents before children. */
  private readonly updateOrder: BodyNode[] = [];
  private readonly byId = new Map<BodyId, BodyNode>();
  /** Largest apoapsis among the bodies orbiting the star (km). */
  readonly outerOrbitKm: number;
  /** Shortest orbital period among the bodies orbiting the star (years). */
  readonly innermostPeriodYears: number;
  private readonly tmp = vec3();

  constructor(system: SystemDescriptor) {
    this.system = system;
    this.star = system.star;

    const descById = new Map<BodyId, BodyDescriptor>();
    for (const b of system.bodies) descById.set(b.id, b);

    // Build parents first so every node can reference its parent node.
    const build = (desc: BodyDescriptor, depth: number): BodyNode => {
      const existing = this.byId.get(desc.id);
      if (existing) return existing;
      const parentDesc = desc.parentId !== system.star.id && depth < 8 ? descById.get(desc.parentId) : undefined;
      const parent = parentDesc && parentDesc !== desc ? build(parentDesc, depth + 1) : null;
      const node: BodyNode = {
        desc,
        index: system.bodies.indexOf(desc),
        parent,
        moons: [],
        boundRadiusKm: Math.max(desc.radiusKm * 1.03, desc.rings ? desc.rings.outerRadiusKm : 0),
        tidallyLocked: isTidallyLocked(desc),
        apoapsisKm: desc.orbit.semiMajorAxisKm * (1 + desc.orbit.eccentricity),
        periapsisKm: desc.orbit.semiMajorAxisKm * (1 - desc.orbit.eccentricity),
        orbitSamples: orbitPath(desc.orbit, ORBIT_SAMPLES),
        posKm: vec3(),
      };
      this.byId.set(desc.id, node);
      this.updateOrder.push(node);
      if (parent) parent.moons.push(node);
      return node;
    };
    for (const b of system.bodies) build(b, 0);
    this.bodies = system.bodies.map((b) => this.byId.get(b.id)!);

    let outer = 0;
    let innerPeriod = Infinity;
    for (const n of this.bodies) {
      if (n.parent) continue;
      outer = Math.max(outer, n.apoapsisKm);
      if (n.desc.orbit.periodYears > 0) innerPeriod = Math.min(innerPeriod, n.desc.orbit.periodYears);
    }
    this.outerOrbitKm = outer > 0 ? outer : system.star.radiusKm * 200;
    this.innermostPeriodYears = Number.isFinite(innerPeriod) ? innerPeriod : 1;
    this.update(0);
  }

  /** Recompute every body's position for visual time `tYears`. */
  update(tYears: number): void {
    const tmp = this.tmp;
    for (const n of this.updateOrder) {
      orbitPosition(n.desc.orbit, tYears, tmp);
      const p = n.parent ? n.parent.posKm : null;
      n.posKm[0] = tmp[0] + (p ? p[0] : 0);
      n.posKm[1] = tmp[1] + (p ? p[1] : 0);
      n.posKm[2] = tmp[2] + (p ? p[2] : 0);
    }
  }

  body(id: BodyId | null | undefined): BodyNode | null {
    return id ? this.byId.get(id) ?? null : null;
  }

  isStar(id: BodyId | null | undefined): boolean {
    return id === this.star.id;
  }

  /** True for the star and every body of this system. */
  has(id: BodyId | null | undefined): boolean {
    return this.isStar(id) || this.body(id) !== null;
  }

  /** Position relative to the star (km); the star itself is the origin. */
  positionOf(id: BodyId, out: Vec3): Vec3 {
    const n = this.byId.get(id);
    if (n) {
      out[0] = n.posKm[0]; out[1] = n.posKm[1]; out[2] = n.posKm[2];
    } else {
      out[0] = 0; out[1] = 0; out[2] = 0;
    }
    return out;
  }

  radiusOf(id: BodyId): number {
    return this.byId.get(id)?.desc.radiusKm ?? this.star.radiusKm;
  }

  /** Star for planets, planet for moons; null for the star itself. */
  parentIdOf(id: BodyId): BodyId | null {
    const n = this.byId.get(id);
    if (!n) return null;
    return n.parent ? n.parent.desc.id : this.star.id;
  }

  minDistanceKm(id: BodyId): number {
    return this.isStar(id) ? this.star.radiusKm * MIN_DISTANCE_RADII_STAR : this.radiusOf(id) * MIN_DISTANCE_RADII;
  }

  /** Canonical close-up distance: about three radii, pulled back for ringed bodies so the rings fit. */
  defaultDistanceKm(id: BodyId): number {
    if (this.isStar(id)) return this.star.radiusKm * STAR_CLOSEUP_RADII;
    const n = this.byId.get(id);
    const radius = n ? n.desc.radiusKm : this.star.radiusKm;
    const rings = n?.desc.rings ? n.desc.rings.outerRadiusKm * 0.75 : 0;
    return Math.max(radius, rings) * PLANET_LEVEL_RADII;
  }

  /**
   * Distance at which zooming out of a body hands the focus to its parent: far enough to take in
   * the body's own moon system, yet small against the body's own orbit.
   */
  handoverDistanceKm(n: BodyNode): number {
    let outerMoon = 0;
    for (const m of n.moons) outerMoon = Math.max(outerMoon, m.apoapsisKm);
    const wanted = Math.max(250 * n.desc.radiusKm, 3.2 * outerMoon);
    const cap = n.parent ? 0.5 * n.periapsisKm : 0.25 * n.periapsisKm;
    return Math.max(Math.min(wanted, cap), n.desc.radiusKm * 20);
  }

  /** Distance from the star that frames the outermost orbit seen from `pitch` above the ecliptic. */
  systemFramingKm(tanHalfFovY: number, aspect: number, pitch: number): number {
    const margin = 0.9;
    const vertical = Math.cos(pitch) + Math.sin(Math.abs(pitch)) / (tanHalfFovY * margin);
    const horizontal = 1 / (tanHalfFovY * aspect * margin);
    return this.outerOrbitKm * Math.max(vertical, horizontal);
  }

  /** Farthest the camera may pull back from the star. */
  maxSystemDistanceKm(tanHalfFovY: number, aspect: number): number {
    return Math.max(6 * this.outerOrbitKm, 1.5 * this.systemFramingKm(tanHalfFovY, aspect, 0.61));
  }

  /** Relative irradiance at heliocentric distance `distKm` (Earth at 1 AU from the Sun = 1). */
  irradiance(distKm: number): number {
    const au = Math.max(distKm, this.star.radiusKm) / KM_PER_AU;
    return this.star.luminositySolar / (au * au);
  }

  /** Shortest distance (km) from point `p` (relative to the orbit's parent) to the body's orbit path. */
  distanceToOrbit(n: BodyNode, p: Vec3): number {
    const s = n.orbitSamples;
    const count = s.length / 3 - 1;
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      const ax = s[i * 3], ay = s[i * 3 + 1], az = s[i * 3 + 2];
      const bx = s[i * 3 + 3] - ax, by = s[i * 3 + 4] - ay, bz = s[i * 3 + 5] - az;
      const px = p[0] - ax, py = p[1] - ay, pz = p[2] - az;
      const len2 = bx * bx + by * by + bz * bz;
      let t = len2 > 0 ? (px * bx + py * by + pz * bz) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }
}
