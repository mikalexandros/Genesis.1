/**
 * Phase 6: what the existing space technologies add to spaceflight itself (SpaceStat effects, see
 * types.ts). Merged into the technologies' effects in data/techs.ts like PLANETARY_EXTRA_EFFECTS.
 * None of these stats feeds the home-world economy, so the research-cost calibration is unaffected.
 *   launchCost (factor, lower = cheaper) · missionRisk (factor, lower = safer) · launchCapacity (count of
 *   concurrent missions) · lifeSupport (0..1: settlement self-sufficiency ceiling, fewer incidents) ·
 *   probeSpeedC (interstellar cruise speed, fraction of c).
 */
import type { EffectDef, TechId } from '../types';
import { add, mul } from './stats';

export const SPACE_EXTRA_EFFECTS: Readonly<Record<TechId, EffectDef[]>> = {
  rocketry: [add('launchCapacity', 1)],
  satellites: [add('launchCapacity', 1), mul('missionRisk', -0.1)],
  computing: [mul('missionRisk', -0.15)],
  'moon-landing': [mul('missionRisk', -0.1), add('lifeSupport', 0.05)],
  microprocessor: [mul('missionRisk', -0.1)],
  'space-station': [add('launchCapacity', 1), add('lifeSupport', 0.1)],
  'reusable-rockets': [mul('launchCost', -0.5), add('launchCapacity', 2)],
  autonomy: [mul('missionRisk', -0.15)],
  agi: [mul('missionRisk', -0.15)],
  'closed-ecology': [add('lifeSupport', 0.2)],
  'lunar-base': [add('launchCapacity', 1), add('lifeSupport', 0.05)],
  'pressure-habitats': [add('lifeSupport', 0.1)],
  isru: [mul('launchCost', -0.2), add('lifeSupport', 0.15)],
  'orbital-industry': [mul('launchCost', -0.3), add('launchCapacity', 2)],
  'space-elevator': [mul('launchCost', -0.6), add('launchCapacity', 3)],
  'fusion-drive': [mul('missionRisk', -0.2), add('launchCapacity', 3)],
  'orbital-habitats': [add('lifeSupport', 0.15)],
  'interstellar-probes': [add('probeSpeedC', 0.1)],
  'generation-ships': [add('probeSpeedC', 0.02), add('lifeSupport', 0.1)],
};
