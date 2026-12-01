/** Read-only view models for the UI and the renderer. */
import { clamp, clamp01 } from '../core/math';
import type {
  BodyId, BodyInfoView, BodyVisualState, CivId, CivState, DriverView, EconomyView, GameState, HazardView, PolicyView,
  SocietyView, TechView, UpgradeView,
} from './types';
import { findCondition } from './data/conditions';
import { DISASTERS } from './data/disasters';
import { POLICIES, POLICY_STEP, policyLevels } from './data/policies';
import { ELECTRIFICATION_TECH, TECHS } from './data/techs';
import { UPGRADES } from './data/upgrades';
import { effectViews } from './stats/effects';
import { levelCap, levelOf, startBlocker, upgradeCost, upgradeDuration, upgradeUpkeep } from './systems/development';
import { evaluate } from './systems/conditions';
import { disasterGridYears, hazardChance, lossFraction } from './systems/disasters';
import { mineralPenalty } from './systems/economy';
import { SCARCITY_ONSET, energyMix, fossilSupplyPenalty, scarcity } from './systems/energy';
import { REVOLUTION_UNREST, eventGridYears, plagueChance } from './systems/historic';
import type { Driver } from './systems/society';
import { isCompleted, missingPrerequisites, techUnlocks } from './systems/research';
import { getBody } from './universe';
import { defaultBodyVisual } from './universe/defaults';
import { vegetationAt } from './life/model';

export function playerCiv(state: GameState): CivState | null {
  return (state.player.civId && state.civs[state.player.civId]) || null;
}

function civOnBody(state: GameState, id: BodyId): CivState | null {
  for (const key in state.civs) if (state.civs[key].homeBodyId === id) return state.civs[key];
  return null;
}

/* ---- body visuals (called every frame: cached per state change) ---- */

interface VisualCache { age: number; civ: CivState | null; supply: number; visual: BodyVisualState }
const VISUALS = new WeakMap<GameState, Map<BodyId, VisualCache>>();

function civVisual(state: GameState, id: BodyId, civ: CivState): BodyVisualState {
  const base = defaultBodyVisual(getBody(state.seed, id), vegetationAt(state.seed, id, state.age));
  const env = civ.environment;
  // Night lights need electricity; then they grow with harnessed energy and with population.
  const electrified = isCompleted(civ, ELECTRIFICATION_TECH);
  const power = clamp01(Math.log10(Math.max(1, civ.derived.energySupplyW / 2e11)) / 3);
  const people = Math.pow(clamp01(civ.population / 1e9), 0.3);
  const haze = clamp01(env.pollution * 0.6);
  return {
    ...base,
    vegetation: clamp01(base.vegetation * (0.3 + 0.7 * env.biodiversity)),
    tempAnomalyC: env.climateAnomalyC,
    seaLevelM: env.seaLevelM,
    cloudiness: clamp(base.cloudiness * (1 + 0.02 * env.climateAnomalyC + 0.1 * haze), 0, 1.5),
    cityLights: electrified ? clamp01(power * people) : 0,
    haze,
  };
}

export function bodyVisual(state: GameState, id: BodyId): BodyVisualState {
  let perState = VISUALS.get(state);
  if (!perState) VISUALS.set(state, (perState = new Map()));
  const civ = civOnBody(state, id);
  const hit = perState.get(id);
  const supply = civ ? civ.derived.energySupplyW : 0;
  // Without a civilization only native vegetation changes, over millions of years: the cached object stays valid while it is the same.
  const veg = civ ? 0 : vegetationAt(state.seed, id, state.age);
  if (hit && hit.civ === civ && (civ ? hit.age === state.age && hit.supply === supply : hit.visual.vegetation === veg)) return hit.visual;
  const visual = civ ? civVisual(state, id, civ) : defaultBodyVisual(getBody(state.seed, id), veg);
  perState.set(id, { age: state.age, civ, supply, visual });
  return visual;
}

export function bodyInfo(state: GameState, id: BodyId): BodyInfoView {
  const descriptor = getBody(state.seed, id);
  const civ = civOnBody(state, id);
  const anomaly = civ ? civ.environment.climateAnomalyC : 0;
  const tracksCo2 = civ !== null && descriptor.atmosphere?.composition.CO2 !== undefined;
  return {
    descriptor,
    current: {
      meanTempC: descriptor.surface.meanTempC + anomaly,
      seaLevelM: civ ? civ.environment.seaLevelM : 0,
      co2ppm: civ && tracksCo2 ? civ.environment.co2ppm : null,
      population: civ ? civ.population : 0,
      civId: civ ? civ.id : null,
    },
    knowledge: state.bodies[id]?.knowledge ?? 0,
  };
}

/* ---- development ---- */

export function upgradeViews(state: GameState, civId: CivId): UpgradeView[] {
  const civ = state.civs[civId];
  if (!civ) return [];
  return UPGRADES.map((spec) => {
    const level = levelOf(civ, spec);
    const b = civ.upgrades[spec.id]?.building ?? null;
    const atMax = level >= spec.maxLevel;
    const nextCost = atMax ? null : upgradeCost(civ, spec, level);
    const next = effectViews(spec.effects);
    const lockedReason = startBlocker(civ, spec);
    const span = b ? b.completeAge - b.startedAge : 0;
    return {
      def: spec,
      level,
      levelCap: levelCap(civ, spec).cap,
      building: b
        ? {
            progress: span > 0 ? clamp01((state.age - b.startedAge) / span) : 1,
            remainingYears: Math.max(0, b.completeAge - state.age),
            completeAge: b.completeAge,
          }
        : null,
      nextCost,
      nextDurationYears: atMax ? null : upgradeDuration(civ, spec, level),
      affordable: nextCost !== null && civ.treasury >= nextCost,
      canStart: lockedReason === null,
      lockedReason,
      nextBenefits: atMax ? [] : next.filter((e) => e.good),
      nextConsequences: atMax ? [] : next.filter((e) => !e.good),
      currentEffects: level > 0 ? effectViews(spec.effects, level) : [],
      upkeep: upgradeUpkeep(civ, spec),
    };
  });
}

/* ---- research ---- */

export function techViews(state: GameState, civId: CivId): TechView[] {
  const civ = state.civs[civId];
  if (!civ) return [];
  const rate = civ.derived.researchRate;
  const queue = new Map(civ.research.queue.map((id, i) => [id, i]));
  return TECHS.map((tech) => {
    const done = isCompleted(civ, tech.id);
    const missing = done ? [] : missingPrerequisites(civ, tech);
    const points = civ.research.progress[tech.id] ?? 0;
    const status: TechView['status'] = done ? 'completed'
      : missing.length ? 'locked'
      : civ.research.activeId === tech.id ? 'active' : 'available';
    const researchable = status === 'active' || status === 'available';
    return {
      def: tech,
      status,
      progress: done ? 1 : clamp01(points / tech.cost),
      etaYears: researchable && rate > 0 ? Math.max(0, tech.cost - points) / rate : null,
      missing,
      effects: effectViews(tech.effects),
      unlocks: techUnlocks(tech),
      queuePosition: queue.has(tech.id) ? (queue.get(tech.id) as number) : null,
    };
  });
}

/* ---- economy ---- */

const SECTOR_LABELS = { agriculture: 'Food & agriculture', industry: 'Industry & construction', services: 'Trade & services' } as const;
const SOURCE_LABELS = { fossil: 'Fossil fuels', clean: 'Clean energy', traditional: 'Biomass, muscle, wind & water' } as const;

function policyViews(civ: CivState): PolicyView[] {
  return POLICIES.map((spec) => {
    const share = civ.policies[spec.id];
    const levels = policyLevels(spec, share);
    return {
      def: spec,
      share,
      effects: Math.abs(levels) > 1e-9 ? effectViews(spec.effects, levels) : [],
      stepEffects: effectViews(spec.effects, 1),
      stepShare: POLICY_STEP,
    };
  });
}

export function economyView(state: GameState, civId: CivId): EconomyView | null {
  const civ = state.civs[civId];
  if (!civ) return null;
  const c = evaluate(civ);
  const d = c.derived;
  const S = c.stats;
  const mix = energyMix(S);
  const used = Math.min(d.energySupplyW, d.energyDemandW);
  const res = civ.resources;
  return {
    gdp: d.gdp,
    gdpPerCapita: d.gdpPerCapita,
    sectors: (['agriculture', 'industry', 'services'] as const).map((id) => ({
      id, label: SECTOR_LABELS[id], value: d.sectors[id], share: d.gdp > 0 ? d.sectors[id] / d.gdp : 0,
    })),
    food: {
      supply: d.foodSupply,
      demand: civ.population,
      reserveYears: res.foodReserve,
      reserveCapacityYears: c.reserveCapacity,
      reserveTrend: (c.reserveFlow > 0 && res.foodReserve >= c.reserveCapacity) || (c.reserveFlow < 0 && res.foodReserve <= 0) ? 0 : c.reserveFlow,
      shortage: c.foodShortage,
      harvest: c.harvest,
    },
    energy: {
      supplyW: d.energySupplyW,
      demandW: d.energyDemandW,
      sources: (['fossil', 'clean', 'traditional'] as const).map((id) => ({ id, label: SOURCE_LABELS[id], share: mix[id], watts: mix[id] * used })),
    },
    scarcityOnset: SCARCITY_ONSET,
    fossil: {
      depletion: res.fossilDepletion,
      ratePerYear: c.rates.fossilDepletion * (1 - res.fossilDepletion),
      scarcity: scarcity(res.fossilDepletion),
      supplyPenalty: fossilSupplyPenalty(S, res.fossilDepletion),
    },
    minerals: {
      depletion: res.mineralDepletion,
      ratePerYear: c.rates.mineralDepletion * (1 - res.mineralDepletion),
      scarcity: scarcity(res.mineralDepletion),
      recycling: S.recycling,
      industryPenalty: mineralPenalty(S, res.mineralDepletion),
    },
    budget: { grossIncome: c.grossIncome, upkeep: d.upkeep, netIncome: d.income, treasury: civ.treasury },
    policies: policyViews(civ),
  };
}

/* ---- society ---- */

/** Drivers of a quantity where a positive contribution is good (`goodWhenPositive`) or bad. */
function driverViews(drivers: readonly Driver[], goodWhenPositive: boolean): DriverView[] {
  return drivers.map((d) => ({ id: d.id, label: d.label, value: d.value, good: d.value >= 0 === goodWhenPositive }));
}

export function societyView(state: GameState, civId: CivId): SocietyView | null {
  const civ = state.civs[civId];
  if (!civ) return null;
  const c = evaluate(civ);
  const t = c.targets;
  const env = civ.environment;
  const pristine = { ...env, climateAnomalyC: 0, seaLevelM: 0 };
  const grid = disasterGridYears(civ);
  const hazards: HazardView[] = DISASTERS.map((spec) => ({
    id: spec.id,
    name: spec.name,
    icon: spec.icon,
    ratePerYear: hazardChance(spec, env) / grid,
    baselineRatePerYear: hazardChance(spec, pristine) / grid,
    typicalLoss: lossFraction(spec, c.stats, env, 0.5) * spec.lives,
  }));
  return {
    population: civ.population,
    growthRate: c.derived.growthRate,
    carryingCapacity: c.derived.carryingCapacity,
    habitat: c.habitat,
    urbanisation: civ.society.urbanisation,
    urbanisationTarget: t.urbanisation,
    urbanPopulation: civ.population * civ.society.urbanisation,
    indices: { ...civ.indices },
    targets: { health: t.health, education: t.education, stability: t.stability, qualityOfLife: t.qualityOfLife },
    unrest: civ.society.unrest,
    unrestTarget: t.unrest,
    revolutionUnrest: REVOLUTION_UNREST,
    migrationPressure: t.migrationPressure,
    stabilityDrivers: driverViews(t.drivers.stability, true),
    migrationDrivers: driverViews(t.drivers.migration, false),
    unrestDrivers: driverViews(t.drivers.unrest, false),
    healthDrivers: driverViews(t.drivers.health, true),
    conditions: civ.ext.conditions.flatMap((active) => {
      const spec = findCondition(active.id);
      return spec ? [{
        id: spec.id, name: spec.name, description: spec.description, icon: spec.icon,
        remainingYears: Math.max(0, active.untilAge - state.age), effects: effectViews(spec.effects),
      }] : [];
    }),
    hazards,
    plagueRatePerYear: plagueChance(c.stats, civ) / eventGridYears(civ),
  };
}
