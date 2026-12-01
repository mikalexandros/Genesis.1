import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import * as B from '../../src/sim/data/balance';
import { DISASTERS, findDisaster } from '../../src/sim/data/disasters';
import { civStats } from '../../src/sim/stats/modifiers';
import { evaluate, refreshDerived } from '../../src/sim/systems/conditions';
import { hazardChance, lossFraction } from '../../src/sim/systems/disasters';
import { equilibriumWarming } from '../../src/sim/systems/environment';
import type { GameEvent } from '../../src/sim/types';
import { civOf, expectSane } from './helpers';

const CIV = 'civ:humanity';

describe('carbon stock and lagged warming', () => {
  it('the pre-industrial world is in balance; the modern one is committed to more warming than it has seen', () => {
    const early = sim.createGame({ scenarioId: 'civilization' });
    sim.advance(early, 3000);
    expect(civOf(early).environment.co2ppm).toBeCloseTo(280, 6);
    expect(civOf(early).environment.climateAnomalyC).toBe(0);
    expect(civOf(early).environment.seaLevelM).toBe(0);

    const env = civOf(sim.createGame({ scenarioId: 'modern' })).environment;
    expect(env.co2ppm).toBe(425);
    expect(equilibriumWarming(280)).toBe(0);
    expect(equilibriumWarming(560)).toBeCloseTo(B.CLIMATE_SENSITIVITY_C, 12);
    expect(equilibriumWarming(env.co2ppm)).toBeGreaterThan(env.climateAnomalyC + 0.2);
    expect(sim.bodyInfo(sim.createGame({ scenarioId: 'modern' }), 'sol:earth').current.co2ppm).toBe(425);
  });

  it('burning fossil fuel adds to the stock at a realistic rate', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const rates = evaluate(civOf(s)).rates;
    const net = rates.co2Emissions - rates.co2Drawdown * (425 - 280);
    expect(net).toBeGreaterThan(1.5);
    expect(net).toBeLessThan(4);
    sim.advance(s, 10);
    const env = civOf(s).environment;
    expect(env.co2ppm).toBeGreaterThan(425 + 15);
    expect(env.co2ppm).toBeLessThan(425 + 45);
    // About +0.2…0.35 °C per decade at first.
    expect(env.climateAnomalyC).toBeGreaterThan(1.3 + 0.15);
    expect(env.climateAnomalyC).toBeLessThan(1.3 + 0.4);
  });

  it('warming continues after emissions stop, then follows the stock down; the sea is slower still', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    // Replace fossil energy overnight: nothing is added to the stock any more.
    for (const id of ['storage', 'smart-grid', 'smr', 'fusion', 'helium3', 'stellar-power']) civ.research.completed.push(id);
    refreshDerived(civ);
    expect(civStats(civ).cleanEnergy).toBe(1);
    expect(evaluate(civ).rates.co2Emissions).toBe(0);
    const t0 = civ.environment.climateAnomalyC;
    const series: { co2: number; t: number; sea: number }[] = [];
    for (let i = 0; i < 60; i++) {
      sim.advance(s, 2);
      series.push({ co2: civ.environment.co2ppm, t: civ.environment.climateAnomalyC, sea: civ.environment.seaLevelM });
    }
    // The stock falls from the first year…
    expect(series[0].co2).toBeLessThan(425);
    for (let i = 1; i < series.length; i++) expect(series[i].co2).toBeLessThanOrEqual(series[i - 1].co2);
    // …but the temperature keeps rising for a while before it turns.
    expect(series[0].t).toBeGreaterThan(t0 + 0.02);
    const peak = series.reduce((m, x) => Math.max(m, x.t), 0);
    const at = series.findIndex((x) => x.t === peak);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(series.length - 2);
    expect(peak).toBeLessThan(equilibriumWarming(425));
    expect(series[series.length - 1].t).toBeLessThan(peak - 0.1);
    // The sea is still rising after the air has begun to cool.
    expect(series[at + 2].sea).toBeGreaterThan(series[at].sea);
    expectSane(s);
  });

  it('the temperature lags the stock: a sudden doubling takes decades to arrive', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    civ.environment.co2ppm = 560;
    sim.advance(s, B.CLIMATE_LAG_YEARS);
    // After one lag time about 63 % of the committed warming is there (a little less: the stock is draining).
    const share = civ.environment.climateAnomalyC / B.CLIMATE_SENSITIVITY_C;
    expect(share).toBeGreaterThan(0.55);
    expect(share).toBeLessThan(0.65);
    expect(civ.environment.seaLevelM).toBeGreaterThan(0);
    expect(civ.environment.seaLevelM).toBeLessThan(0.1);
  });

  it('sea level follows the temperature over centuries and reaches the planet view', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const sea0 = civOf(s).environment.seaLevelM;
    sim.advance(s, 50);
    const env = civOf(s).environment;
    expect(env.seaLevelM).toBeGreaterThan(sea0 + 0.1);
    expect(env.seaLevelM).toBeLessThan(sea0 + 0.6);
    expect(sim.bodyVisual(s, 'sol:earth').seaLevelM).toBe(env.seaLevelM);
    expect(sim.bodyInfo(s, 'sol:earth').current.seaLevelM).toBe(env.seaLevelM);
    for (const key of ['co2ppm', 'seaLevelM', 'fossilDepletion', 'mineralDepletion', 'foodReserve', 'unrest']) {
      expect(s.history.series[key].length, key).toBe(s.history.ages.length);
    }
    expect(s.history.series.co2ppm[0]).toBe(425);
  });

  it('carbon drawdown technology and environment spending pull the stock down', () => {
    const idle = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(idle);
    civ.environment.co2ppm = 500;
    sim.advance(idle, 30);
    expect(civ.environment.co2ppm).toBeLessThan(300);
    const rate = (share: number): number => {
      const s = sim.createGame({ scenarioId: 'modern' });
      sim.applyCommand(s, { type: 'policy.set', civId: CIV, policy: 'environment', share });
      return evaluate(civOf(s)).rates.co2Drawdown;
    };
    expect(rate(0.4)).toBeGreaterThan(rate(0.15) * 1.8);
    expect(rate(0.05)).toBeLessThan(rate(0.15));
  });
});

describe('disasters', () => {
  it('the hazard table is consistent', () => {
    expect(DISASTERS.length).toBeGreaterThanOrEqual(6);
    expect(DISASTERS.reduce((a, d) => a + d.chance, 0)).toBeCloseTo(0.25, 10);
    for (const d of DISASTERS) expect(d.text.length).toBeGreaterThan(10);
  });

  it('a warmer world and a higher sea bring more floods, droughts, storms and fires — not more earthquakes', () => {
    const cool = { pollution: 0, co2ppm: 280, climateAnomalyC: 0, seaLevelM: 0, biodiversity: 1, resourceDepletion: 0 };
    const hot = { ...cool, climateAnomalyC: 3, seaLevelM: 1 };
    for (const id of ['drought', 'flood', 'storm', 'wildfire']) {
      const d = findDisaster(id)!;
      expect(hazardChance(d, hot), id).toBeGreaterThan(hazardChance(d, cool) * 1.8);
    }
    for (const id of ['earthquake', 'volcano']) expect(hazardChance(findDisaster(id)!, hot)).toBe(hazardChance(findDisaster(id)!, cool));
    const flood = findDisaster('flood')!;
    expect(hazardChance(flood, { ...cool, seaLevelM: 1 })).toBeGreaterThan(hazardChance(flood, cool) * 1.4);

    const s = sim.createGame({ scenarioId: 'modern' });
    const v0 = sim.societyView(s, CIV)!;
    expect(v0.hazards.length).toBe(DISASTERS.length);
    for (const h of v0.hazards) expect(h.ratePerYear).toBeGreaterThanOrEqual(h.baselineRatePerYear);
    const drought0 = v0.hazards.find((h) => h.id === 'drought')!;
    expect(drought0.ratePerYear).toBeGreaterThan(drought0.baselineRatePerYear * 1.5);
    civOf(s).environment.climateAnomalyC = 4;
    const drought1 = sim.societyView(s, CIV)!.hazards.find((h) => h.id === 'drought')!;
    expect(drought1.ratePerYear).toBeGreaterThan(drought0.ratePerYear * 1.5);
    expect(drought1.typicalLoss).toBeGreaterThan(drought0.typicalLoss * 1.3);
  });

  it('over many seeds, disasters really are more frequent in a hot world', () => {
    const count = (anomaly: number): number => {
      let n = 0;
      for (let seed = 0; seed < 30; seed++) {
        const s = sim.createGame({ scenarioId: 'civilization', seed: `hz${seed}` });
        const civ = civOf(s);
        for (let i = 0; i < 40; i++) {
          // Hold the climate fixed so that only the roll decides.
          civ.environment.climateAnomalyC = anomaly;
          civ.environment.co2ppm = 280 * Math.pow(2, anomaly / B.CLIMATE_SENSITIVITY_C);
          n += sim.advance(s, 50).filter((e) => e.kind === 'disaster' && !/pidemic|lague/.test(e.title)).length;
        }
      }
      return n;
    };
    const cool = count(0);
    const hot = count(4);
    // 1200 rolls each: 25 % against about 59 %.
    expect(cool).toBeGreaterThan(230);
    expect(cool).toBeLessThan(370);
    expect(hot).toBeGreaterThan(cool * 1.7);
  });

  it('preparedness cuts the losses of the same event', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const quake = findDisaster('earthquake')!;
    const before = lossFraction(quake, civStats(civ), civ.environment, 0.8);
    civ.upgrades['disaster-preparedness'].level += 5;
    refreshDerived(civ);
    const after = lossFraction(quake, civStats(civ), civ.environment, 0.8);
    expect(after / before).toBeCloseTo(0.93 ** 5, 6);
    // Climate-driven hazards hit harder in a hot world; an earthquake does not care.
    const storm = findDisaster('storm')!;
    const hot = { ...civ.environment, climateAnomalyC: 4 };
    expect(lossFraction(storm, civStats(civ), hot, 0.8)).toBeGreaterThan(lossFraction(storm, civStats(civ), civ.environment, 0.8) * 1.3);
    expect(lossFraction(quake, civStats(civ), hot, 0.8)).toBe(after);
  });

  it('events report exactly what they destroyed, and the same seed gives the same disasters', () => {
    const run = (seed: string): GameEvent[] => {
      const s = sim.createGame({ scenarioId: 'modern', seed });
      const events: GameEvent[] = [];
      for (let i = 0; i < 300; i++) events.push(...sim.advance(s, 1).filter((e) => e.kind === 'disaster'));
      return events;
    };
    const a = run('alpha');
    expect(a.length).toBeGreaterThan(40);
    expect(run('alpha')).toEqual(a);
    expect(run('beta').map((e) => `${e.age}${e.title}`)).not.toEqual(a.map((e) => `${e.age}${e.title}`));
    expect(new Set(a.map((e) => e.title)).size).toBeGreaterThanOrEqual(5);
    for (const e of a) {
      expect(e.consequences![0]).toMatch(/^Population −/);
      if (!/pidemic|lague/.test(e.title)) expect(e.consequences![1]).toMatch(/^Treasury /);
    }
    expect(a.some((e) => e.title === 'Great wildfires' && e.consequences!.some((c) => c.startsWith('Biodiversity −')))).toBe(true);
  });

  it('stored food is what stands between a failed harvest and a famine', () => {
    // The same harvest failure (same seed, same world at the limit of its land) with different granaries.
    type Stores = 'empty' | 'ancient' | 'modern';
    const outcome = (stores: Stores, seed: number) => {
      const s = sim.createGame({ scenarioId: 'civilization', seed: `dr${seed}` });
      const civ = civOf(s);
      if (stores === 'modern') for (const id of ['canals', 'railways', 'refrigeration', 'containers']) civ.research.completed.push(id);
      refreshDerived(civ);
      civ.population = civ.derived.foodSupply;
      const view = sim.economyView(s, CIV)!;
      civ.resources.foodReserve = stores === 'empty' ? 0 : view.food.reserveCapacityYears;
      refreshDerived(civ);
      const events = sim.advance(s, 60);
      const failure = events.find((e) => e.consequences?.some((c) => c.startsWith('Failed harvests')));
      if (!failure) return null;
      const famine = events.find((e) => e.title === 'Famine' && e.age >= failure.age);
      return {
        capacity: view.food.reserveCapacityYears,
        fromStores: failure.consequences!.some((c) => c.startsWith('Food reserves −')),
        deaths: parseFloat(failure.consequences![0].replace('Population −', '')),
        famineAfter: famine ? famine.age - failure.age : null,
        text: failure.consequences!.find((c) => c.startsWith('Failed harvests'))!,
      };
    };
    let seed = 0;
    while (outcome('empty', seed) === null) seed++;
    const empty = outcome('empty', seed)!;
    const ancient = outcome('ancient', seed)!;
    const modern = outcome('modern', seed)!;
    expect(empty.text).toBe('Failed harvests for 5 years: Food production −20%');
    // Nothing in store: famine at once, and the disaster itself kills more.
    expect(empty.fromStores).toBe(false);
    expect(empty.famineAfter).not.toBeNull();
    expect(empty.famineAfter!).toBeLessThan(0.01);
    // Clay jars and granaries (about eight months of food) soften the blow but cannot last five bad years.
    expect(ancient.capacity).toBeLessThan(1);
    expect(ancient.fromStores).toBe(true);
    expect(ancient.deaths).toBeLessThan(empty.deaths);
    expect(ancient.famineAfter).not.toBeNull();
    expect(ancient.famineAfter!).toBeGreaterThanOrEqual(empty.famineAfter!);
    expect(ancient.famineAfter!).toBeLessThan(5);
    // Canals, railways, refrigeration and container shipping hold enough to ride it out.
    expect(modern.capacity).toBeGreaterThan(1.4);
    expect(modern.famineAfter).toBeNull();
  });
});
