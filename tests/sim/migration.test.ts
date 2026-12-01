import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION, type GameState } from '../../src/sim/types';
import { civOf, expectSane } from './helpers';

/** The technologies that existed in version 1 of the catalog. */
const V1_TECHS = [
  'toolmaking', 'fire', 'language', 'clothing', 'hunting', 'agriculture', 'husbandry', 'pottery', 'cities', 'wheel', 'writing',
  'bronze', 'mathematics', 'sailing', 'iron', 'currency', 'philosophy', 'engineering', 'croprotation', 'mills', 'universities',
  'navigation', 'printing', 'banking', 'scientific-method', 'agronomy', 'steam', 'sanitation', 'electricity', 'combustion',
  'fertilizer', 'atomic-theory', 'antibiotics', 'fission', 'electronics', 'rocketry', 'computing', 'genetics', 'internet',
  'renewables', 'ai', 'storage', 'synbio', 'agi', 'carbon-capture', 'quantum', 'materials', 'fusion', 'longevity',
  'orbital-industry', 'fusion-drive', 'geoengineering', 'stellar-power', 'molecular', 'biosphere', 'dyson',
];
const V1_SERIES = [
  'population', 'gdp', 'treasury', 'researchRate', 'energySupplyW', 'energyDemandW', 'pollution', 'climateAnomalyC', 'biodiversity',
  'resourceDepletion', 'developmentIndex', 'stability', 'health', 'education', 'qualityOfLife', 'growthRate', 'gdpPerCapita',
];
const V1_DERIVED = [
  'gdp', 'gdpPerCapita', 'income', 'upkeep', 'researchRate', 'energySupplyW', 'energyDemandW', 'foodSupply', 'carryingCapacity',
  'growthRate', 'emissions', 'developmentIndex', 'kardashev',
];

/** A save exactly as Phase 1 (state version 1) wrote it: the version-1 shape and nothing else. */
function phase1Save(scenarioId: string, years: number): string {
  const s = sim.createGame({ scenarioId, seed: 'old-save' });
  sim.advance(s, years);
  const raw = JSON.parse(sim.serialize(s));
  raw.version = 1;
  // Version 1 knew nothing of nations (state version 3) or of what they do to the civilization.
  delete raw.geo;
  for (const civ of Object.values(raw.civs) as Record<string, any>[]) {
    delete civ.policies;
    delete civ.society;
    delete civ.resources;
    delete civ.ext;
    delete civ.environment.co2ppm;
    delete civ.environment.seaLevelM;
    civ.research.completed = civ.research.completed.filter((id: string) => V1_TECHS.includes(id));
    if (civ.research.activeId && !V1_TECHS.includes(civ.research.activeId)) civ.research.activeId = null;
    civ.research.progress = Object.fromEntries(Object.entries(civ.research.progress).filter(([id]) => V1_TECHS.includes(id)));
    civ.research.queue = [];
    civ.derived = Object.fromEntries(V1_DERIVED.map((k) => [k, civ.derived[k]]));
  }
  raw.history.series = Object.fromEntries(V1_SERIES.map((k) => [k, raw.history.series[k]]));
  return JSON.stringify(raw);
}

describe('loading Phase 1 saves', () => {
  it('the current version is 7', () => {
    expect(STATE_VERSION).toBe(7);
    expect(sim.createGame({ scenarioId: 'modern' }).version).toBe(7);
  });

  for (const [scenarioId, years] of [['modern', 12], ['civilization', 900], ['prehistoric', 4000], ['future', 40]] as const) {
    it(`${scenarioId}: a version-1 save loads, is complete and keeps playing`, () => {
      const text = phase1Save(scenarioId, years);
      const old = JSON.parse(text);
      const oldCiv = old.civs['civ:humanity'];
      const s: GameState = sim.deserialize(text);
      const civ = civOf(s);
      expect(s.version).toBe(STATE_VERSION);
      // What the old save knew is untouched.
      expect(s.age).toBe(old.age);
      expect(s.seed).toBe('old-save');
      expect(s.rng).toEqual(old.rng);
      expect(s.log).toEqual(old.log);
      expect(civ.population).toBe(oldCiv.population);
      expect(civ.treasury).toBe(oldCiv.treasury);
      expect(civ.indices).toEqual(oldCiv.indices);
      expect(civ.upgrades).toEqual(oldCiv.upgrades);
      expect(civ.environment.climateAnomalyC).toBe(oldCiv.environment.climateAnomalyC);
      expect(civ.environment.pollution).toBe(oldCiv.environment.pollution);
      for (const id of oldCiv.research.completed) expect(civ.research.completed).toContain(id);
      // What it could not know is filled in consistently.
      expect(Object.values(civ.policies).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
      expect(civ.policies).toEqual(civOf(sim.createGame({ scenarioId })).policies);
      expect(civ.resources.fossilDepletion).toBe(oldCiv.environment.resourceDepletion);
      expect(civ.resources.mineralDepletion).toBe(oldCiv.environment.resourceDepletion);
      expect(civ.resources.foodReserve).toBeGreaterThanOrEqual(0);
      expect(civ.society.urbanisation).toBeGreaterThan(0);
      expect(civ.society.urbanisation).toBeCloseTo(sim.societyView(s, civ.id)!.urbanisationTarget, 6);
      expect(civ.society.unrest).toBe(0);
      expect(civ.environment.seaLevelM).toBeCloseTo(0.18 * oldCiv.environment.climateAnomalyC, 12);
      // CO2 as the old model implied it (and as the planet panel showed it).
      expect(civ.environment.co2ppm).toBeCloseTo(280 * 2 ** (oldCiv.environment.climateAnomalyC / 2.15), 9);
      expect(civ.ext.conditions).toEqual([]);
      for (const key of ['urbanisation', 'co2ppm', 'sectorServices']) expect(s.history.series[key].length).toBe(s.history.ages.length);
      // Earlier discoveries added to the catalog are known; nothing from the future is.
      const furthest = Math.max(...oldCiv.research.completed.map((id: string) => sim.techs.findIndex((t) => t.id === id)));
      for (const id of civ.research.completed) expect(sim.techs.findIndex((t) => t.id === id)).toBeLessThanOrEqual(furthest);
      expect(civ.research.completed.length).toBeGreaterThanOrEqual(oldCiv.research.completed.length);
      expect(new Set(civ.research.completed).size).toBe(civ.research.completed.length);
      for (const id of civ.research.completed) {
        for (const r of sim.techs.find((t) => t.id === id)!.requires) expect(civ.research.completed, `${id} ← ${r}`).toContain(r);
      }
      expect(Object.keys(civ.derived).length).toBeGreaterThan(V1_DERIVED.length);
      expectSane(s);
      // It keeps playing, deterministically, and saves as the current version.
      const twin = sim.deserialize(text);
      sim.advance(s, years);
      sim.advance(twin, years);
      expectSane(s);
      expect(sim.serialize(twin)).toBe(sim.serialize(s));
      expect(sim.deserialize(sim.serialize(s)).version).toBe(STATE_VERSION);
      expect(sim.economyView(s, civ.id)!.sectors.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 10);
    });
  }

  it('milestones announced in the old log are not announced again', () => {
    const text = phase1Save('civilization', 900);
    const old = JSON.parse(text);
    const titles = (old.log as { title: string }[]).map((e) => e.title).filter((t) => t.startsWith('Economy reaches') || t.startsWith('Population reaches'));
    expect(titles.length).toBeGreaterThan(0);
    const s = sim.deserialize(text);
    for (const t of titles) expect(civOf(s).ext.marks).toContain(t);
    civOf(s).population *= 0.3;
    const events = sim.advance(s, 2000);
    for (const t of titles) expect(events.filter((e) => e.title === t)).toEqual([]);
  });

  it('still rejects saves from the future and broken version-2 saves', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const raw = JSON.parse(sim.serialize(s));
    expect(() => sim.deserialize(JSON.stringify({ ...raw, version: STATE_VERSION + 1 }))).toThrow(/newer version/);
    const broken = JSON.parse(sim.serialize(s));
    broken.civs['civ:humanity'].policies.research = 0.9;
    expect(() => sim.deserialize(JSON.stringify(broken))).toThrow(/policies must sum to 1/);
    const noEnv = JSON.parse(sim.serialize(s));
    delete noEnv.civs['civ:humanity'].environment.co2ppm;
    expect(() => sim.deserialize(JSON.stringify(noEnv))).toThrow(/co2ppm must be a finite number/);
  });
});
