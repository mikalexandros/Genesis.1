/**
 * Natural disasters. One roll per cell of an absolute time grid (a fraction of the era pace), so
 * the outcome does not depend on how `advance` is chunked. How often each hazard strikes depends
 * on the climate and the sea level; what it destroys depends on preparedness ("disaster losses"),
 * on the food in store and on the random magnitude.
 */
import { formatMoney, formatNumber, formatPercent, formatSigned } from '../../core/format';
import * as rngLib from '../../core/rng';
import type { CivState, GameEvent, GameState } from '../types';
import * as balanceData from '../data/balance';
import { DISASTERS, type DisasterSpec } from '../data/disasters';
import * as erasData from '../data/eras';
import type { Stats } from '../stats/modifiers';
import { emit } from './events';
import { conditionText, startCondition } from './ext';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { nextFloat } = rngLib;
const { DISASTER_GRID_PACES } = balanceData;
const { eraById } = erasData;

/** Probability that this hazard strikes in one roll. */
export function hazardChance(spec: DisasterSpec, env: CivState['environment']): number {
  return spec.chance * (1 + spec.climate * Math.max(0, env.climateAnomalyC) + spec.sea * Math.max(0, env.seaLevelM));
}

/** Base share of what exists that an event of this magnitude (0..1) destroys. */
export function lossFraction(spec: DisasterSpec, S: Stats, env: CivState['environment'], magnitude: number): number {
  const climate = spec.climate > 0 ? 1 + 0.25 * Math.max(0, env.climateAnomalyC) : 1;
  return Math.min(0.2, (0.002 + 0.02 * magnitude * magnitude) * S.disasterLoss * climate);
}

/** Years between two rolls for a civilization. */
export function disasterGridYears(civ: CivState): number {
  return eraById(civ.era).paceYears * DISASTER_GRID_PACES;
}

function strike(state: GameState, civ: CivState, S: Stats, spec: DisasterSpec, magnitude: number, out: GameEvent[]): void {
  const env = civ.environment;
  const fraction = lossFraction(spec, S, env, magnitude);
  const consequences: string[] = [];

  // Harvest failures are first met from the stores; what the stores cover costs fewer lives.
  const foodLoss = spec.food * fraction;
  const covered = Math.min(civ.resources.foodReserve, foodLoss);
  const relief = foodLoss > 0 ? 0.5 * (covered / foodLoss) : 0;
  const lives = Math.min(0.3, fraction * spec.lives * (1 - relief));
  const deaths = civ.population * lives;
  const damage = Math.min(civ.treasury, 2 * fraction * spec.wealth * civ.derived.gdp);
  civ.population -= deaths;
  civ.treasury -= damage;
  consequences.push(`Population ${formatPercent(-lives, { digits: 2 })}`, `Treasury ${formatMoney(-damage)}`);
  if (covered > 0) {
    civ.resources.foodReserve -= covered;
    consequences.push(`Food reserves ${formatSigned(-covered * 12, 2)} months of consumption`);
  }
  if (spec.harvestFailureFrom !== undefined && magnitude >= spec.harvestFailureFrom) {
    consequences.push(conditionText(civ, startCondition(state, civ, 'failed-harvests')));
  }
  if (spec.biodiversity > 0) {
    const lost = Math.min(env.biodiversity, spec.biodiversity * fraction);
    env.biodiversity -= lost;
    if (lost >= 5e-4) consequences.push(`Biodiversity ${formatSigned(-lost * 100, 2)} pts`);
  }
  if (spec.pollution > 0) {
    const added = spec.pollution * fraction;
    env.pollution = Math.min(5, env.pollution + added);
    if (added >= 5e-4) consequences.push(`Pollution ${formatSigned(added * 100, 2)} pts`);
  }
  emit(state, out, {
    kind: 'disaster', severity: fraction >= 0.01 ? 'notable' : 'info', icon: spec.icon,
    title: spec.name,
    text: `${spec.text}: disaster strikes ${civ.name} and about ${formatNumber(deaths, 'long', 2)} lives are lost.`,
    consequences,
    ref: { civId: civ.id, bodyId: civ.homeBodyId },
  });
}

export function stepDisasters(state: GameState, civ: CivState, S: Stats, ageBefore: number, out: GameEvent[]): void {
  const grid = disasterGridYears(civ);
  const cells = Math.min(8, Math.floor(state.age / grid) - Math.floor(ageBefore / grid));
  for (let i = 0; i < cells; i++) {
    // Always three draws per cell, so the stream stays aligned whatever happens.
    const which = nextFloat(state.rng);
    const magnitude = nextFloat(state.rng);
    nextFloat(state.rng);
    let cumulative = 0;
    for (const spec of DISASTERS) {
      cumulative += hazardChance(spec, civ.environment);
      if (which < cumulative) {
        strike(state, civ, S, spec, magnitude, out);
        break;
      }
    }
  }
}
