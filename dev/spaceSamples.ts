/**
 * Phase 6 render test data: the player's craft in Sol (CraftVisual, as `sim.spaceVisual` would hand the
 * renderer) for the engine harness (dev/engine.ts `missions=demo`). Built by hand — not game data.
 */
import type { CraftVisual } from '@/sim/types';
import { SOL_SYSTEM } from '@/sim/universe/sol';

const SUN = SOL_SYSTEM.star.id;
const a = (id: string): number => SOL_SYSTEM.bodies.find((b) => b.id === id)!.orbit.semiMajorAxisKm;

function hohmann(missionId: number, type: CraftVisual['type'], kind: CraftVisual['kind'], to: string, progress: number): CraftVisual {
  return {
    missionId, type, kind, status: 'in-transit', fromBodyId: 'sol:earth', toBodyId: to, progress,
    arc: { centralId: SUN, r1Km: a('sol:earth'), r2Km: a(to), sweepRad: Math.PI }, direction: null,
  };
}

/** Unit vector toward Alpha Centauri in the ecliptic frame (roughly: far south, toward RA 14h 40m). */
const TO_ALPHA_CEN: [number, number, number] = (() => {
  const v = [-0.38, -0.79, -0.48];
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l];
})();

export const DEMO_CRAFTS: CraftVisual[] = [
  hohmann(1, 'colony-ship', 'ship', 'sol:mars', 0.55),
  hohmann(2, 'probe-orbiter', 'probe', 'sol:jupiter', 0.32),
  hohmann(3, 'probe-lander', 'probe', 'sol:venus', 0.7),
  hohmann(4, 'probe-flyby', 'probe', 'sol:saturn', 0.82),
  hohmann(5, 'crewed', 'crewed', 'sol:mars', 0.2),
  {
    missionId: 6, type: 'crewed', kind: 'crewed', status: 'in-transit', fromBodyId: 'sol:earth', toBodyId: 'sol:earth:moon', progress: 0.45,
    arc: { centralId: 'sol:earth', r1Km: 6_771, r2Km: a('sol:earth:moon'), sweepRad: Math.PI }, direction: null,
  },
  { missionId: 7, type: 'sounding-rocket', kind: 'rocket', status: 'launched', fromBodyId: 'sol:earth', toBodyId: 'sol:earth', progress: 0.3, arc: null, direction: null },
  { missionId: 8, type: 'probe-orbiter', kind: 'probe', status: 'arrived', fromBodyId: 'sol:earth', toBodyId: 'sol:mars', progress: 0.4, arc: null, direction: null },
  { missionId: 9, type: 'interstellar-probe', kind: 'interstellar', status: 'in-transit', fromBodyId: 'sol:earth', toBodyId: null, progress: 0.012, arc: null, direction: TO_ALPHA_CEN },
];

