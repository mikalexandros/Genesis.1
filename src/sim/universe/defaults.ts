import type { BodyDescriptor, BodyVisualState } from '../types';

/**
 * Baseline visual state of a body with no civilization and no simulated change. `vegetation` is the
 * share of the vegetation potential realised by native life at the age shown (default: the present epoch).
 */
export function defaultBodyVisual(body: BodyDescriptor, vegetation?: number): BodyVisualState {
  return {
    vegetation: vegetation ?? (body.life === 'vegetation' ? 1 : 0),
    tempAnomalyC: 0,
    seaLevelM: 0,
    cloudiness: 1,
    cityLights: 0,
    haze: 0,
    molten: body.class === 'lava' ? 0.6 : 0,
  };
}
