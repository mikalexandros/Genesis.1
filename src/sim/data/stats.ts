/**
 * Registry of every stat the modifier pipeline can change.
 *
 * A stat is one number per civilization: an era-dependent base value changed by the `EffectDef`s
 * of completed technologies and owned upgrade levels (see sim/stats/modifiers.ts). Each stat feeds
 * at least one formula in sim/systems — nothing here is cosmetic. The registry also carries what
 * is needed to describe an effect to the player (label, direction, unit), so benefit and
 * consequence texts are always generated from the same numbers the simulation uses.
 */
import type { AdaptationStat, EffectDef, SignatureStat, SpaceStat } from '../types';

export type StatId =
  | 'foodYield' | 'habitat' | 'fertility'
  | 'productivity' | 'industry' | 'treasury' | 'research'
  | 'energyOutput' | 'energyIntensity' | 'cleanEnergy' | 'fossil'
  | 'health' | 'education' | 'stability' | 'quality'
  | 'landUse' | 'emissions' | 'resourceUse' | 'carbonSink'
  | 'climateDamage' | 'disasterLoss'
  | 'urbanisation' | 'services' | 'recycling' | 'foodStorage' | 'security' | 'epidemic'
  // Phase 4: observation reach (light-years) and environmental adaptation (share of a suitability penalty removed)
  | 'observeDetectLy' | 'observeSurveyLy' | 'observeExploreLy'
  | AdaptationStat
  // Phase 5: technosignature detection reach (light-years). Registry entries + techs: sim builder.
  | SignatureStat
  // Phase 6: launch cost / risk / capacity, interstellar speed, life support (see SpaceStat). Registry entries + techs: sim builder.
  | SpaceStat;

export interface StatDef {
  id: StatId;
  /** Player-facing name, e.g. "Research output". */
  label: string;
  /**
   * `factor`: a multiplier around 1, shown as a percentage.
   * `points`: an additive quantity on a 0..1 scale, shown in percentage points.
   * `reach`: a distance in light-years (observation reach), shown as "+12 ly".
   * `mitigation`: share (0..1) of a suitability penalty removed, shown as a percentage.
   * `count`: a whole quantity (concurrent missions), shown as "+2".
   * `speed`: a fraction of the speed of light, shown as "+0.1 c".
   */
  kind: 'factor' | 'points' | 'reach' | 'mitigation' | 'count' | 'speed';
  /** Base value — one number, or one per era index. */
  base: number | readonly number[];
  /** Direction that benefits the civilization (decides benefit vs. consequence). */
  higherIsBetter: boolean;
  /** Hard bounds of the effective value. */
  min: number;
  max: number;
}

const factor = (id: StatId, label: string, higherIsBetter: boolean, min = 0.02, max = 1e9): StatDef =>
  ({ id, label, kind: 'factor', base: 1, higherIsBetter, min, max });

const points = (id: StatId, label: string, base: number, higherIsBetter: boolean, min = -1, max = 2): StatDef =>
  ({ id, label, kind: 'points', base, higherIsBetter, min, max });

const reach = (id: StatId, label: string): StatDef => ({ id, label, kind: 'reach', base: 0, higherIsBetter: true, min: 0, max: 1e6 });
const mitigation = (id: StatId, label: string): StatDef => ({ id, label, kind: 'mitigation', base: 0, higherIsBetter: true, min: 0, max: 1 });

export const STATS: readonly StatDef[] = [
  // population
  factor('foodYield', 'Food production', true),
  factor('habitat', 'Settlement capacity', true),
  factor('fertility', 'Birth rate', true, 0.3, 3),
  // economy
  factor('productivity', 'Economic productivity', true),
  factor('industry', 'Industrial output', true),
  factor('treasury', 'Treasury income', true),
  factor('research', 'Research output', true),
  // energy
  factor('energyOutput', 'Energy production', true),
  factor('energyIntensity', 'Energy demand', false, 0.05),
  points('cleanEnergy', 'Clean energy share', 0, true, 0, 1),
  points('fossil', 'Fossil fuel dependence', 0, false, 0, 1),
  // society (targets the indices relax toward)
  points('health', 'Public health', 0, true),
  points('education', 'Education', 0, true),
  points('stability', 'Social stability', 0.42, true),
  points('quality', 'Quality of life', 0, true),
  // environment
  factor('landUse', 'Land-use pressure', false, 0.05),
  factor('emissions', 'Pollution emissions', false, 0.01),
  factor('resourceUse', 'Resource consumption', false, 0.02),
  factor('carbonSink', 'Carbon drawdown', true, 0.1),
  factor('climateDamage', 'Climate damage', false, 0.05),
  factor('disasterLoss', 'Disaster losses', false, 0.05),
  // phase 2: cities, sectors, materials, reserves, order, disease
  points('urbanisation', 'Urbanisation', 0, true, 0, 0.9),
  factor('services', 'Services output', true),
  points('recycling', 'Recycling & substitution', 0, true, 0, 0.95),
  factor('foodStorage', 'Food reserves', true, 0.1, 20),
  points('security', 'Security', 0, true, 0, 1),
  factor('epidemic', 'Epidemic risk', false, 0.02, 10),
  // phase 4: read by the planetary views (knowledge levels, suitability)
  reach('observeDetectLy', 'Planet detection reach'),
  reach('observeSurveyLy', 'Planet survey reach'),
  reach('observeExploreLy', 'Surface mapping reach'),
  // phase 5: technosignature reach, read by the life detection (sim/life/detect.ts)
  reach('detectRadioLy', 'Radio search reach'),
  reach('detectOpticalLy', 'Night-light imaging reach'),
  reach('detectSpectraLy', 'Atmospheric technosignature reach'),
  reach('detectInfraredLy', 'Waste-heat survey reach'),
  mitigation('adaptCold', 'Cold adaptation'),
  mitigation('adaptHeat', 'Heat adaptation'),
  mitigation('adaptAtmosphere', 'Unbreathable-air adaptation'),
  mitigation('adaptPressure', 'Pressure adaptation'),
  mitigation('adaptHighGravity', 'High-gravity adaptation'),
  mitigation('adaptLowGravity', 'Low-gravity adaptation'),
  mitigation('adaptRadiation', 'Radiation protection'),
  mitigation('adaptWater', 'Water independence'),
  mitigation('adaptResources', 'Resource independence'),
  mitigation('adaptHazards', 'Hazard protection'),
  mitigation('adaptBiology', 'Biological compatibility'),
  // phase 6: spaceflight, read by the mission planner and the settlements (sim/space)
  factor('launchCost', 'Launch costs', false, 0.02, 10),
  factor('missionRisk', 'Mission failure risk', false, 0.05, 10),
  { id: 'launchCapacity', label: 'Launch capacity', kind: 'count', base: 0, higherIsBetter: true, min: 0, max: 100 },
  points('lifeSupport', 'Off-world life support', 0, true, 0, 1),
  { id: 'probeSpeedC', label: 'Interstellar cruise speed', kind: 'speed', base: 0, higherIsBetter: true, min: 0, max: 0.9 },
];

export const STAT_IDS: readonly StatId[] = STATS.map((s) => s.id);

const BY_ID = new Map<string, StatDef>(STATS.map((s) => [s.id, s]));

export function findStat(id: string): StatDef | undefined {
  return BY_ID.get(id);
}

export function statBase(def: StatDef, eraIndex: number): number {
  if (typeof def.base === 'number') return def.base;
  const b = def.base as readonly number[];
  return b[Math.max(0, Math.min(b.length - 1, eraIndex))];
}

/* ---- typed effect builders for the data catalogs (a typo in a stat id is a compile error) ---- */

/** Multiplicative effect: `mul('research', 0.1)` = +10 % research output. */
export function mul(stat: StatId, value: number): EffectDef {
  return { stat, op: 'mul', value };
}

/** Additive effect on a `points` stat: `add('health', 0.02)` = +2 points of public health. */
export function add(stat: StatId, value: number): EffectDef {
  return { stat, op: 'add', value };
}
