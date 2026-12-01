/**
 * Render engine entry point. The engine knows nothing about how planets, stars, the sky or orbit
 * lines look — it is handed factories for those (see ../internal.ts) and takes care of the frame,
 * the scaled-space passes, body management, the camera and its controls, picking and labels.
 */
import { Engine, type EngineHost, type EngineOptions } from './engine';
import type { EngineFactories } from './scene';

export type { EngineDebug, EngineHost, EngineOptions } from './engine';
export type { EngineFactories, SceneDescription } from './scene';
export type { QualitySettings } from './quality';
export { QUALITY } from './quality';

export function createRendererWith(factories: EngineFactories, opts: EngineOptions): EngineHost {
  return new Engine(factories, opts);
}
