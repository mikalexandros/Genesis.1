/**
 * Interstellar drives (Phase 7, pure): the civilization's drive tier, its bases (Sol and colonies in other systems) and
 * ship legs between stars. travel = distance / speedC + 2 × accelYears (no relativity; never faster than light).
 * Interstellar PROBES keep the Phase 6 stat 'probeSpeedC'; crewed ships (survey, colony) use the drive tier.
 */
import type { CivState, DriveTierDef, GameState, SystemId } from '../types';
import * as galaxyData from '../data/galaxy';
import { galaxyDistance } from './catalog';
import { systemDistanceLy } from '../planetary/knowledge';

const { DRIVE_TIERS } = galaxyData;

const TIER_CACHE = new WeakMap<CivState, { n: number; tier: DriveTierDef }>();

/** The best tier whose technologies are all researched ('none' before any). */
export function driveTierOf(civ: CivState | null | undefined): DriveTierDef {
  if (!civ) return DRIVE_TIERS[0];
  const done = civ.research.completed;
  const hit = TIER_CACHE.get(civ);
  if (hit && hit.n === done.length) return hit.tier;
  let tier = DRIVE_TIERS[0];
  for (const t of DRIVE_TIERS) if (t.requires.every((id) => done.includes(id))) tier = t;
  TIER_CACHE.set(civ, { n: done.length, tier });
  return tier;
}

/** Travel years of a ship of `tier` over `d` light-years (Infinity without a drive). */
export function shipYears(tier: DriveTierDef, d: number): number {
  return tier.speedC > 0 ? d / tier.speedC + 2 * tier.accelYears : Infinity;
}

/** The civilization's bases: its home system first, then every system (other than home) with an active colony of it. */
export function playerBases(state: GameState, civId: string): SystemId[] {
  const civ = state.civs[civId];
  const home = civ ? civ.homeBodyId.split(':')[0] : state.player.homeSystemId;
  const out = [home];
  for (const s of state.space.settlements) {
    if (s.civId !== civId || s.status !== 'active' || s.kind !== 'colony') continue;
    const sys = s.bodyId.split(':')[0];
    if (!out.includes(sys)) out.push(sys);
  }
  return out;
}

/** Light-years between two systems (listed ones from the galaxy catalog; any other through its descriptor). */
export function distanceBetween(seed: string, a: SystemId, b: SystemId): number {
  return galaxyDistance(seed, a, b) ?? systemDistanceLy(seed, a, b);
}

/** Nearest base to a system (ties: the home system first). */
export function nearestBase(state: GameState, civId: string, systemId: SystemId): { systemId: SystemId; d: number } {
  const bases = playerBases(state, civId);
  let best = { systemId: bases[0], d: distanceBetween(state.seed, bases[0], systemId) };
  for (let i = 1; i < bases.length; i++) {
    const d = distanceBetween(state.seed, bases[i], systemId);
    if (d < best.d - 1e-9) best = { systemId: bases[i], d };
  }
  return best;
}

export interface ShipLeg {
  tier: DriveTierDef;
  fromSystemId: SystemId;
  distanceLy: number;
  years: number;
  /** Within the tier's range of a base. */
  inRange: boolean;
  /** Why not (null when in range). */
  reason: string | null;
}

export function shipLeg(state: GameState, civ: CivState, systemId: SystemId): ShipLeg {
  const tier = driveTierOf(civ);
  const base = nearestBase(state, civ.id, systemId);
  const years = shipYears(tier, base.d);
  const fmt = (x: number) => (x >= 100 ? String(Math.round(x)) : (Math.round(x * 10) / 10).toString());
  let reason: string | null = null;
  if (tier.speedC <= 0) reason = 'No interstellar drive: crewed ships cannot cross between stars yet.';
  else if (base.d > tier.rangeLy + 1e-9) reason = `It lies ${fmt(base.d)} ly from the nearest base; ships with the ${tier.name.toLowerCase()} are sent at most ${tier.rangeLy} ly.`;
  return { tier, fromSystemId: base.systemId, distanceLy: base.d, years, inRange: reason === null, reason };
}
