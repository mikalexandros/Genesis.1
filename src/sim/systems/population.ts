/** Food, reserves, carrying capacity and generalised-logistic population growth. */
import * as mathLib from '../../core/math';
import type { CivState } from '../types';
import * as balanceData from '../data/balance';
import type { Stats } from '../stats/modifiers';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, smoothstep, softMin } = mathLib;
const B = { ...balanceData };

const MIN_POPULATION = 1000;

/** 0..1 multiplier on harvests: climate, pollution and a degraded biosphere all cut them. */
export function harvestFactor(env: CivState['environment'], climateLoss: number): number {
  const climate = 1 - Math.min(0.7, 2 * climateLoss);
  const pollution = 1 - 0.08 * Math.min(1.5, env.pollution);
  const ecosystem = 0.7 + 0.3 * env.biodiversity;
  return climate * pollution * ecosystem;
}

/** People that can be fed. */
export function foodSupply(S: Stats, harvest: number): number {
  return B.FOOD_BASE * S.foodYield * harvest;
}

/** Years of consumption the granaries can hold. */
export function reserveCapacity(S: Stats): number {
  return Math.min(B.FOOD_RESERVE_MAX_YEARS, B.FOOD_RESERVE_YEARS * S.foodStorage);
}

/** Change of the food reserve, in years of consumption per year: the surplus (or deficit) of the harvest. */
export function reserveFlow(food: number, population: number): number {
  return clamp(food / Math.max(1, population) - 1, -1, 0.5);
}

/** Share of the population going hungry: the harvest deficit, once the reserves are (nearly) gone. */
export function effectiveShortage(food: number, population: number, reserveYears: number): number {
  const raw = Math.max(0, Math.min(1, 1 - food / Math.max(1, population)));
  return raw * (1 - smoothstep(0, 0.08, reserveYears));
}

export function stepReserve(reserve: number, flow: number, capacity: number, dt: number): number {
  return clamp(reserve + flow * dt, 0, capacity);
}

/** Share of settlement capacity lost to the rising sea. */
export function coastalLoss(S: Stats, seaLevelM: number): number {
  return Math.min(0.3, B.COAST_LOSS_PER_M * Math.max(0, seaLevelM) * S.climateDamage);
}

export function habitatCapacity(S: Stats, seaLevelM: number): number {
  return B.HABITAT_BASE * S.habitat * (1 - coastalLoss(S, seaLevelM));
}

export function carryingCapacity(food: number, habitat: number): number {
  return Math.max(MIN_POPULATION, softMin(food, habitat));
}

/** Intrinsic growth rate before crowding: fertility × health × stability × demographic transition. */
export function intrinsicGrowth(S: Stats, idx: CivState['indices'], urbanisation: number): number {
  const transition = Math.max(0.08,
    1 - B.TRANSITION_EDUCATION * idx.education - B.TRANSITION_QUALITY * idx.qualityOfLife - B.TRANSITION_URBAN * urbanisation);
  return B.GROWTH_MAX * S.fertility * (0.3 + idx.health) * (0.75 + 0.25 * idx.stability) * transition;
}

/** Above capacity the population falls at least this fast, however low the birth rate. */
function effectiveRate(population: number, capacity: number, r: number): number {
  return population > capacity ? Math.max(r, 0.01) : r;
}

/** Fractional growth per year (negative above carrying capacity). */
export function growthRate(population: number, capacity: number, r: number): number {
  const x = population / capacity;
  return effectiveRate(population, capacity, r) * (1 - Math.pow(x, B.GROWTH_SHAPE));
}

/** Closed-form solution of dP/dt = r·P·(1 − (P/K)^ν) over `dt` — exact for any step size. */
export function stepPopulation(population: number, capacity: number, r: number, dt: number): number {
  const nu = B.GROWTH_SHAPE;
  const rate = effectiveRate(population, capacity, r);
  const u = Math.pow(capacity / population, nu);
  const denom = 1 + (u - 1) * Math.exp(-rate * nu * dt);
  const next = capacity / Math.pow(denom, 1 / nu);
  return Number.isFinite(next) ? Math.max(MIN_POPULATION, next) : population;
}
