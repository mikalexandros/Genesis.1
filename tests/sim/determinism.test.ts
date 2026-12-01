import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION, type GameState } from '../../src/sim/types';
import { autopilot, buyAffordable, civOf, expectSane, paceOf } from './helpers';

function script(state: GameState, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    if (i % 3 === 0) buyAffordable(state);
    sim.advance(state, paceOf(state) * (0.1 + 0.07 * (i % 5)));
  }
}

describe('determinism', () => {
  it('same options and the same commands give identical states', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future']) {
      const a = sim.createGame({ scenarioId: id, seed: 'alpha' });
      const b = sim.createGame({ scenarioId: id, seed: 'alpha' });
      expect(a).toEqual(b);
      script(a, 120);
      script(b, 120);
      expect(sim.serialize(a)).toBe(sim.serialize(b));
    }
  });

  it('a different seed gives a different history', () => {
    const a = sim.createGame({ scenarioId: 'civilization', seed: 'alpha' });
    const b = sim.createGame({ scenarioId: 'civilization', seed: 'beta' });
    expect(a.rng).not.toEqual(b.rng);
    autopilot(a, 3000);
    autopilot(b, 3000);
    const disasters = (s: GameState) => s.log.filter((e) => e.kind === 'disaster').map((e) => `${e.age}:${e.title}`);
    expect(s_has(a)).toBe(true);
    expect(disasters(a)).not.toEqual(disasters(b));
    function s_has(s: GameState): boolean { return s.log.some((e) => e.kind === 'disaster'); }
  });
});

describe('persistence', () => {
  it('serialize → deserialize → continue equals an uninterrupted run', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future']) {
      const a = sim.createGame({ scenarioId: id, seed: 'save' });
      script(a, 60);
      const text = sim.serialize(a);
      const b = sim.deserialize(text);
      expect(b).toEqual(a);
      expect(sim.serialize(b)).toBe(text);
      script(a, 90);
      script(b, 90);
      expect(sim.serialize(b)).toBe(sim.serialize(a));
      expectSane(b);
    }
  });

  it('keeps projects under development and research progress across a save', () => {
    const a = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(a);
    expect(buyAffordable(a)).toBeGreaterThan(0);
    sim.advance(a, 0.5);
    const b = sim.deserialize(sim.serialize(a));
    expect(civOf(b).upgrades).toEqual(civ.upgrades);
    expect(civOf(b).research).toEqual(civ.research);
    expect(sim.upgradeViews(b, civ.id)).toEqual(sim.upgradeViews(a, civ.id));
    expect(sim.techViews(b, civ.id)).toEqual(sim.techViews(a, civ.id));
  });

  it('recomputes derived caches on load', () => {
    const a = sim.createGame({ scenarioId: 'modern' });
    const raw = JSON.parse(sim.serialize(a));
    raw.civs['civ:humanity'].derived = { gdp: 1, gdpPerCapita: 1, income: 1, upkeep: 1, researchRate: 1, energySupplyW: 1, energyDemandW: 1, foodSupply: 1, carryingCapacity: 1, growthRate: 1, emissions: 1, developmentIndex: 1, kardashev: 1 };
    const b = sim.deserialize(JSON.stringify(raw));
    expect(civOf(b).derived).toEqual(civOf(a).derived);
  });

  it('rejects bad input with readable messages', () => {
    const good = JSON.parse(sim.serialize(sim.createGame({ scenarioId: 'modern' })));
    const mutate = (f: (s: any) => void): string => {
      const copy = JSON.parse(JSON.stringify(good));
      f(copy);
      return JSON.stringify(copy);
    };
    expect(() => sim.deserialize('not json {')).toThrow(/not valid JSON/);
    expect(() => sim.deserialize('[]')).toThrow(/top level must be an object/);
    expect(() => sim.deserialize('{}')).toThrow(/version/);
    expect(() => sim.deserialize(mutate((s) => { s.version = STATE_VERSION + 1; }))).toThrow(/newer version/);
    expect(() => sim.deserialize(mutate((s) => { s.age = null; }))).toThrow(/state\.age must be a finite number/);
    expect(() => sim.deserialize(mutate((s) => { s.rng = [1, 2, 3]; }))).toThrow(/rng/);
    expect(() => sim.deserialize(mutate((s) => { delete s.civs; }))).toThrow(/state\.civs must be an object/);
    expect(() => sim.deserialize(mutate((s) => { s.civs['civ:humanity'].population = -5; }))).toThrow(/population is out of range/);
    expect(() => sim.deserialize(mutate((s) => { s.civs['civ:humanity'].era = 'bogus'; }))).toThrow(/not a known era/);
    expect(() => sim.deserialize(mutate((s) => { s.civs['civ:humanity'].research.completed.push('warp'); }))).toThrow(/unknown technology "warp"/);
    expect(() => sim.deserialize(mutate((s) => { s.civs['civ:humanity'].upgrades.education.level = 2.5; }))).toThrow(/whole number/);
    expect(() => sim.deserialize(mutate((s) => { s.civs['civ:humanity'].upgrades.teleport = { level: 1, building: null }; }))).toThrow(/unknown upgrade "teleport"/);
    expect(() => sim.deserialize(mutate((s) => { s.player.civId = 'civ:ghost'; }))).toThrow(/player\.civId/);
    expect(() => sim.deserialize(mutate((s) => { s.history.series.gdp.pop(); }))).toThrow(/history\.series\.gdp/);
    expect(() => sim.deserialize(mutate((s) => { s.scenarioId = 'atlantis'; }))).toThrow(/not a known scenario/);
  });
});
