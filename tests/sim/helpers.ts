/** Test-only helpers: a simple autopilot policy and state sanity checks. */
import { expect } from 'vitest';
import { sim } from '../../src/sim';
import { CE_EPOCH_AGE, type CivState, type GameState } from '../../src/sim/types';

export function civOf(state: GameState): CivState {
  const civ = sim.playerCiv(state);
  if (!civ) throw new Error('no player civilization');
  return civ;
}

export function paceOf(state: GameState): number {
  const era = sim.eras.find((e) => e.id === civOf(state).era);
  if (!era) throw new Error('unknown era');
  return era.paceYears;
}

export function yearOf(state: GameState): number {
  return state.age - CE_EPOCH_AGE;
}

/** Start every upgrade that can be started, cheapest first. Research is left to auto-selection. */
export function buyAffordable(state: GameState): number {
  const civ = civOf(state);
  let started = 0;
  const views = sim.upgradeViews(state, civ.id).filter((v) => v.canStart).sort((a, b) => (a.nextCost ?? 0) - (b.nextCost ?? 0));
  for (const v of views) {
    if (sim.applyCommand(state, { type: 'upgrade.start', civId: civ.id, upgradeId: v.def.id }).ok) started++;
  }
  return started;
}

/** Run the autopilot for `years`, acting four times per era pace. `until` may stop the run early. */
export function autopilot(state: GameState, years: number, until?: (s: GameState) => boolean): void {
  const end = state.age + years;
  while (state.age < end - 1e-6) {
    buyAffordable(state);
    sim.advance(state, Math.min(end - state.age, paceOf(state) * 0.25));
    if (until?.(state)) return;
  }
}

function walk(value: unknown, path: string, visit: (n: number, path: string) => void): void {
  if (typeof value === 'number') visit(value, path);
  else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, visit));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, visit);
  }
}

/** Every number in the state is finite and the main quantities are in sane ranges. */
export function expectSane(state: GameState): void {
  const badPaths: string[] = [];
  walk(state, 'state', (n, path) => {
    if (!Number.isFinite(n)) badPaths.push(path);
  });
  expect(badPaths).toEqual([]);
  const civ = civOf(state);
  expect(civ.population).toBeGreaterThan(1000);
  expect(civ.population).toBeLessThan(1e13);
  expect(civ.treasury).toBeGreaterThanOrEqual(0);
  for (const v of Object.values(civ.indices)) {
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
  }
  const env = civ.environment;
  expect(env.pollution).toBeGreaterThanOrEqual(0);
  expect(env.pollution).toBeLessThanOrEqual(5);
  expect(env.climateAnomalyC).toBeGreaterThanOrEqual(0);
  expect(env.climateAnomalyC).toBeLessThanOrEqual(15);
  expect(env.biodiversity).toBeGreaterThanOrEqual(0);
  expect(env.biodiversity).toBeLessThanOrEqual(1);
  expect(env.resourceDepletion).toBeGreaterThanOrEqual(0);
  expect(env.resourceDepletion).toBeLessThanOrEqual(1);
  const d = civ.derived;
  expect(d.gdp).toBeGreaterThan(0);
  expect(d.energySupplyW).toBeGreaterThan(0);
  expect(d.carryingCapacity).toBeGreaterThan(0);
  expect(Math.abs(d.growthRate)).toBeLessThan(0.2);
}
