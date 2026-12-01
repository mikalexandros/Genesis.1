import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { HISTORY_MAX_SAMPLES, LOG_MAX_MINOR } from '../../src/sim/data/balance';
import { HISTORY_SERIES } from '../../src/sim/systems/history';
import type { GameState } from '../../src/sim/types';
import { autopilot, civOf, expectSane, yearOf } from './helpers';
import { foundSettlement } from '../../src/sim/space/model';

const PLAYABLE = ['prehistoric', 'civilization', 'modern', 'future'];

function rel(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(1e-12, Math.abs(b));
}

describe('step-size robustness', () => {
  const spans: Record<string, number> = { prehistoric: 6000, civilization: 400, modern: 40, future: 60 };
  for (const id of PLAYABLE) {
    it(`${id}: one big step matches many small steps within 2 %`, () => {
      const big = sim.createGame({ scenarioId: id });
      const small = sim.createGame({ scenarioId: id });
      const n = 4000;
      sim.advance(big, spans[id]);
      for (let i = 0; i < n; i++) sim.advance(small, spans[id] / n);
      const a = civOf(big);
      const b = civOf(small);
      // float64 resolution at 1.4e10 years is ~2e-6; thousands of additions may drift by a few thousandths.
      expect(Math.abs(big.age - small.age)).toBeLessThan(0.02);
      expect(a.research.completed).toEqual(b.research.completed);
      expect(rel(a.population, b.population)).toBeLessThan(0.02);
      expect(rel(a.treasury, b.treasury)).toBeLessThan(0.02);
      expect(rel(a.derived.gdp, b.derived.gdp)).toBeLessThan(0.02);
      expect(rel(a.derived.researchRate, b.derived.researchRate)).toBeLessThan(0.02);
      expect(rel(a.derived.energySupplyW, b.derived.energySupplyW)).toBeLessThan(0.02);
      for (const k of ['health', 'education', 'stability', 'qualityOfLife'] as const) {
        expect(Math.abs(a.indices[k] - b.indices[k])).toBeLessThan(0.02);
      }
      expect(Math.abs(a.environment.pollution - b.environment.pollution)).toBeLessThan(0.02);
      expect(Math.abs(a.environment.climateAnomalyC - b.environment.climateAnomalyC)).toBeLessThan(0.03);
      expect(Math.abs(a.environment.biodiversity - b.environment.biodiversity)).toBeLessThan(0.02);
      expect(Math.abs(a.environment.resourceDepletion - b.environment.resourceDepletion)).toBeLessThan(0.02);
    });
  }

  it('ignores zero, negative and non-finite steps', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const text = sim.serialize(s);
    for (const dt of [0, -5, NaN, Infinity]) expect(sim.advance(s, dt)).toEqual([]);
    expect(sim.serialize(s)).toBe(text);
  });

  it('survives absurdly large steps', () => {
    for (const id of PLAYABLE) {
      const s = sim.createGame({ scenarioId: id });
      sim.advance(s, 100_000);
      expectSane(s);
    }
    // 400,000 simulated years in one go: a sanity check, not a benchmark (the next test is the benchmark).
  }, 30_000);

  it('advances 500 simulated years in a few milliseconds', () => {
    // Native (bundled) cost is about 3 ms; the bound is loose because the test runner's module
    // transform and a shared CI machine add overhead.
    const times: number[] = [];
    // Two untimed warm-up runs first: run alone, the first runs measure the JIT compiling the step path, not the step.
    for (let i = 0; i < 11; i++) {
      const s = sim.createGame({ scenarioId: 'modern' });
      const t = performance.now();
      sim.advance(s, 500);
      if (i >= 2) times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(25);
  });

  it('…also with several settlements, orbital infrastructure and missions in flight (Phase 6)', () => {
    const at = (bodyId: string) => ({ systemId: 'sol', bodyId });
    const times: number[] = [];
    // Two untimed warm-up runs, as above.
    for (let i = 0; i < 11; i++) {
      const s = sim.createGame({ scenarioId: 'modern' });
      const civ = civOf(s);
      for (const b of ['sol:earth:moon', 'sol:mars', 'sol:jupiter:callisto', 'sol:jupiter:ganymede', 'sol:saturn:titan']) foundSettlement(s, civ, b, 'outpost', { missionId: 0 }, 40, s.age);
      for (const [mission, bodyId, payload] of [['probe-orbiter', 'sol:saturn'], ['probe-flyby', 'sol:neptune'], ['satellite', 'sol:earth', 'comms-constellation'], ['space-station', 'sol:earth', 'space-station']] as const) {
        expect(sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission, target: at(bodyId), payload }).ok).toBe(true);
      }
      const t = performance.now();
      sim.advance(s, 500);
      if (i >= 2) times.push(performance.now() - t);
      expect(s.space.missions.every((m) => m.status === 'completed' || m.status === 'failed')).toBe(true);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(25);
  });
});

function maxOf(values: number[]): number {
  return values.reduce((m, v) => Math.max(m, v), -Infinity);
}

function expectBounded(state: GameState): void {
  const h = state.history;
  expect(h.ages.length).toBeLessThanOrEqual(HISTORY_MAX_SAMPLES);
  for (const key of HISTORY_SERIES) expect(h.series[key].length, key).toBe(h.ages.length);
  for (let i = 1; i < h.ages.length; i++) expect(h.ages[i]).toBeGreaterThan(h.ages[i - 1]);
  expect(state.log.filter((e) => e.severity !== 'major').length).toBeLessThanOrEqual(LOG_MAX_MINOR + 50);
  for (let i = 1; i < state.log.length; i++) {
    expect(state.log[i].id).toBeGreaterThan(state.log[i - 1].id);
    expect(state.log[i].age).toBeGreaterThanOrEqual(state.log[i - 1].age);
  }
}

describe('long autopilot runs', () => {
  it('prehistoric: 60,000 years, through the agricultural revolution into history', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    let checks = 0;
    autopilot(s, 60_000, (st) => {
      if (++checks % 40 === 0) expectSane(st);
      return false;
    });
    expectSane(s);
    expectBounded(s);
    const c = civOf(s);
    expect(sim.eras.find((e) => e.id === c.era)!.index).toBeGreaterThanOrEqual(5);
    expect(c.population).toBeGreaterThan(1e8);
    expect(s.log.some((e) => e.kind === 'era' && e.title.includes('Ancient'))).toBe(true);
    expect(maxOf(s.history.series.population)).toBeLessThan(1e12);
  });

  it('civilization: reaches the industrial era in a historically plausible window', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const start = s.age;
    autopilot(s, 9000, (st) => civOf(st).era === 'industrial');
    const years = s.age - start;
    expect(civOf(s).era).toBe('industrial');
    expect(years).toBeGreaterThan(5000);
    expect(years).toBeLessThan(7500);
    expectSane(s);
    // …with a recognisably pre-industrial world behind it.
    expect(civOf(s).population).toBeGreaterThan(2e8);
    expect(civOf(s).population).toBeLessThan(3e9);
    expect(civOf(s).environment.climateAnomalyC).toBeLessThan(0.2);
  });

  it('civilization: 8,000 years stay sane and bounded', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    let checks = 0;
    autopilot(s, 8000, (st) => {
      if (++checks % 100 === 0) expectSane(st);
      return false;
    });
    expectSane(s);
    expectBounded(s);
    expect(yearOf(s)).toBeCloseTo(4001, 0);
    expect(civOf(s).research.completed.length).toBeGreaterThan(40);
  });

  it('modern and future: 3,000 years stay sane and bounded', () => {
    for (const id of ['modern', 'future']) {
      const s = sim.createGame({ scenarioId: id });
      let checks = 0;
      autopilot(s, 3000, (st) => {
        if (++checks % 200 === 0) expectSane(st);
        return false;
      });
      expectSane(s);
      expectBounded(s);
      expect(civOf(s).research.completed.length).toBe(sim.techs.length);
      expect(civOf(s).era).toBe('interplanetary');
    }
  });

  it('an unattended civilization also stays sane for thousands of years', () => {
    for (const id of PLAYABLE) {
      const s = sim.createGame({ scenarioId: id });
      for (let i = 0; i < 50; i++) sim.advance(s, id === 'prehistoric' ? 1500 : 100);
      expectSane(s);
      expectBounded(s);
    }
  });
});

describe('history', () => {
  it('starts with one sample and records the required series', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(s.history.ages).toEqual([s.age]);
    for (const key of ['population', 'gdp', 'treasury', 'researchRate', 'energySupplyW', 'energyDemandW', 'pollution',
      'climateAnomalyC', 'biodiversity', 'developmentIndex', 'stability', 'health', 'education']) {
      expect(s.history.series[key].length, key).toBe(1);
    }
    expect(s.history.series.population[0]).toBe(civOf(s).population);
  });

  it('samples at an era-appropriate interval and decimates old samples', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    sim.advance(s, 20);
    const n = s.history.ages.length;
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(60);
    sim.advance(s, 2000);
    expectBounded(s);
    expect(s.history.ages[0]).toBe(s.startAge);
    expect(s.age - s.history.ages[s.history.ages.length - 1]).toBeLessThan(2);
    // Recent history is denser than ancient history.
    const ages = s.history.ages;
    expect(ages[ages.length - 1] - ages[ages.length - 2]).toBeLessThan(ages[1] - ages[0]);
  });
});
