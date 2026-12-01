/**
 * Society: health, education, stability and quality of life, urbanisation, migration pressure and
 * unrest. Every target is a sum of named drivers, so the interface can explain a number with
 * exactly the terms the simulation used.
 */
import * as mathLib from '../../core/math';
import type { CivState } from '../types';
import * as balanceData from '../data/balance';
import type { Stats } from '../stats/modifiers';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, clamp01, relax, smoothstep } = mathLib;
const B = { ...balanceData };

export interface SocietyInputs {
  gdpPerCapita: number;
  /** 0..1 share of the population that cannot be fed (after reserves). */
  foodShortage: number;
  /** 0..1 share of energy demand that cannot be met. */
  energyShortage: number;
  /** true when upkeep cannot be paid. */
  austerity: boolean;
  /** population / settlement capacity. */
  crowding: number;
}

/** One term of a target. `value` is signed, in index points (0..1 scale). */
export interface Driver { id: string; label: string; value: number }

export interface SocietyTargets {
  health: number;
  education: number;
  stability: number;
  qualityOfLife: number;
  urbanisation: number;
  unrest: number;
  migrationPressure: number;
  drivers: { stability: Driver[]; health: Driver[]; migration: Driver[]; unrest: Driver[] };
}

export function incomeIndex(gdpPerCapita: number): number {
  return clamp01(Math.log(Math.max(1, gdpPerCapita) / B.INCOME_LOW) / Math.log(B.INCOME_HIGH / B.INCOME_LOW));
}

const active = (drivers: Driver[]): Driver[] => drivers.filter((d) => Math.abs(d.value) >= 5e-4);

/**
 * The named terms of the targets, by driver list. `societyTargets` keeps their values in one array:
 * the migration terms first, then unrest, health and stability, each list in the order shown here.
 */
type Term = readonly [id: string, label: string];
const TERMS = {
  migration: [
    ['crowding', 'Overcrowded settlements'],
    ['hunger', 'Hunger'],
    ['displacement', 'Climate and rising seas'],
    ['cities', 'Flight from the land to the cities'],
  ],
  unrest: [
    ['migration', 'Migration pressure'],
    ['hunger', 'Hunger'],
    ['energy', 'Energy shortage'],
    ['austerity', 'Unpaid upkeep (austerity)'],
    ['misery', 'Poor quality of life'],
    ['security', 'Kept in check by security forces'],
  ],
  health: [
    ['base', 'Medicine, sanitation and care'],
    ['pollution', 'Pollution'],
    ['heat', 'Heat stress'],
    ['hunger', 'Hunger'],
    ['cities', 'Crowded cities and disease'],
  ],
  stability: [
    ['base', 'Institutions, technology and policy'],
    ['quality', 'Quality of life'],
    ['hunger', 'Hunger'],
    ['energy', 'Energy shortage'],
    ['pollution', 'Pollution'],
    ['austerity', 'Unpaid upkeep (austerity)'],
    ['migration', 'Migration pressure'],
    ['unrest', 'Lingering unrest'],
  ],
} satisfies Record<keyof SocietyTargets['drivers'], Term[]>;
const AT_UNREST = TERMS.migration.length, AT_HEALTH = AT_UNREST + TERMS.unrest.length, AT_STABILITY = AT_HEALTH + TERMS.health.length;

const driversOf = (terms: readonly number[], from: number, list: readonly Term[]): Driver[] =>
  active(list.map(([id, label], k) => ({ id, label, value: terms[from + k] })));

/**
 * Society targets. The numbers are computed from the terms directly (this runs on every sub-step);
 * the named drivers that explain them are built from the very same terms only when asked for (the views).
 */
class Targets implements SocietyTargets {
  private cache: SocietyTargets['drivers'] | null = null;
  constructor(
    readonly health: number, readonly education: number, readonly stability: number, readonly qualityOfLife: number,
    readonly urbanisation: number, readonly unrest: number, readonly migrationPressure: number, private readonly terms: readonly number[],
  ) {}

  get drivers(): SocietyTargets['drivers'] {
    const t = this.terms;
    return (this.cache ??= {
      stability: driversOf(t, AT_STABILITY, TERMS.stability), health: driversOf(t, AT_HEALTH, TERMS.health),
      migration: driversOf(t, 0, TERMS.migration), unrest: driversOf(t, AT_UNREST, TERMS.unrest),
    });
  }
}

export function societyTargets(S: Stats, civ: CivState, input: SocietyInputs): SocietyTargets {
  const idx = civ.indices;
  const env = civ.environment;
  const pollution = Math.min(1.5, env.pollution);
  const heat = Math.max(0, env.climateAnomalyC) * S.climateDamage;
  const income = incomeIndex(input.gdpPerCapita);
  const urbanisation = clamp(S.urbanisation + B.URBAN_INCOME * income, 0.01, 0.95);
  const urbanNow = civ.society.urbanisation;
  const foodShortage = input.foodShortage, energyShortage = input.energyShortage, austerity = input.austerity;

  const mCrowding = 0.5 * smoothstep(0.8, 1.2, input.crowding);
  const mHunger = 0.6 * foodShortage;
  const mDisplacement = Math.min(0.5, 0.05 * Math.max(0, env.seaLevelM) * S.climateDamage + 0.012 * heat * Math.max(0, env.climateAnomalyC));
  const mCities = 0.5 * Math.max(0, urbanisation - urbanNow);
  // Sums run in the order the terms are listed, from 0, as `reduce` over the drivers would.
  const migrationPressure = clamp01(0 + mCrowding + mHunger + mDisplacement + mCities);

  const suppression = 1 - B.SECURITY_SUPPRESSION * S.security;
  const gMigration = 0.7 * migrationPressure;
  const gHunger = 0.5 * foodShortage;
  const gEnergy = 0.3 * energyShortage;
  const gAusterity = austerity ? 0.25 : 0;
  const gMisery = 0.8 * Math.max(0, 0.2 - idx.qualityOfLife);
  const raw = 0 + gMigration + gHunger + gEnergy + gAusterity + gMisery;
  const gSecurity = -raw * (1 - suppression);
  const unrest = clamp01(raw * suppression);

  const hBase = B.HEALTH_BASE + S.health;
  const hPollution = -0.15 * pollution;
  const hHeat = -0.02 * heat;
  const hHunger = -0.3 * foodShortage;
  const hCities = -B.URBAN_HEALTH_PENALTY * urbanNow * Math.min(2, S.epidemic);

  const sBase = S.stability;
  const sQuality = 0.2 * (idx.qualityOfLife - 0.4);
  const sHunger = -0.5 * foodShortage;
  const sEnergy = -0.25 * energyShortage;
  const sPollution = -0.05 * pollution;
  const sAusterity = austerity ? -0.15 : 0;
  const sMigration = -0.2 * migrationPressure;
  const sUnrest = -0.25 * civ.society.unrest;

  // In the order of TERMS (a plain array literal: cheaper to make than a typed array).
  const t = [
    mCrowding, mHunger, mDisplacement, mCities,
    gMigration, gHunger, gEnergy, gAusterity, gMisery, gSecurity,
    hBase, hPollution, hHeat, hHunger, hCities,
    sBase, sQuality, sHunger, sEnergy, sPollution, sAusterity, sMigration, sUnrest,
  ];

  return new Targets(
    clamp(0 + hBase + hPollution + hHeat + hHunger + hCities, 0.02, 1),
    clamp(B.EDUCATION_BASE + S.education, 0, 1),
    clamp(0 + sBase + sQuality + sHunger + sEnergy + sPollution + sAusterity + sMigration + sUnrest, 0, 1),
    clamp(
      B.QUALITY_BASE + S.quality + 0.25 * idx.health + 0.15 * idx.education + 0.2 * income
        - 0.12 * pollution - 0.25 * energyShortage - 0.3 * foodShortage,
      0, 1),
    urbanisation,
    unrest,
    migrationPressure,
    t,
  );
}

export function stepSociety(civ: CivState, target: SocietyTargets, dt: number): void {
  const idx = civ.indices;
  idx.health = clamp01(relax(idx.health, target.health, B.RATE_HEALTH, dt));
  idx.education = clamp01(relax(idx.education, target.education, B.RATE_EDUCATION, dt));
  idx.stability = clamp01(relax(idx.stability, target.stability, B.RATE_STABILITY, dt));
  idx.qualityOfLife = clamp01(relax(idx.qualityOfLife, target.qualityOfLife, B.RATE_QUALITY, dt));
  civ.society.urbanisation = clamp01(relax(civ.society.urbanisation, target.urbanisation, B.RATE_URBANISATION, dt));
  civ.society.unrest = clamp01(relax(civ.society.unrest, target.unrest, B.RATE_UNREST, dt));
}

/** Composite of health, education and income (0..1). */
export function developmentIndex(idx: CivState['indices'], gdpPerCapita: number): number {
  return clamp01(Math.cbrt(Math.max(0, idx.health * idx.education * incomeIndex(gdpPerCapita))));
}
