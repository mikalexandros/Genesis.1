import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { defaultBodyVisual } from '../../src/sim/universe/defaults';
import type { BodyVisualState } from '../../src/sim/types';
import { autopilot, civOf } from './helpers';

function inRange(v: BodyVisualState): void {
  for (const key of ['vegetation', 'cityLights', 'haze', 'molten'] as const) {
    expect(v[key], key).toBeGreaterThanOrEqual(0);
    expect(v[key], key).toBeLessThanOrEqual(1);
  }
  expect(v.cloudiness).toBeGreaterThanOrEqual(0);
  expect(v.cloudiness).toBeLessThanOrEqual(1.5);
  expect(Number.isFinite(v.tempAnomalyC) && Number.isFinite(v.seaLevelM)).toBe(true);
}

describe('universe', () => {
  it('serves the home system and its bodies', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const system = sim.system(s, s.player.homeSystemId);
    expect(system.name.length).toBeGreaterThan(0);
    expect(system.bodies.length).toBeGreaterThan(8);
    expect(sim.body(s, 'sol:earth').name).toBe('Earth');
    expect(s.player.homeBodyId).toBe('sol:earth');
    expect(() => sim.body(s, 'sol:vulcan')).toThrow(/Unknown celestial body/);
    expect(() => sim.system(s, 'alpha-centauri')).toThrow(/Unknown star system/);
    expect(sim.playerCiv(s)!.homeBodyId).toBe('sol:earth');
  });
});

describe('bodyVisual', () => {
  it('stays in range for every body in every scenario, also after long runs', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future']) {
      const s = sim.createGame({ scenarioId: id });
      const bodies = sim.system(s, s.player.homeSystemId).bodies;
      for (const b of bodies) inRange(sim.bodyVisual(s, b.id));
      autopilot(s, id === 'prehistoric' ? 30_000 : 600);
      for (const b of bodies) inRange(sim.bodyVisual(s, b.id));
      sim.advance(s, 2000);
      inRange(sim.bodyVisual(s, 'sol:earth'));
    }
  });

  it('other bodies get the default visual', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(sim.bodyVisual(s, 'sol:mars')).toEqual(defaultBodyVisual(sim.body(s, 'sol:mars')));
    expect(sim.bodyVisual(s, 'sol:jupiter').cityLights).toBe(0);
  });

  it('city lights need electricity and grow with energy use', () => {
    const ancient = sim.createGame({ scenarioId: 'civilization' });
    expect(sim.bodyVisual(ancient, 'sol:earth').cityLights).toBe(0);
    autopilot(ancient, 9000, (st) => civOf(st).research.completed.includes('steam'));
    expect(civOf(ancient).research.completed).not.toContain('electricity');
    expect(sim.bodyVisual(ancient, 'sol:earth').cityLights).toBe(0);
    autopilot(ancient, 600, (st) => civOf(st).research.completed.includes('electricity'));
    expect(sim.bodyVisual(ancient, 'sol:earth').cityLights).toBeGreaterThan(0);

    const modern = sim.bodyVisual(sim.createGame({ scenarioId: 'modern' }), 'sol:earth');
    const future = sim.bodyVisual(sim.createGame({ scenarioId: 'future' }), 'sol:earth');
    expect(modern.cityLights).toBeGreaterThan(0.4);
    expect(modern.cityLights).toBeLessThan(0.85);
    expect(future.cityLights).toBeGreaterThan(modern.cityLights);
  });

  it('reflects the environment of the home world', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const v0 = { ...sim.bodyVisual(s, 'sol:earth') };
    expect(v0.tempAnomalyC).toBeCloseTo(1.3, 6);
    expect(v0.seaLevelM).toBeGreaterThan(0.1);
    expect(v0.seaLevelM).toBeLessThan(0.5);
    expect(v0.haze).toBeGreaterThan(0.1);
    expect(v0.vegetation).toBeLessThan(1);
    const pristine = sim.bodyVisual(sim.createGame({ scenarioId: 'prehistoric' }), 'sol:earth');
    expect(pristine).toMatchObject({ vegetation: 1, tempAnomalyC: 0, seaLevelM: 0, haze: 0, cloudiness: 1, cityLights: 0 });
    sim.advance(s, 60);
    const v1 = sim.bodyVisual(s, 'sol:earth');
    expect(v1.tempAnomalyC).toBeGreaterThan(v0.tempAnomalyC);
    expect(v1.seaLevelM).toBeGreaterThan(v0.seaLevelM);
    expect(v1.vegetation).toBeLessThan(v0.vegetation);
  });

  it('is cached while the state does not change', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const a = sim.bodyVisual(s, 'sol:earth');
    expect(sim.bodyVisual(s, 'sol:earth')).toBe(a);
    expect(sim.bodyVisual(s, 'sol:mars')).toBe(sim.bodyVisual(s, 'sol:mars'));
    sim.advance(s, 5);
    const b = sim.bodyVisual(s, 'sol:earth');
    expect(b).not.toBe(a);
    expect(b.tempAnomalyC).toBe(civOf(s).environment.climateAnomalyC);
    const loaded = sim.deserialize(sim.serialize(s));
    expect(sim.bodyVisual(loaded, 'sol:earth')).toEqual(b);
  });
});

describe('bodyInfo', () => {
  it('reports present-day values of the home world', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const info = sim.bodyInfo(s, 'sol:earth');
    expect(info.descriptor.id).toBe('sol:earth');
    expect(info.current.civId).toBe('civ:humanity');
    expect(info.current.population).toBe(civOf(s).population);
    expect(info.current.meanTempC).toBeCloseTo(info.descriptor.surface.meanTempC + 1.3, 6);
    expect(info.current.seaLevelM).toBe(sim.bodyVisual(s, 'sol:earth').seaLevelM);
    expect(info.current.co2ppm).toBeGreaterThan(400);
    const early = sim.bodyInfo(sim.createGame({ scenarioId: 'civilization' }), 'sol:earth');
    expect(early.current.co2ppm).toBe(280);
  });

  it('reports baselines for uninhabited bodies', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const mars = sim.bodyInfo(s, 'sol:mars');
    expect(mars.current).toEqual({ meanTempC: mars.descriptor.surface.meanTempC, seaLevelM: 0, co2ppm: null, population: 0, civId: null });
  });
});

describe('events', () => {
  it('every logged event is well-formed and caused by the state', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'events' });
    autopilot(s, 6500);
    expect(s.log.length).toBeGreaterThan(50);
    const kinds = new Set(s.log.map((e) => e.kind));
    for (const k of ['era', 'tech', 'upgrade', 'population', 'economy', 'disaster']) expect(kinds.has(k as never), k).toBe(true);
    for (const e of s.log) {
      expect(e.title.length).toBeGreaterThan(2);
      expect(e.text.length).toBeGreaterThan(10);
      expect(e.text).not.toMatch(/NaN|undefined|Infinity/);
      expect(['info', 'notable', 'major']).toContain(e.severity);
      expect(e.age).toBeGreaterThanOrEqual(s.startAge);
      expect(e.age).toBeLessThanOrEqual(s.age);
      if (e.consequences) expect(e.consequences.length).toBeGreaterThan(0);
    }
    // Milestones are announced once.
    const milestones = s.log.filter((e) => e.kind === 'population' && e.title.startsWith('Population reaches')).map((e) => e.title);
    expect(new Set(milestones).size).toBe(milestones.length);
    expect(milestones).toContain('Population reaches 100 million');
    // Era events are all major and all kept.
    const eras = s.log.filter((e) => e.kind === 'era');
    expect(eras.map((e) => e.title)).toEqual([
      'The Classical Era begins', 'The Medieval Era begins', 'The Renaissance begins', 'The Industrial Era begins',
    ]);
    expect(eras.every((e) => e.severity === 'major')).toBe(true);
  });

  it('disasters cost lives and are softened by preparedness', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'events' });
    let seen = 0;
    for (let i = 0; i < 400 && seen < 3; i++) {
      const before = civOf(s).population;
      const events = sim.advance(s, 1);
      const d = events.find((e) => e.kind === 'disaster');
      if (!d) continue;
      seen++;
      expect(d.consequences![0]).toMatch(/^Population −/);
      // A year of growth cannot hide the loss of a disaster of at least 0.2 %.
      expect(civOf(s).population).toBeLessThan(before * 1.02);
    }
    expect(seen).toBe(3);
  });

  it('famine and recovery are reported when food supply collapses and returns', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    civ.population = civ.derived.foodSupply * 1.5;
    sim.advance(s, 1e-3);
    const events = sim.advance(s, 300);
    expect(events.some((e) => e.title === 'The famine ends')).toBe(true);
    expect(civ.population).toBeLessThan(civ.derived.foodSupply * 1.05);
  });
});
