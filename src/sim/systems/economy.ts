/** Output by sector, treasury and research flows. */
import type { CivState } from '../types';
import * as balanceData from '../data/balance';
import type { Stats } from '../stats/modifiers';
import { scarcity } from './energy';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const B = { ...balanceData };

/** Fraction of output lost to a changed climate (0..0.5). */
export function climateLoss(S: Stats, climateAnomalyC: number): number {
  const t = Math.max(0, climateAnomalyC);
  return Math.min(0.5, B.CLIMATE_GDP_LOSS * t * t * S.climateDamage);
}

/** Share of industrial output lost because minerals are scarce and not recycled. */
export function mineralPenalty(S: Stats, mineralDepletion: number): number {
  return B.MINERAL_SCARCITY_LOSS * scarcity(mineralDepletion) * (1 - S.recycling);
}

export interface Sectors { agriculture: number; industry: number; services: number }

/**
 * Relative output of the three sectors per person. People who leave the land move from the
 * agricultural weight to the services weight; agriculture follows the harvest, services their own
 * productivity, industry the industry stat (with diminishing returns) and the supply of minerals.
 */
export function sectorTerms(S: Stats, civ: CivState, harvest: number): Sectors {
  const rural = Math.pow(1 - civ.society.urbanisation, B.RURAL_EXPONENT);
  const agricultureWeight = B.NON_INDUSTRY_SHARE * rural;
  const industry = S.industry * (1 - mineralPenalty(S, civ.resources.mineralDepletion));
  return {
    agriculture: agricultureWeight * harvest,
    services: (B.NON_INDUSTRY_SHARE - agricultureWeight) * S.services,
    industry: (1 - B.NON_INDUSTRY_SHARE) * Math.pow(industry, B.INDUSTRY_EXPONENT),
  };
}

/** ¤ per person per year before any energy shortage, given the sector terms. */
export function potentialOutputPerCapita(S: Stats, civ: CivState, loss: number, sectors: Sectors): number {
  const total = sectors.agriculture + sectors.industry + sectors.services;
  const education = 0.8 + 0.4 * civ.indices.education;
  const environment = (1 - loss) * (1 - 0.04 * Math.min(1.5, civ.environment.pollution));
  return B.OUTPUT_BASE * S.productivity * total * education * stabilityFactor(civ.indices.stability) * environment;
}

export function stabilityFactor(stability: number): number {
  return 0.75 + 0.35 * stability;
}

/** Gross treasury income per year: a mobilisable share of GDP per era pace. */
export function grossIncome(S: Stats, gdp: number, stability: number, paceYears: number): number {
  return (gdp * B.TREASURY_SHARE * S.treasury * stabilityFactor(stability)) / paceYears;
}

export function researchRate(S: Stats, gdp: number, education: number, energyThrottle: number): number {
  return gdp * B.RESEARCH_SHARE * S.research * (0.5 + education) * energyThrottle;
}
