/**
 * Planet rendering - public surface of the module.
 *
 *   createPlanetView      PlanetViewFactory (contract: src/render/internal.ts)
 *   bodyRotation / bodyTilt   the body-fixed -> parent rotation the views use (lat/lon -> world direction)
 *   setPlanetBakeBudget   tools / tests: let bakes finish faster than the in-game frame budget allows
 */
import type { PlanetViewFactory } from '../internal';
import { PlanetViewImpl } from './view';

export const createPlanetView: PlanetViewFactory = (ctx, body, opts) => new PlanetViewImpl(ctx, body, opts);

export { bodyRotation, bodyTilt } from './orientation';
export { setPlanetBakeBudget } from './bake/baker';
export { derivePlanetLook } from './look';
export type { PlanetLook } from './look';
