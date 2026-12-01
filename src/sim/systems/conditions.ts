/**
 * Evaluates a civilization: everything that follows from its state right now (CivDerived plus the
 * rates and targets the step functions integrate). Pure — a function of the non-derived state
 * only, which is what lets a loaded game recompute its caches and continue identically.
 */
import type { CivDerived, CivState } from '../types';
import * as erasData from '../data/eras';
import { civStats, invalidateStats, upkeepWeight, type Stats } from '../stats/modifiers';
import * as economyLib from './economy';
import * as energyLib from './energy';
import * as environmentLib from './environment';
import type { EnvironmentRates } from './environment';
import * as populationLib from './population';
import * as societyLib from './society';
import type { SocietyTargets } from './society';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
// (economy, energy, environment, population and society depend only on data and core: leaves of this module.)
const { eraById } = erasData;
const { climateLoss, grossIncome, potentialOutputPerCapita, researchRate, sectorTerms } = economyLib;
const { energyDemand, energySupply, sufficiency, throttle } = energyLib;
const { environmentRates } = environmentLib;
const {
  carryingCapacity, effectiveShortage, foodSupply, growthRate, habitatCapacity, harvestFactor, intrinsicGrowth,
  reserveCapacity, reserveFlow,
} = populationLib;
const { developmentIndex, societyTargets } = societyLib;

export interface Conditions {
  stats: Stats;
  derived: CivDerived;
  /** Intrinsic population growth rate before crowding. */
  intrinsicGrowth: number;
  /** 0..1 share of energy demand met. */
  sufficiency: number;
  foodShortage: number;
  energyShortage: number;
  /** 0..1 harvest multiplier (climate, pollution, biosphere). */
  harvest: number;
  /** People the settlements can house. */
  habitat: number;
  /** Food reserve: change per year and capacity, in years of consumption. */
  reserveFlow: number;
  reserveCapacity: number;
  /** Gross treasury income, ¤ per year. */
  grossIncome: number;
  targets: SocietyTargets;
  rates: EnvironmentRates;
}

export function evaluate(civ: CivState): Conditions {
  const S = civStats(civ);
  const pace = eraById(civ.era).paceYears;
  const P = Math.max(1, civ.population);
  const env = civ.environment;

  const loss = climateLoss(S, env.climateAnomalyC);
  const harvest = harvestFactor(env, loss);
  const food = foodSupply(S, harvest);
  const habitat = habitatCapacity(S, env.seaLevelM);
  const capacity = carryingCapacity(food, habitat);
  const r = intrinsicGrowth(S, civ.indices, civ.society.urbanisation);

  const terms = sectorTerms(S, civ, harvest);
  const total = terms.agriculture + terms.industry + terms.services;
  const potential = P * potentialOutputPerCapita(S, civ, loss, terms);
  const supply = energySupply(S, P, civ.resources.fossilDepletion);
  const demand = energyDemand(S, potential);
  const suff = sufficiency(supply, demand);
  const energyFactor = throttle(suff);
  const gdp = potential * energyFactor;
  const gdpPerCapita = gdp / P;
  const sectors = {
    agriculture: (gdp * terms.agriculture) / total,
    industry: (gdp * terms.industry) / total,
    services: (gdp * terms.services) / total,
  };

  // Phase 6: orbital infrastructure and settlements cost upkeep; worked off-world deposits add income.
  const space = civ.ext.space;
  const upkeep = (upkeepWeight(civ) * gdp) / pace + (space ? space.upkeep + ((space.upkeepShare ?? 0) * gdp) / pace : 0);
  const gross = grossIncome(S, gdp, civ.indices.stability, pace) + (space ? space.income : 0);
  const income = gross - upkeep;
  const foodShortage = effectiveShortage(food, P, civ.resources.foodReserve);
  const energyShortage = 1 - suff;
  const rates = environmentRates(S, civ, gdp, sectors.industry, Math.min(supply, demand));
  const targets = societyTargets(S, civ, {
    gdpPerCapita, foodShortage, energyShortage, austerity: income < 0 && civ.treasury <= 0, crowding: P / habitat,
  });

  return {
    stats: S,
    intrinsicGrowth: r,
    sufficiency: suff,
    foodShortage,
    energyShortage,
    harvest,
    habitat,
    reserveFlow: reserveFlow(food, P),
    reserveCapacity: reserveCapacity(S),
    grossIncome: gross,
    targets,
    rates,
    derived: {
      gdp,
      gdpPerCapita,
      income,
      upkeep,
      researchRate: researchRate(S, gdp, civ.indices.education, energyFactor),
      energySupplyW: supply,
      energyDemandW: demand,
      foodSupply: food,
      carryingCapacity: capacity,
      growthRate: growthRate(P, capacity, r),
      emissions: rates.emissions,
      developmentIndex: developmentIndex(civ.indices, gdpPerCapita),
      kardashev: Math.max(0, (Math.log10(Math.max(1, supply)) - 6) / 10),
      sectors,
      foodShortage,
      migrationPressure: targets.migrationPressure,
    },
  };
}

/** Refresh the cached derived values after a direct state change (new game, load, command). */
export function refreshDerived(civ: CivState): void {
  invalidateStats(civ);
  civ.derived = evaluate(civ).derived;
}
