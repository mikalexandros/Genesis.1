import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { evaluate, refreshDerived } from '../../src/sim/systems/conditions';
import { autopilot, civOf } from './helpers';

const CIV = 'civ:humanity';
const sum = (xs: { value: number }[]) => xs.reduce((a, x) => a + x.value, 0);

describe('urbanisation', () => {
  it('starts in equilibrium and matches history roughly', () => {
    const levels: Record<string, [number, number]> = { prehistoric: [0, 0.03], civilization: [0.01, 0.1], modern: [0.45, 0.65], future: [0.6, 0.9] };
    for (const [id, [lo, hi]] of Object.entries(levels)) {
      const s = sim.createGame({ scenarioId: id });
      const v = sim.societyView(s, CIV)!;
      expect(v.urbanisation, id).toBeGreaterThanOrEqual(lo);
      expect(v.urbanisation, id).toBeLessThanOrEqual(hi);
      expect(v.urbanisation).toBeCloseTo(v.urbanisationTarget, 6);
      expect(v.urbanPopulation).toBeCloseTo(v.population * v.urbanisation, -2);
    }
  });

  it('follows its target over decades, not instantly', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    civ.society.urbanisation = 0.3;
    refreshDerived(civ);
    const target = sim.societyView(s, CIV)!.urbanisationTarget;
    expect(target).toBeGreaterThan(0.45);
    sim.advance(s, 5);
    expect(civ.society.urbanisation).toBeGreaterThan(0.31);
    expect(civ.society.urbanisation).toBeLessThan(0.4);
    sim.advance(s, 150);
    expect(civ.society.urbanisation).toBeGreaterThan(0.5);
  });

  it('grows through history as technology and income rise', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const start = civOf(s).society.urbanisation;
    autopilot(s, 5900);
    const industrial = civOf(s).society.urbanisation;
    expect(industrial).toBeGreaterThan(start + 0.08);
    expect(s.history.series.urbanisation.length).toBe(s.history.ages.length);
  });

  it('lowers the birth rate and raises the exposure to epidemics', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const before = evaluate(civ);
    const plagueBefore = sim.societyView(s, CIV)!.plagueRatePerYear;
    civ.society.urbanisation = 0.5;
    const after = evaluate(civ);
    expect(after.intrinsicGrowth).toBeLessThan(before.intrinsicGrowth * 0.95);
    expect(after.targets.health).toBeLessThan(before.targets.health);
    expect(sim.societyView(s, CIV)!.plagueRatePerYear).toBeGreaterThan(plagueBefore * 1.5);
  });
});

describe('stability, migration and unrest', () => {
  it('the drivers shown are exactly the terms of the targets', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future']) {
      const s = sim.createGame({ scenarioId: id });
      const civ = civOf(s);
      // Put the society under several kinds of stress at once.
      civ.environment.seaLevelM = 1.5;
      civ.environment.climateAnomalyC = 3;
      civ.environment.pollution = 0.8;
      civ.society.unrest = 0.3;
      civ.resources.foodReserve = 0;
      civ.population = civ.derived.foodSupply * 1.1;
      refreshDerived(civ);
      const v = sim.societyView(s, CIV)!;
      expect(Math.min(1, Math.max(0, sum(v.stabilityDrivers)))).toBeCloseTo(v.targets.stability, 2);
      expect(Math.min(1, Math.max(0, sum(v.migrationDrivers)))).toBeCloseTo(v.migrationPressure, 2);
      expect(Math.min(1, Math.max(0, sum(v.unrestDrivers)))).toBeCloseTo(v.unrestTarget, 2);
      expect(Math.min(1, Math.max(0.02, sum(v.healthDrivers)))).toBeCloseTo(v.targets.health, 2);
      const ids = v.stabilityDrivers.map((d) => d.id);
      for (const expected of ['base', 'hunger', 'pollution', 'migration', 'unrest']) expect(ids, id).toContain(expected);
      for (const d of v.stabilityDrivers) expect(d.good).toBe(d.value >= 0);
      for (const d of v.migrationDrivers) expect(d.good).toBe(d.value < 0);
      expect(v.migrationDrivers.map((d) => d.id)).toEqual(expect.arrayContaining(['hunger', 'displacement']));
      expect(civ.derived.migrationPressure).toBe(v.migrationPressure);
    }
  });

  it('a calm society lists no problems that do not exist', () => {
    const v = sim.societyView(sim.createGame({ scenarioId: 'civilization' }), CIV)!;
    expect(v.stabilityDrivers.map((d) => d.id)).not.toContain('hunger');
    expect(v.stabilityDrivers.map((d) => d.id)).not.toContain('austerity');
    expect(v.migrationPressure).toBeLessThan(0.02);
    expect(sim.societyView(sim.createGame({ scenarioId: 'modern' }), 'civ:nobody')).toBeNull();
    expect(sim.economyView(sim.createGame({ scenarioId: 'modern' }), 'civ:nobody')).toBeNull();
  });

  it('a rising sea drowns settlement land and sets people moving', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const before = sim.societyView(s, CIV)!;
    civ.environment.seaLevelM = 3;
    refreshDerived(civ);
    const after = sim.societyView(s, CIV)!;
    expect(after.habitat).toBeLessThan(before.habitat * 0.95);
    expect(after.migrationPressure).toBeGreaterThan(before.migrationPressure + 0.08);
    expect(after.targets.stability).toBeLessThan(before.targets.stability - 0.015);
  });

  it('overcrowding creates migration pressure', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const habitat = sim.societyView(s, CIV)!.habitat;
    civ.population = habitat * 1.3;
    civ.resources.foodReserve = 5;
    refreshDerived(civ);
    const v = sim.societyView(s, CIV)!;
    expect(v.migrationDrivers.find((d) => d.id === 'crowding')!.value).toBeGreaterThan(0.4);
  });

  it('unrest builds up under hardship, lingers, and is held down by security', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const calm = civ.society.unrest;
    const stable = civ.indices.stability;
    // Hunger with empty granaries, held for a decade.
    for (let i = 0; i < 40; i++) {
      civ.resources.foodReserve = 0;
      civ.population = civ.derived.foodSupply * 1.4;
      sim.advance(s, 0.25);
    }
    const peak = civ.society.unrest;
    expect(peak).toBeGreaterThan(calm + 0.15);
    expect(civ.indices.stability).toBeLessThan(stable - 0.1);
    // Food returns: the grievance fades over years, not at once.
    civ.population = civ.derived.foodSupply * 0.7;
    civ.resources.foodReserve = 0.5;
    civ.ext.flags = {};
    sim.advance(s, 2);
    expect(civ.society.unrest).toBeGreaterThan(peak * 0.5);
    expect(civ.society.unrest).toBeLessThan(peak);
    sim.advance(s, 60);
    expect(civ.society.unrest).toBeLessThan(peak * 0.3);

    // The same hunger in a state with strong security forces produces less unrest.
    const target = (security: boolean): number => {
      const t = sim.createGame({ scenarioId: 'civilization' });
      const c = civOf(t);
      if (security) for (const id of ['wheel', 'writing', 'bronze', 'law', 'chariot']) c.research.completed.push(id);
      c.resources.foodReserve = 0;
      c.population = evaluate(c).derived.foodSupply * 1.4;
      refreshDerived(c);
      return sim.societyView(t, CIV)!.unrestTarget;
    };
    expect(target(true)).toBeLessThan(target(false) * 0.98);
    expect(sim.societyView(s, CIV)!.unrestDrivers.length).toBeGreaterThan(0);
  });

  it('health and education respond to investment and to the environment', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const v0 = sim.societyView(s, CIV)!;
    civ.environment.pollution = 1.2;
    refreshDerived(civ);
    const v1 = sim.societyView(s, CIV)!;
    expect(v1.targets.health).toBeLessThan(v0.targets.health - 0.08);
    expect(v1.healthDrivers.find((d) => d.id === 'pollution')!.value).toBeCloseTo(-0.18, 3);
    expect(v1.indices.health).toBe(v0.indices.health);
  });
});
