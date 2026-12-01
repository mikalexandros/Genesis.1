/**
 * Phase 5 render test cases: sample worlds (dev/planetSamples.ts) at different stages of native life and
 * civilization, each with the BodyVisualState the sim's `observedVisual` would hand the renderer. Built by
 * hand for the harnesses (dev/planet.ts sheet=life / case=<key>, dev/engine.ts epseri) — not game data.
 */
import type { BodyDescriptor, BodyVisualState } from '@/sim/types';
import { SAMPLE_BODIES } from './planetSamples';

export interface LifeCase {
  key: string;
  label: string;
  body: BodyDescriptor;
  visual: BodyVisualState;
}

const sample = (key: string): BodyDescriptor => SAMPLE_BODIES.find((b) => b.id === `sample:${key}`)!;

function variant(key: string, id: string, patch: { life?: BodyDescriptor['life']; pigment?: number; vegetation?: number; ocean?: number }): BodyDescriptor {
  const b = sample(key);
  const cover = { ...b.recipe.cover };
  if (patch.vegetation !== undefined) cover.vegetation = patch.vegetation;
  if (patch.ocean !== undefined) cover.ocean = patch.ocean;
  return {
    ...b,
    id: `life:${id}`,
    life: patch.life ?? b.life,
    recipe: { ...b.recipe, cover, vegetationPigment: patch.pigment ?? b.recipe.vegetationPigment },
  };
}

const V = (p: Partial<BodyVisualState>): BodyVisualState => ({
  vegetation: 0, tempAnomalyC: 0, seaLevelM: 0, cloudiness: 1, cityLights: 0, haze: 0, molten: 0, ...p,
});

/** Alien light tints (linear RGB): a bluish-white arc-lamp civ and a green-gold one. */
export const TINT_BLUE: [number, number, number] = [0.62, 0.8, 1.0];
export const TINT_GOLD: [number, number, number] = [0.85, 1.0, 0.45];

export const LIFE_CASES: LifeCase[] = [
  { key: 'lifeless', label: 'lifeless (stage 0)', body: variant('terra', 'lifeless', { life: 'none' }), visual: V({}) },
  { key: 'microbial', label: 'microbial mats & blooms (1-2)', body: variant('terra', 'microbial', { life: 'microbial' }), visual: V({}) },
  { key: 'microbial-k', label: 'microbial, K-star pigments', body: variant('boreas', 'microbial-k', { life: 'microbial', pigment: 0.6 }), visual: V({}) },
  { key: 'colonising', label: 'land plants spreading (4)', body: variant('terra', 'colonising', {}), visual: V({ vegetation: 0.35 }) },
  { key: 'green', label: 'full biosphere, chlorophyll', body: variant('terra', 'green', {}), visual: V({ vegetation: 1 }) },
  { key: 'crimson', label: 'full biosphere, K-star crimson', body: variant('sylva', 'crimson', {}), visual: V({ vegetation: 1 }) },
  { key: 'violet', label: 'full biosphere, red-dwarf black', body: variant('umbra', 'violet', {}), visual: V({ vegetation: 1 }) },
  { key: 'industrial', label: 'industrial civ (7), smog', body: variant('sylva', 'industrial', {}), visual: V({ vegetation: 0.8, cityLights: 0.55, haze: 0.45, cloudiness: 1 }) },
  { key: 'advanced', label: 'advanced civ (8), orbit busy', body: variant('terra', 'advanced', { pigment: 0.35 }), visual: V({ vegetation: 0.9, cityLights: 0.8, haze: 0.15, orbitalActivity: 0.6, cityLightsTint: TINT_BLUE }) },
  { key: 'spacefaring', label: 'spacefaring (9), orbital ring', body: variant('pelagia', 'spacefaring', { ocean: 0.7, vegetation: 0.12 }), visual: V({ vegetation: 1, cityLights: 1, haze: 0.1, orbitalActivity: 1, megastructure: 'orbital-ring', cityLightsTint: TINT_GOLD }) },
  { key: 'ruined', label: 'ruins (collapsed civ)', body: variant('sylva', 'ruined', {}), visual: V({ vegetation: 0.55, ruins: 1, haze: 0.05 }) },
  { key: 'abandoned', label: 'abandoned, overgrown', body: variant('terra', 'abandoned', {}), visual: V({ vegetation: 1, ruins: 0.45 }) },
];

export function lifeCase(key: string): LifeCase | undefined {
  return LIFE_CASES.find((c) => c.key === key);
}
