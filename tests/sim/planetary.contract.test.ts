/**
 * Phase 4 contract invariants (hold for the stubs and for the real implementation alike).
 * Model behaviour (climate, suitability values…) is tested by the sim builder in its own files.
 */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { BiomeId, EnvHazardId, PlanetClass, ResourceKind } from '../../src/sim/types';

const CLASSES: PlanetClass[] = ['terran', 'ocean', 'forest', 'desert', 'tundra', 'ice', 'volcanic', 'lava', 'toxic', 'barren', 'gasGiant', 'iceGiant'];
const RESOURCES: ResourceKind[] = ['metals', 'rareElements', 'hydrocarbons', 'fissiles', 'water', 'volatiles', 'organics', 'silicates', 'helium3', 'exotics'];

describe('phase 4 contracts', () => {
  it('catalogs have exactly one entry per id', () => {
    expect(sim.planetClasses.map((c) => c.id).sort()).toEqual([...CLASSES].sort());
    expect(sim.resourceDefs.map((r) => r.id).sort()).toEqual([...RESOURCES].sort());
    expect(new Set(sim.biomeDefs.map((b) => b.id as BiomeId)).size).toBe(sim.biomeDefs.length);
    expect(new Set(sim.envHazardDefs.map((h) => h.id as EnvHazardId)).size).toBe(sim.envHazardDefs.length);
  });

  it('lists the home system first, nearest first, with known bodies only', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    const views = sim.systemViews(s);
    expect(views[0].id).toBe(s.player.homeSystemId);
    expect(views[0].isHome).toBe(true);
    expect(views[0].distanceLy).toBe(0);
    for (let i = 1; i < views.length; i++) expect(views[i].distanceLy).toBeGreaterThanOrEqual(views[i - 1].distanceLy);
    for (const v of views) for (const b of v.bodies) expect(b.knowledge).toBeGreaterThan(0);
    expect(views[0].bodies.some((b) => b.id === s.player.homeBodyId)).toBe(true);
  });

  it('never reveals what is not known', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    for (const sys of sim.systemViews(s)) {
      for (const b of sim.system(s, sys.id).bodies) {
        const k = sim.knowledgeLevel(s, b.id);
        const c = sim.bodyConditions(s, b.id);
        expect(c.knowledge.level).toBe(k);
        if (k < 1) expect(c.radiusKm).toBeNull();
        if (k < 2) {
          expect(c.class).toBeNull();
          expect(c.atmosphere).toBeNull();
          expect(c.meanTempC).toBeNull();
          expect(sim.climateView(s, b.id)).toBeNull();
          expect(sim.envHazards(s, b.id)).toBeNull();
          expect(sim.suitabilityView(s, b.id).score).toBeNull();
        }
        if (k < 3) {
          expect(sim.biomeView(s, b.id)).toBeNull();
          expect(sim.resourceView(s, b.id)).toBeNull();
          expect(c.life).toBeNull();
        }
      }
    }
  });

  it('the home world is fully known and humans come from Earth', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const home = s.player.homeBodyId!;
    expect(sim.knowledgeLevel(s, home)).toBe(3);
    const p = sim.speciesProfile(s);
    expect(p.homeBodyId).toBe(home);
    const v = sim.suitabilityView(s, home);
    expect(v.speciesId).toBe(p.id);
    if (v.score !== null) expect(v.score).toBeGreaterThanOrEqual(0);
  });

  it('unknown ids throw like body()', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(() => sim.bodyConditions(s, 'nowhere:x')).toThrow();
    expect(() => sim.systemView(s, 'nowhere')).toThrow();
  });
});
