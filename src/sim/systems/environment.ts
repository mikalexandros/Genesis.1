/**
 * Pollution, the carbon stock with lagged warming, sea level, biodiversity and the depletion of
 * fossil fuels and minerals.
 */
import * as mathLib from '../../core/math';
import type { CivState } from '../types';
import * as balanceData from '../data/balance';
import type { Stats } from '../stats/modifiers';
import { fossilShare } from './energy';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, integrateLeaky, relax } = mathLib;
const B = { ...balanceData };

export interface EnvironmentRates {
  /** Pollution index added per year. */
  emissions: number;
  /** ppm of CO2 added per year by fossil energy. */
  co2Emissions: number;
  /** Share of the excess CO2 drawn down per year. */
  co2Drawdown: number;
  /** 0..1 share of the biosphere displaced by land use. */
  landPressure: number;
  biodiversityTarget: number;
  /** Share of the remaining fossil fuels / minerals consumed per year. */
  fossilDepletion: number;
  mineralDepletion: number;
}

export function landPressure(S: Stats, population: number): number {
  return 1 - Math.exp(-B.LAND_PRESSURE_K * (population / 1e10) * S.landUse);
}

/** Warming the atmosphere is committed to at a CO2 concentration, °C. */
export function equilibriumWarming(co2ppm: number): number {
  return Math.max(0, B.CLIMATE_SENSITIVITY_C * Math.log2(Math.max(B.CO2_BASE_PPM, co2ppm) / B.CO2_BASE_PPM));
}

export function environmentRates(S: Stats, civ: CivState, gdp: number, industryOutput: number, energyUsedW: number): EnvironmentRates {
  const env = civ.environment;
  const fossil = fossilShare(S);
  const scale = Math.max(0, gdp) / B.REFERENCE_GDP;
  const land = landPressure(S, civ.population);
  const fossilTW = (energyUsedW / 1e12) * fossil;
  return {
    emissions: B.EMISSION_BASE * Math.pow(scale, B.EMISSION_GDP_EXPONENT) * S.emissions
      * (B.EMISSION_NON_FOSSIL + (1 - B.EMISSION_NON_FOSSIL) * fossil),
    co2Emissions: B.CO2_PPM_PER_FOSSIL_TW * fossilTW,
    co2Drawdown: B.CO2_DRAWDOWN * S.carbonSink,
    landPressure: land,
    biodiversityTarget: clamp(
      1 - 0.9 * land - 0.2 * Math.min(1.5, env.pollution) - 0.06 * Math.max(0, env.climateAnomalyC), 0.02, 1),
    fossilDepletion: B.FOSSIL_DEPLETION * Math.pow(fossilTW / 10, B.DEPLETION_EXPONENT) * Math.sqrt(S.resourceUse),
    mineralDepletion: B.MINERAL_DEPLETION * Math.pow(Math.max(0, industryOutput) / B.REFERENCE_INDUSTRY, B.DEPLETION_EXPONENT)
      * S.resourceUse * (1 - S.recycling),
  };
}

export function stepEnvironment(civ: CivState, r: EnvironmentRates, dt: number): void {
  const env = civ.environment;
  const res = civ.resources;
  env.pollution = clamp(integrateLeaky(env.pollution, r.emissions, B.POLLUTION_DECAY, dt), 0, 5);

  // Carbon stock first; the temperature then relaxes toward what the mean stock of the step commits it to.
  const excess = Math.max(0, env.co2ppm - B.CO2_BASE_PPM);
  const next = clamp(integrateLeaky(excess, r.co2Emissions, r.co2Drawdown, dt), 0, 5000);
  const committed = equilibriumWarming(B.CO2_BASE_PPM + 0.5 * (excess + next));
  env.co2ppm = B.CO2_BASE_PPM + next;
  const before = env.climateAnomalyC;
  env.climateAnomalyC = clamp(relax(before, committed, 1 / B.CLIMATE_LAG_YEARS, dt), 0, 15);
  env.seaLevelM = clamp(
    relax(env.seaLevelM, B.SEA_LEVEL_EQ_M_PER_C * 0.5 * (before + env.climateAnomalyC), 1 / B.SEA_LEVEL_LAG_YEARS, dt), 0, 70);

  const rate = r.biodiversityTarget < env.biodiversity ? B.RATE_BIODIVERSITY_LOSS : B.RATE_BIODIVERSITY_RECOVERY;
  env.biodiversity = clamp(relax(env.biodiversity, r.biodiversityTarget, rate, dt), 0, 1);

  res.fossilDepletion = clamp(1 - (1 - res.fossilDepletion) * Math.exp(-r.fossilDepletion * dt), 0, 1);
  res.mineralDepletion = clamp(1 - (1 - res.mineralDepletion) * Math.exp(-r.mineralDepletion * dt), 0, 1);
  env.resourceDepletion = 0.5 * (res.fossilDepletion + res.mineralDepletion);
}
