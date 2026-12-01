/**
 * Phase 5 renderer: life / civilization look inputs (pure TS, no GPU).
 */
import { describe, expect, it } from 'vitest';
import { derivePlanetLook, type SolidRecipe } from '@/render/planet/look';
import { bloomColor } from '@/render/planet/recipeLook';
import { TRAFFIC_MAX, trafficCount, trafficOrbits } from '@/render/planet/orbitals';
import { STAR_DIMMING, swarmPanels } from '@/render/space/star/swarm';
import { SOL_SYSTEM } from '@/sim/universe/sol';
import { LIFE_CASES } from '../../dev/lifeSamples';

const lifeCase = (k: string) => LIFE_CASES.find((c) => c.key === k)!;
const earth = SOL_SYSTEM.bodies.find((b) => b.id === 'sol:earth')!;

describe('native life looks', () => {
  it('blooms only on procedural worlds with life; Earth and lifeless worlds get none', () => {
    expect(derivePlanetLook(earth).surface.bloom).toBe(0);
    expect(derivePlanetLook(earth).surface.settlements).toBe(false);
    expect(derivePlanetLook(lifeCase('lifeless').body).surface.bloom).toBe(0);
    const micro = derivePlanetLook(lifeCase('microbial').body).surface;
    expect(micro.bloom).toBeGreaterThan(0);
    expect(micro.settlements).toBe(true);
  });

  it('alien pigments are not Earth-green and not desert ochre', () => {
    const green = (derivePlanetLook(lifeCase('green').body).recipe as SolidRecipe).colorVegA;
    const crimson = (derivePlanetLook(lifeCase('crimson').body).recipe as SolidRecipe).colorVegA;
    expect(green[1]).toBeGreaterThan(green[0]);
    expect(crimson[0]).toBeGreaterThan(crimson[1] * 2.5); // saturated red, not ochre (r ≈ 1.7 g)
    const p = bloomColor(1);
    expect(p[2]).toBeGreaterThan(p[1]); // purple bacteria under red dwarfs
  });
});

describe('orbital traffic and megastructures', () => {
  it('traffic grows monotonically with activity and is empty at 0', () => {
    expect(trafficCount(0)).toBe(0);
    let last = 0;
    for (let a = 0.05; a <= 1.0001; a += 0.05) {
      const n = trafficCount(a);
      expect(n).toBeGreaterThanOrEqual(last);
      last = n;
    }
    expect(trafficCount(1)).toBe(TRAFFIC_MAX);
  });

  it('orbits are deterministic per seed and stay outside the planet', () => {
    const a = trafficOrbits(42), b = trafficOrbits(42), c = trafficOrbits(43);
    expect(Array.from(a.orbit)).toEqual(Array.from(b.orbit));
    expect(Array.from(a.orbit)).not.toEqual(Array.from(c.orbit));
    for (let i = 0; i < TRAFFIC_MAX; i++) expect(a.orbit[i * 4]).toBeGreaterThan(1.02);
  });

  it('a Dyson swarm is denser and dims the star more than a statite swarm', () => {
    expect(swarmPanels('dyson-swarm', 50, 1).length).toBeGreaterThan(swarmPanels('statite-swarm', 50, 1).length);
    expect(STAR_DIMMING['dyson-swarm']).toBeGreaterThan(STAR_DIMMING['statite-swarm']);
    for (const r of swarmPanels('dyson-swarm', 50, 7).filter((_, i) => i % 4 === 0)) {
      expect(r).toBeGreaterThan(40);
      expect(r).toBeLessThan(60);
    }
  });
});
