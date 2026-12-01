/**
 * Renderer composition root: the engine wired to the real planet and space views.
 * The app uses only `createRenderer` and the types in ./api.
 */
import type { RenderHost, RendererOptions } from './api';
import { createRendererWith } from './engine';
import { createPlanetView } from './planet';
import { createGalaxyView, createOrbitView, createSkyView, createSpaceTrafficView, createStarView } from './space';

export function createRenderer(opts: RendererOptions): RenderHost {
  return createRendererWith({ createPlanetView, createSkyView, createStarView, createOrbitView, createSpaceTrafficView, createGalaxyView }, opts);
}

export { WebGLUnavailableError, type WebGLFailureReason } from './engine/context';
export { noteGpuReset } from './engine/quality';
