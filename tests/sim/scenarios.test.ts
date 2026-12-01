import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATS } from '../../src/sim/data/stats';
import { TECHS } from '../../src/sim/data/techs';
import { UPGRADES } from '../../src/sim/data/upgrades';
import { CE_EPOCH_AGE } from '../../src/sim/types';
import { civOf, expectSane } from './helpers';

describe('catalogs', () => {
  it('lists the nine scenarios in timeline order', () => {
    expect(sim.scenarios.map((s) => s.id)).toEqual([
      'bigbang', 'milkyway', 'earth-formation', 'first-life', 'prehistoric', 'civilization', 'modern', 'future', 'interstellar',
    ]);
    const orders = sim.scenarios.map((s) => s.order);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    const ages = sim.scenarios.map((s) => s.startAge);
    expect([...ages].sort((a, b) => a - b)).toEqual(ages);
    expect(sim.scenarios.filter((s) => s.available).map((s) => s.id)).toEqual(['prehistoric', 'civilization', 'modern', 'future', 'interstellar']);
    for (const s of sim.scenarios.filter((x) => !x.available)) expect(s.unavailableNote?.length).toBeGreaterThan(20);
  });

  it('rejects unavailable and unknown scenarios with a clear error', () => {
    for (const id of ['bigbang', 'milkyway', 'earth-formation', 'first-life']) {
      expect(() => sim.createGame({ scenarioId: id })).toThrow(/not playable yet/);
    }
    expect(() => sim.createGame({ scenarioId: 'nope' })).toThrow(/Unknown scenario/);
  });

  it('eras are ordered with the documented paces', () => {
    expect(sim.eras.length).toBeGreaterThanOrEqual(10);
    sim.eras.forEach((e, i) => expect(e.index).toBe(i));
    const pace = Object.fromEntries(sim.eras.map((e) => [e.id, e.paceYears]));
    expect(pace).toMatchObject({ stone: 2000, ancient: 100, classical: 60, medieval: 40, renaissance: 20, industrial: 10, atomic: 4, information: 2 });
  });

  it('technology data is consistent', () => {
    expect(TECHS.length).toBeGreaterThanOrEqual(30);
    const seen = new Set<string>();
    const stats = new Set(STATS.map((s) => s.id as string));
    for (const t of TECHS) {
      for (const r of t.requires) expect(seen.has(r), `${t.id} requires the later/unknown ${r}`).toBe(true);
      for (const e of t.effects) expect(stats.has(e.stat), `${t.id}: unknown stat ${e.stat}`).toBe(true);
      expect(sim.eras.some((e) => e.id === t.era)).toBe(true);
      expect(t.cost).toBeGreaterThan(0);
      expect(t.discoveryText?.length).toBeGreaterThan(10);
      seen.add(t.id);
    }
    // Every era after the first is entered by exactly one technology.
    for (const era of sim.eras.slice(1)) expect(TECHS.filter((t) => t.advancesEra === era.id).length).toBe(1);
  });

  it('upgrade data is consistent and covers every required line', () => {
    const byCategory = (c: string) => UPGRADES.filter((u) => u.category === c).map((u) => u.id);
    expect(byCategory('population')).toEqual(['population-growth', 'education', 'healthcare', 'housing', 'quality-of-life', 'social-development']);
    expect(byCategory('economy')).toEqual(['agriculture', 'mining', 'energy-production', 'manufacturing', 'trade', 'research-funding', 'infrastructure']);
    expect(byCategory('technology')).toEqual(['scientific-research', 'automation', 'computing', 'artificial-intelligence', 'biotechnology', 'energy-technology', 'space-technology']);
    expect(byCategory('environment')).toEqual(['climate-adaptation', 'pollution-management', 'resource-conservation', 'environmental-protection', 'disaster-preparedness']);
    expect(UPGRADES.length).toBe(25);
    const stats = new Set(STATS.map((s) => s.id as string));
    for (const u of UPGRADES) {
      expect(u.caps.length).toBe(sim.eras.length);
      for (let i = 1; i < u.caps.length; i++) expect(u.caps[i]).toBeGreaterThanOrEqual(u.caps[i - 1]);
      expect(u.maxLevel).toBeGreaterThanOrEqual(10);
      for (const e of u.effects) expect(stats.has(e.stat)).toBe(true);
      if (u.requiresTech) expect(TECHS.some((t) => t.id === u.requiresTech)).toBe(true);
      for (const g of u.gates ?? []) expect(TECHS.some((t) => t.id === g.tech)).toBe(true);
    }
  });

  it('every stat is changed by at least one upgrade or technology', () => {
    const used = new Set<string>();
    for (const t of TECHS) for (const e of t.effects) used.add(e.stat);
    for (const u of UPGRADES) for (const e of u.effects) used.add(e.stat);
    for (const s of STATS) expect(used.has(s.id), s.id).toBe(true);
  });
});

describe('scenario calibration', () => {
  it('modern: Year 2026', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const c = civOf(s);
    expectSane(s);
    expect(c.era).toBe('information');
    expect(c.population).toBeCloseTo(8.2e9, -8);
    expect(c.derived.gdp).toBeGreaterThan(1.0e14);
    expect(c.derived.gdp).toBeLessThan(1.2e14);
    expect(c.derived.energySupplyW).toBeGreaterThan(19e12);
    expect(c.derived.energySupplyW).toBeLessThan(20e12);
    expect(c.derived.energyDemandW).toBeGreaterThan(18e12);
    expect(c.derived.energyDemandW).toBeLessThan(20e12);
    expect(c.derived.growthRate).toBeGreaterThan(0.008);
    expect(c.derived.growthRate).toBeLessThan(0.009);
    expect(c.environment.climateAnomalyC).toBeCloseTo(1.3, 5);
    expect(c.derived.income).toBeGreaterThan(0);
    expect(c.derived.kardashev).toBeGreaterThan(0.7);
    expect(c.derived.kardashev).toBeLessThan(0.76);
    expect(c.indices.health).toBeGreaterThan(0.6);
    expect(c.indices.education).toBeGreaterThan(0.5);
    expect(sim.clock(s, 2)).toMatchObject({ primary: 'Year 2026', secondary: 'Universe age 13.787 billion years', eraName: 'Information Era', rateText: '1 s = 73 days' });
    expect(sim.clock(s, 0).rateText).toBe('Paused');
    expect(sim.bodyInfo(s, 'sol:earth').current.co2ppm).toBeGreaterThan(400);
    expect(sim.bodyInfo(s, 'sol:earth').current.co2ppm).toBeLessThan(450);
  });

  it('civilization: 4000 BCE', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const c = civOf(s);
    expectSane(s);
    expect(c.era).toBe('ancient');
    expect(c.population).toBeGreaterThanOrEqual(1e7);
    expect(c.population).toBeLessThanOrEqual(3e7);
    expect(c.research.completed).toContain('cities');
    expect(c.research.completed).not.toContain('writing');
    expect(c.derived.gdpPerCapita).toBeGreaterThan(200);
    expect(c.derived.gdpPerCapita).toBeLessThan(1500);
    expect(c.derived.growthRate).toBeGreaterThan(0);
    expect(c.environment.climateAnomalyC).toBe(0);
    expect(sim.clock(s, 2)).toMatchObject({ primary: '4000 BCE', eraName: 'Ancient Era', rateText: '1 s = 10 years' });
  });

  it('prehistoric: 50,000 BCE', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    const c = civOf(s);
    expectSane(s);
    expect(c.era).toBe('stone');
    expect(c.population).toBeGreaterThanOrEqual(1e6);
    expect(c.population).toBeLessThanOrEqual(3e6);
    expect(c.research.completed).toEqual(['toolmaking', 'fire']);
    expect(Object.values(c.upgrades).every((u) => u.level === 0)).toBe(true);
    expect(sim.clock(s, 2)).toMatchObject({ primary: '50,000 BCE', eraName: 'Stone Age', rateText: '1 s = 200 years' });
    expect(sim.bodyVisual(s, 'sol:earth').cityLights).toBe(0);
  });

  it('future: Year 2500', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const c = civOf(s);
    expectSane(s);
    expect(c.era).toBe('interplanetary');
    expect(s.age).toBe(CE_EPOCH_AGE + 2500);
    const modern = civOf(sim.createGame({ scenarioId: 'modern' }));
    expect(c.population).toBeGreaterThan(8e9);
    expect(c.population).toBeLessThan(4e10);
    expect(c.derived.gdpPerCapita).toBeGreaterThan(3 * modern.derived.gdpPerCapita);
    expect(c.derived.energySupplyW).toBeGreaterThan(5 * modern.derived.energySupplyW);
    expect(c.derived.kardashev).toBeGreaterThan(modern.derived.kardashev);
    expect(c.derived.kardashev).toBeLessThan(1.1);
    expect(c.research.completed).toContain('fusion');
    expect(Math.abs(c.derived.growthRate)).toBeLessThan(0.02);
    expect(sim.clock(s, 2).primary).toBe('Year 2500');
  });

  it('starting societies are in equilibrium with their own conditions', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future', 'interstellar']) {
      const s = sim.createGame({ scenarioId: id });
      const before = { ...civOf(s).indices };
      sim.advance(s, 1e-3);
      const after = civOf(s).indices;
      for (const k of Object.keys(before) as (keyof typeof before)[]) expect(after[k]).toBeCloseTo(before[k], 3);
    }
  });

  it('uses the civilization name and seed', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'abc', civName: '  Terrans ' });
    expect(civOf(s).name).toBe('Terrans');
    expect(s.seed).toBe('abc');
    expect(sim.createGame({ scenarioId: 'modern' }).seed.length).toBeGreaterThan(0);
  });

  it('time rates follow the era pace', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect([0, 1, 2, 3, 4].map((l) => sim.timeRate(s, l as 0 | 1 | 2 | 3 | 4))).toEqual([0, 0.05, 0.2, 0.8, 4]);
    const p = sim.createGame({ scenarioId: 'prehistoric' });
    expect(sim.timeRate(p, 2)).toBe(200);
    expect(sim.clock(p, 4).rateText).toBe('1 s = 4,000 years');
  });
});
