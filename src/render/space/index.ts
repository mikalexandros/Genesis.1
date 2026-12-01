/**
 * The space environment: background sky, the star, and orbit lines.
 * Contracts: src/render/internal.ts.
 */
import type { GalaxyViewFactory, OrbitViewFactory, SkyViewFactory, SpaceTrafficViewFactory, StarViewFactory } from '../internal';
import { createGalaxyViewImpl } from './galaxy/galaxyView';
import { createOrbitViewImpl } from './orbit/orbitView';
import { createSkyViewImpl } from './sky/skyView';
import { createStarViewImpl } from './star/starView';
import { createSpaceTrafficViewImpl } from './traffic/trafficView';

export const createSkyView: SkyViewFactory = (ctx, opts) => createSkyViewImpl(ctx, opts);
export const createStarView: StarViewFactory = (ctx, star, opts) => createStarViewImpl(ctx, star, opts);
export const createOrbitView: OrbitViewFactory = (ctx, system, body, opts) => createOrbitViewImpl(ctx, system, body, opts);
/** Phase 6: the player's craft and transfer arcs (SYSTEM pass). */
export const createSpaceTrafficView: SpaceTrafficViewFactory = (ctx, system) => createSpaceTrafficViewImpl(ctx, system);

/** Phase 7: the galaxy map (neighbourhood, territories, routes, Milky Way). */
export const createGalaxyView: GalaxyViewFactory = (ctx, opts) => createGalaxyViewImpl(ctx, opts);

export { orbitAxes } from './orbit/orbitView';
export type { SkyViewExtras } from './sky/skyView';
