/**
 * Completes a body descriptor from its physical inputs: the greenhouse offset (from the mean
 * temperature and the equilibrium temperature) and the derived parts of the surface recipe
 * (cover fractions from the biome model, cloud cover from the climate model). Shared by the
 * hand-authored Sol data and the procedural generator, so both obey the same physics.
 */
import type { BiomeId, BodyDescriptor, SurfaceRecipe } from '../types';
import { biomeFractions, climateModel, equilibriumTempK, insolationAt, isGiant, ZERO_C, type BodyContext } from './model';

const VEGETATED: BiomeId[] = ['borealForest', 'temperateForest', 'grassland', 'savanna', 'rainforest', 'wetland'];
const DESERT: BiomeId[] = ['hotDesert', 'coldDesert', 'saltFlat'];

/** Greenhouse offset that makes the climate model reproduce `meanTempC`. */
export function greenhouseFor(meanTempC: number, ctx: BodyContext, albedo: number): number {
  return meanTempC + ZERO_C - equilibriumTempK(insolationAt(ctx.star, ctx.orbitAu), albedo);
}

/** Fills recipe.cover and recipe.clouds.cover from the climate and biome models (in place, returns the body). */
export function finishRecipe(body: BodyDescriptor, ctx: BodyContext): BodyDescriptor {
  const r: SurfaceRecipe = body.recipe;
  const climate = climateModel(body, ctx);
  r.clouds.cover = round3(climate.cloudCover);
  if (isGiant(body)) {
    r.cover = { ocean: 0, ice: 0, vegetation: 0, desert: 0, lava: 0 };
    return body;
  }
  const f = biomeFractions(body, climate);
  const sum = (ids: BiomeId[]) => ids.reduce((s, id) => s + (f[id] ?? 0), 0);
  const ocean = r.oceanLiquid === 'none' ? 0 : body.surface.waterCoverage;
  const ice = body.surface.iceCoverage;
  let vegetation = body.life === 'vegetation' ? sum(VEGETATED) + 0.5 * (f.tundra ?? 0) : 0;
  let desert = sum(DESERT);
  let lava = f.lavaField ?? 0;
  const room = Math.max(0, 1 - ocean - ice);
  const extra = vegetation + desert + lava;
  if (extra > room && extra > 0) { const k = room / extra; vegetation *= k; desert *= k; lava *= k; }
  r.cover = { ocean: round3(ocean), ice: round3(Math.min(ice, 1 - ocean)), vegetation: round3(vegetation), desert: round3(desert), lava: round3(lava) };
  return body;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
