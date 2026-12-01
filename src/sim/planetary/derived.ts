/**
 * Per-descriptor cache of the Phase 4 models (descriptors are immutable and cached per seed, so
 * a WeakMap keyed by the descriptor is exact). The home world's climate additionally follows the
 * simulated temperature anomaly of the civilization living there.
 */
import type { BiomeId, BodyDescriptor, BodyId, GameState } from '../types';
import { getBody, NOW_AGE, systemOfBody } from '../universe';
import {
  biomeFractions, biospherePotential, climateModel, hazardModels, KM_PER_AU,
  type BodyContext, type ClimateModel, type HazardModel,
} from './model';

export interface Derived {
  ctx: BodyContext;
  ageYears: number;
  climate: ClimateModel;
  biomes: Partial<Record<BiomeId, number>>;
  hazards: HazardModel[];
  biosphere: number;
}

const CACHE = new WeakMap<BodyDescriptor, Derived>();

export function contextOf(seed: string, body: BodyDescriptor): BodyContext {
  const sys = systemOfBody(seed, body.id);
  const parent = body.kind === 'moon' && body.parentId !== sys.star.id ? getBody(seed, body.parentId) : null;
  return { star: sys.star, orbitAu: (parent ?? body).orbit.semiMajorAxisKm / KM_PER_AU, parent };
}

export function bodyDerived(seed: string, body: BodyDescriptor): Derived {
  let d = CACHE.get(body);
  if (!d) {
    const ctx = contextOf(seed, body);
    const ageYears = Math.max(0, NOW_AGE - ctx.star.formedAt);
    const climate = climateModel(body, ctx);
    d = {
      ctx, ageYears, climate,
      biomes: biomeFractions(body, climate),
      hazards: hazardModels(body, ctx, climate, ageYears),
      biosphere: biospherePotential(body, ctx, climate, ageYears),
    };
    CACHE.set(body, d);
  }
  return d;
}

/** Simulated global temperature anomaly of a body (the home world of a civilization), °C. */
export function presentAnomaly(state: GameState, id: BodyId): number {
  for (const key in state.civs) if (state.civs[key].homeBodyId === id) return state.civs[key].environment.climateAnomalyC;
  return 0;
}

const SHIFTED = new WeakMap<BodyDescriptor, { anomaly: number; climate: ClimateModel; biomes: Partial<Record<BiomeId, number>> }>();

/** Climate and biomes at the present anomaly (the baseline when there is none). */
export function presentClimate(state: GameState, body: BodyDescriptor): { climate: ClimateModel; biomes: Partial<Record<BiomeId, number>> } {
  const base = bodyDerived(state.seed, body);
  const anomaly = Math.round(presentAnomaly(state, body.id) * 100) / 100;
  if (anomaly === 0) return base;
  const hit = SHIFTED.get(body);
  if (hit && hit.anomaly === anomaly) return hit;
  const climate = climateModel(body, base.ctx, anomaly);
  const entry = { anomaly, climate, biomes: biomeFractions(body, climate) };
  SHIFTED.set(body, entry);
  return entry;
}
