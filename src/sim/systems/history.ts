/** Statistics time series: era-paced sampling with decimation of old samples (bounded forever). */
import type { CivState, GameState } from '../types';
import * as balanceData from '../data/balance';
import * as erasData from '../data/eras';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { HISTORY_MAX_SAMPLES, HISTORY_SAMPLE_PACES } = balanceData;
const { eraById } = erasData;

export const HISTORY_SERIES = [
  'population', 'gdp', 'treasury', 'researchRate', 'energySupplyW', 'energyDemandW', 'pollution',
  'climateAnomalyC', 'biodiversity', 'resourceDepletion', 'developmentIndex', 'stability', 'health',
  'education', 'qualityOfLife', 'growthRate', 'gdpPerCapita',
  'urbanisation', 'unrest', 'migrationPressure', 'co2ppm', 'seaLevelM', 'fossilDepletion', 'mineralDepletion',
  'foodReserve', 'sectorAgriculture', 'sectorIndustry', 'sectorServices',
] as const;
export type HistorySeries = (typeof HISTORY_SERIES)[number];

/** Appends one sample to every series (named properties: this runs on every sub-step). */
function sample(civ: CivState, s: Record<string, number[]>): void {
  const d = civ.derived, env = civ.environment, idx = civ.indices, res = civ.resources;
  (s.population ??= []).push(civ.population);
  (s.gdp ??= []).push(d.gdp);
  (s.treasury ??= []).push(civ.treasury);
  (s.researchRate ??= []).push(d.researchRate);
  (s.energySupplyW ??= []).push(d.energySupplyW);
  (s.energyDemandW ??= []).push(d.energyDemandW);
  (s.pollution ??= []).push(env.pollution);
  (s.climateAnomalyC ??= []).push(env.climateAnomalyC);
  (s.biodiversity ??= []).push(env.biodiversity);
  (s.resourceDepletion ??= []).push(env.resourceDepletion);
  (s.developmentIndex ??= []).push(d.developmentIndex);
  (s.stability ??= []).push(idx.stability);
  (s.health ??= []).push(idx.health);
  (s.education ??= []).push(idx.education);
  (s.qualityOfLife ??= []).push(idx.qualityOfLife);
  (s.growthRate ??= []).push(d.growthRate);
  (s.gdpPerCapita ??= []).push(d.gdpPerCapita);
  (s.urbanisation ??= []).push(civ.society.urbanisation);
  (s.unrest ??= []).push(civ.society.unrest);
  (s.migrationPressure ??= []).push(d.migrationPressure);
  (s.co2ppm ??= []).push(env.co2ppm);
  (s.seaLevelM ??= []).push(env.seaLevelM);
  (s.fossilDepletion ??= []).push(res.fossilDepletion);
  (s.mineralDepletion ??= []).push(res.mineralDepletion);
  (s.foodReserve ??= []).push(res.foodReserve);
  (s.sectorAgriculture ??= []).push(d.sectors.agriculture);
  (s.sectorIndustry ??= []).push(d.sectors.industry);
  (s.sectorServices ??= []).push(d.sectors.services);
}

export function emptyHistory(): GameState['history'] {
  const series: Record<string, number[]> = {};
  for (const key of HISTORY_SERIES) series[key] = [];
  return { ages: [], series };
}

/** Drop every second sample of the older half; the first sample always survives. */
function decimate(history: GameState['history']): void {
  const half = history.ages.length >> 1;
  const compact = (values: number[]): void => {
    let w = 0;
    for (let i = 0; i < values.length; i++) if (i >= half || i % 2 === 0) values[w++] = values[i];
    values.length = w;
  };
  compact(history.ages);
  for (const key of Object.keys(history.series)) compact(history.series[key]);
}

export function recordHistory(state: GameState, civ: CivState, force = false): void {
  const h = state.history;
  const last = h.ages.length ? h.ages[h.ages.length - 1] : -Infinity;
  if (!force && state.age - last < eraById(civ.era).paceYears * HISTORY_SAMPLE_PACES) return;
  h.ages.push(state.age);
  sample(civ, h.series);
  if (h.ages.length > HISTORY_MAX_SAMPLES) decimate(h);
}
