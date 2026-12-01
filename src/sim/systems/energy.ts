/** Energy supply versus demand, and where the energy comes from. */
import * as mathLib from '../../core/math';
import * as balanceData from '../data/balance';
import type { Stats } from '../stats/modifiers';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp01, smoothstep } = mathLib;
const B = { ...balanceData };

/** Share of energy that comes from fossil fuels (0..1). */
export function fossilShare(S: Stats): number {
  return clamp01(S.fossil * (1 - S.cleanEnergy));
}

/** Shares of the three kinds of energy source; they sum to 1. */
export function energyMix(S: Stats): { fossil: number; clean: number; traditional: number } {
  const fossil = fossilShare(S);
  const clean = clamp01(S.cleanEnergy);
  return { fossil, clean, traditional: Math.max(0, 1 - fossil - clean) };
}

/** Share of a reserve that must be consumed before scarcity begins. */
export const SCARCITY_ONSET = 0.5;

/** 0 while a non-renewable is plentiful, rising to 1 as it runs out. */
export function scarcity(depletion: number): number {
  return smoothstep(SCARCITY_ONSET, 1, depletion);
}

/** Share of generating capacity lost because the fossil fuels it depends on are running out. */
export function fossilSupplyPenalty(S: Stats, fossilDepletion: number): number {
  return 0.5 * fossilShare(S) * scarcity(fossilDepletion);
}

/** Generating capacity in watts; exhausted fuel reserves cut the fossil part. */
export function energySupply(S: Stats, population: number, fossilDepletion: number): number {
  return population * B.ENERGY_BASE_W * S.energyOutput * (1 - fossilSupplyPenalty(S, fossilDepletion));
}

export function energyDemand(S: Stats, potentialGdp: number): number {
  return B.ENERGY_PER_OUTPUT * potentialGdp * S.energyIntensity;
}

/** 0..1: share of demand that can be met. */
export function sufficiency(supply: number, demand: number): number {
  return demand > 0 ? Math.min(1, Math.max(0.02, supply / demand)) : 1;
}

/** Output multiplier under an energy shortage. */
export function throttle(suff: number): number {
  return Math.pow(suff, B.ENERGY_THROTTLE);
}
