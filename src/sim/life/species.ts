/**
 * Procedural intelligent species (ground truth, pure from seed + home body). Every trait starts
 * from the home environment — where life lives there, gravity, temperature, light, air — and a
 * seeded variation, so the result is coherent: aquatic species talk with sound and have no fire
 * (lower technological potential), high-gravity species are short and robust, species of dark
 * worlds have few or no eyes, cold-world species live long and slowly.
 */
import { clamp, clamp01 } from '../../core/math';
import { nextFloat, pickWeighted, seedRng, type RngState } from '../../core/rng';
import type {
  BodyDescriptor, BodyPlan, CommunicationMode, Gas, Reproduction, ResourceKind, SocialStructure, SpeciesDescriptor,
  SpeciesExtreme, SpeciesHabitat, SpeciesPortrait, SpeciesProfile, SystemId,
} from '../types';
import { bodyDerived } from '../planetary/derived';
import { partialPressure } from '../planetary/model';
import { gauss, type LifeBasis } from './prehistory';
import { speciesName } from './names';

export const speciesIdOf = (bodyId: string) => `species:${bodyId}`;

function pick<T>(rng: RngState, items: readonly T[], weights: readonly number[]): T {
  return items[pickWeighted(rng, weights)];
}

const r3 = (x: number) => Number(x.toPrecision(3));

/** Biochemistry family of a basis (also the biosphere's). */
export function biochemistryOf(basis: LifeBasis): SpeciesProfile['biochemistry'] {
  return basis.solvent === 'hydrocarbon' ? 'other' : basis.solvent === 'subsurface' && basis.meanTempC < -150 ? 'carbon-ammonia' : 'carbon-water';
}

function habitatOf(rng: RngState, basis: LifeBasis, body: BodyDescriptor): SpeciesHabitat {
  const u = nextFloat(rng);
  if (basis.solvent === 'subsurface') return u < 0.6 ? 'ice-shell' : 'subsurface';
  if (basis.solvent === 'hydrocarbon') return u < 0.5 ? 'amphibious' : 'land';
  const dense = (body.atmosphere?.pressureBar ?? 0) > 4 && body.gravityG < 0.9;
  if (dense && u < 0.3) return 'aerial';
  if (basis.landShare < 0.05) return u < 0.8 ? 'underwater' : 'amphibious';
  return u < 0.62 ? 'land' : u < 0.85 ? 'amphibious' : 'underwater';
}

const PLANS: readonly BodyPlan[] = ['bilateral-biped', 'bilateral-quadruped', 'hexapod', 'radial', 'cephalopod', 'serpentine', 'colonial', 'floater', 'sessile-network'];

function planWeights(habitat: SpeciesHabitat, g: number): number[] {
  // [biped, quadruped, hexapod, radial, cephalopod, serpentine, colonial, floater, sessile]
  let w: number[];
  switch (habitat) {
    case 'land': w = [5, 3, 3, 0.5, 0.3, 1, 0.6, 0, 0.3]; break;
    case 'amphibious': w = [2, 3, 2, 1, 2, 2, 0.5, 0, 0.2]; break;
    case 'underwater': w = [0, 0.3, 0.5, 3, 5, 2, 1.5, 1, 0.5]; break;
    case 'aerial': w = [0, 0, 0.5, 1, 0, 0, 1, 6, 0.5]; break;
    case 'ice-shell': w = [0, 0.2, 1, 3, 3, 3, 2, 0.5, 1]; break;
    case 'subsurface': w = [0, 0.5, 2, 2, 1, 3, 2, 0, 2]; break;
  }
  if (g > 1.6) { w[0] *= 0.15; w[1] *= 1.5; w[2] *= 2; w[5] *= 1.5; w[7] *= 0.2; } // heavy worlds: low, many-legged, flat
  if (g < 0.5) { w[0] *= 1.8; w[7] *= 2; w[1] *= 0.6; }
  return w;
}

function extremesOf(body: BodyDescriptor, basis: LifeBasis, habitat: SpeciesHabitat): SpeciesExtreme[] {
  const out: SpeciesExtreme[] = [];
  const t = basis.meanTempC;
  // Relative to a temperate (≈ 15 °C) world: a home below freezing on average, or above 35 °C, shapes the species.
  if (t < 0 || habitat === 'ice-shell') out.push('cold');
  if (t > 35) out.push('heat');
  if (body.gravityG > 1.5) out.push('high-gravity');
  if (body.gravityG < 0.5) out.push('low-gravity');
  if ((body.atmosphere?.pressureBar ?? 0) > 5 || habitat === 'underwater' || habitat === 'ice-shell') out.push('high-pressure');
  if (body.surface.radiationMSvYr > 100 && habitat !== 'ice-shell' && habitat !== 'subsurface' && habitat !== 'underwater') out.push('radiation');
  const o2 = partialPressure(body.atmosphere, 'O2');
  if (habitat !== 'ice-shell' && habitat !== 'subsurface' && (o2 < 0.05 || partialPressure(body.atmosphere, 'CO2') > 0.05)) out.push('exotic-atmosphere');
  if (habitat === 'ice-shell' || habitat === 'subsurface' || basis.starTempK < 3300) out.push('darkness');
  return out;
}

function communicationOf(rng: RngState, habitat: SpeciesHabitat, dark: boolean, plan: BodyPlan): CommunicationMode {
  const modes: CommunicationMode[] = ['sound', 'light', 'colour', 'chemical', 'electric', 'gesture', 'vibration'];
  let w: number[];
  // Sound carries far under water and through ice; light and colour do not.
  if (habitat === 'underwater') w = [9, 1.5, 0.5, 0.5, 1.5, 0.2, 1];
  else if (habitat === 'ice-shell' || habitat === 'subsurface') w = [6, 1, 0, 1, 2, 0, 2];
  else w = [5, 0.5, 2, 1, 0.2, 2, 0.5];
  if (dark) { w[2] *= 0.1; w[5] *= 0.1; w[1] *= 2; }
  if (plan === 'colonial' || plan === 'sessile-network') { w[3] *= 3; w[4] *= 3; }
  if (plan === 'cephalopod') w[2] *= 4;
  return pick(rng, modes, w);
}

function reproductionOf(rng: RngState, plan: BodyPlan, social: SocialStructure, habitat: SpeciesHabitat): Reproduction {
  if (social === 'hive') return 'hive-brood';
  if (plan === 'colonial' || plan === 'sessile-network') return nextFloat(rng) < 0.6 ? 'budding' : 'spores';
  if (plan === 'radial') return nextFloat(rng) < 0.5 ? 'budding' : 'eggs';
  const water = habitat === 'underwater' || habitat === 'ice-shell';
  return nextFloat(rng) < (water || plan === 'hexapod' ? 0.75 : 0.3) ? 'eggs' : 'live-birth';
}

function socialOf(rng: RngState, plan: BodyPlan): SocialStructure {
  const items: SocialStructure[] = ['solitary', 'family-bands', 'tribal', 'hierarchical', 'egalitarian', 'hive', 'collective-mind'];
  const w = plan === 'colonial' || plan === 'sessile-network' ? [0, 0, 0.5, 0.5, 1, 3, 5]
    : plan === 'hexapod' ? [0.3, 1, 2, 3, 1, 2.5, 0.3] : [0.4, 1.5, 3, 3, 2, 0.5, 0.2];
  return pick(rng, items, w);
}

function profileOf(id: string, name: string, body: BodyDescriptor, basis: LifeBasis, habitat: SpeciesHabitat, adaptability: number,
  minC: number, maxC: number): SpeciesProfile {
  const t = basis.meanTempC, g = body.gravityG, p = body.atmosphere?.pressureBar ?? 0;
  const spread = 0.7 + 0.6 * adaptability;
  const enclosed = habitat === 'ice-shell' || habitat === 'subsurface';
  const o2 = partialPressure(body.atmosphere, 'O2');
  const breathes: SpeciesProfile['breathes'] = enclosed || habitat === 'underwater' ? null
    : o2 >= 0.01 ? { gas: 'O2', partialPressureBar: { ideal: [0.7 * o2, 1.6 * o2], limit: [0.4 * o2, 6 * o2] } } : null;
  // What poisons humans may be ordinary air here: the species tolerates ten times its home levels.
  const toxic: Partial<Record<Gas, number>> = {};
  const human: Partial<Record<Gas, number>> = { CO2: 0.005, SO2: 1e-6, H2S: 2e-5, CO: 5e-5, NH3: 5e-5, CH4: 0.05 };
  for (const [gas, limit] of Object.entries(human) as [Gas, number][]) toxic[gas] = Math.max(limit, 10 * partialPressure(body.atmosphere, gas));
  if (o2 < 0.01 && !enclosed) toxic.O2 = 0.02; // anaerobes: free oxygen is a poison
  const lo = Math.min(t - 10 * spread, minC), hi = Math.max(t + 10 * spread, maxC);
  const water: SpeciesProfile['waterCoverage'] = habitat === 'underwater' || enclosed ? { ideal: [0.9, 1], limit: [0.4, 1] }
    : { ideal: [clamp01(basis.oceanShare - 0.25), clamp01(basis.oceanShare + 0.25)], limit: [0, 1] };
  const needs: ResourceKind[] = habitat === 'underwater' || enclosed ? ['water', 'organics', 'metals'] : basis.solvent === 'hydrocarbon' ? ['hydrocarbons', 'organics', 'silicates'] : ['water', 'organics', 'metals', 'silicates'];
  return {
    id, name, homeBodyId: body.id,
    temperatureC: { ideal: [r3(t - 10 * spread), r3(t + 10 * spread)], limit: [r3(lo - 60 * spread), r3(hi + 40 * spread)] },
    gravityG: { ideal: [r3(0.8 * g), r3(1.2 * g)], limit: [r3(0.05 * g), r3((g > 1.5 ? 2 : 2.5) * g)] },
    pressureBar: enclosed || habitat === 'underwater' ? { ideal: [0, Math.max(1, 1.5 * p)], limit: [0, Math.max(100, 10 * p)] }
      : { ideal: [r3(0.7 * p), r3(1.5 * p)], limit: [r3(Math.max(0.01, 0.06 * p)), r3(10 * p)] },
    breathes,
    toxicGases: toxic,
    radiationMSvYr: { ideal: [0, r3(Math.max(5, body.surface.radiationMSvYr * (enclosed ? 0.01 : 2)))], limit: [0, r3(Math.max(1000, body.surface.radiationMSvYr * (enclosed ? 0.1 : 20)))] },
    waterCoverage: water,
    needs,
    biochemistry: biochemistryOf(basis),
  };
}

const COVERINGS: SpeciesPortrait['covering'][] = ['skin', 'scales', 'fur', 'feathers', 'shell', 'gel', 'crystal'];

function portraitOf(rng: RngState, seed: number, plan: BodyPlan, habitat: SpeciesHabitat, extremes: SpeciesExtreme[], intelligence: number, starTempK: number): SpeciesPortrait {
  const radial = plan === 'radial' || plan === 'colonial';
  const symmetry: SpeciesPortrait['symmetry'] = plan === 'sessile-network' ? 'none' : radial ? 'radial' : 'bilateral';
  const limbsBy: Record<BodyPlan, [number, number]> = {
    'bilateral-biped': [2, 2], 'bilateral-quadruped': [4, 4], hexapod: [6, 6], radial: [5, 8], cephalopod: [0, 0],
    serpentine: [0, 2], colonial: [0, 0], floater: [0, 0], 'sessile-network': [0, 0],
  };
  const [lmin, lmax] = limbsBy[plan];
  const limbs = lmin + Math.floor(nextFloat(rng) * (lmax - lmin + 1));
  const manipulators = plan === 'cephalopod' ? 6 + Math.floor(nextFloat(rng) * 5) : plan === 'radial' ? limbs
    : plan === 'sessile-network' || plan === 'colonial' ? 3 + Math.floor(nextFloat(rng) * 6) : plan === 'floater' ? 2 + Math.floor(nextFloat(rng) * 6) : 2 + 2 * Math.floor(nextFloat(rng) * 2);
  const dark = extremes.includes('darkness');
  const eyes = habitat === 'ice-shell' || habitat === 'subsurface' ? (nextFloat(rng) < 0.7 ? 0 : 2) : dark ? 2 + Math.floor(nextFloat(rng) * 5) : 2 + 2 * Math.floor(nextFloat(rng) * 2);
  const cw = [3, 2, extremes.includes('cold') ? 4 : 1, habitat === 'aerial' ? 4 : 0.3, extremes.includes('high-gravity') ? 4 : 1, habitat === 'underwater' || plan === 'colonial' ? 3 : 0.2, extremes.includes('heat') ? 1.5 : 0.1];
  const covering = COVERINGS[pickWeighted(rng, cw)];
  const pw = [2, 1, 1, 1, dark || habitat === 'underwater' ? 4 : 0.2];
  const pattern = (['plain', 'striped', 'spotted', 'mottled', 'bioluminescent'] as const)[pickWeighted(rng, pw)];
  // Pigments absorb where the starlight is strongest: dark, reddish species under cool red suns.
  const baseHue = starTempK < 3800 ? 330 : starTempK < 5300 ? 25 : starTempK < 6500 ? 100 : 200;
  const hue = (baseHue + gauss(rng) * 50 + 360) % 360;
  const highG = extremes.includes('high-gravity');
  return {
    seed, symmetry,
    segments: clamp(Math.round(plan === 'serpentine' ? 5 + nextFloat(rng) * 3 : plan === 'hexapod' ? 3 : 1 + nextFloat(rng) * 3), 1, 8),
    limbs, manipulators, eyes, covering, pattern,
    hue: Math.round(hue), saturation: r3(clamp(0.25 + 0.5 * nextFloat(rng), 0, 1)), lightness: r3(clamp(starTempK < 3800 ? 0.25 + 0.2 * nextFloat(rng) : 0.35 + 0.3 * nextFloat(rng), 0, 1)),
    elongation: r3(clamp01(plan === 'serpentine' ? 0.85 + 0.15 * nextFloat(rng) : (highG ? 0.15 : 0.35) + 0.4 * nextFloat(rng))),
    headSize: r3(clamp01(0.25 + 0.35 * Math.min(2, intelligence) / 2 + 0.15 * nextFloat(rng))),
  };
}

/** The intelligent species that evolves (or would evolve) on a body with this basis. */
export function generateSpecies(universeSeed: string, body: BodyDescriptor, basis: LifeBasis, systemId: SystemId): SpeciesDescriptor {
  const rng = seedRng(`${universeSeed}|species|${body.id}`);
  const id = speciesIdOf(body.id);
  const habitat = habitatOf(rng, basis, body);
  const g = body.gravityG;
  const plan = PLANS[pickWeighted(rng, planWeights(habitat, g))];
  const extremes = extremesOf(body, basis, habitat);
  const dark = extremes.includes('darkness');
  const water = habitat === 'underwater' || habitat === 'ice-shell' || habitat === 'subsurface';
  // Size: buoyancy lets aquatic bodies grow; gravity keeps land bodies small and squat.
  const massKg = r3(clamp(60 * Math.exp(gauss(rng) * 0.8) * (water || habitat === 'aerial' ? 2.5 : 1) * Math.pow(Math.max(g, 0.1), water ? -0.3 : -1.4), 2, 5000));
  const shape = plan === 'serpentine' ? 2.2 : plan === 'floater' ? 1.8 : plan === 'bilateral-biped' ? 1.15 : 0.85;
  const sizeM = r3(clamp(1.6 * Math.cbrt(massKg / 70) * shape * Math.pow(Math.max(g, 0.1), water ? 0 : -0.25), 0.1, 40));
  const intelligence = r3(clamp(Math.exp(gauss(rng) * 0.3), 0.55, 2.6));
  const social = socialOf(rng, plan);
  const communication = communicationOf(rng, habitat, dark, plan);
  const reproduction = reproductionOf(rng, plan, social, habitat);
  const cold = basis.meanTempC < -5 || habitat === 'ice-shell';
  const lifespanYears = r3(clamp(70 * Math.pow(massKg / 70, 0.2) * Math.exp(gauss(rng) * 0.4) * (cold ? 1.8 : 1) * (basis.meanTempC > 40 ? 0.7 : 1), 5, 2000));
  const generationYears = r3(lifespanYears * clamp(0.18 + 0.12 * nextFloat(rng), 0.1, 0.4));
  const offspring = r3(reproduction === 'live-birth' ? 1 + 3 * nextFloat(rng) : reproduction === 'eggs' ? 4 + 60 * nextFloat(rng) ** 2
    : reproduction === 'budding' ? 2 + 4 * nextFloat(rng) : reproduction === 'spores' ? 200 + 2000 * nextFloat(rng) : 50 + 500 * nextFloat(rng));
  const adaptability = r3(clamp01(0.35 + 0.08 * extremes.length + 0.3 * nextFloat(rng)));
  const curiosity = r3(clamp01(0.3 + 0.5 * nextFloat(rng) + 0.1 * (intelligence - 1)));
  const aggression = r3(clamp01((social === 'hierarchical' ? 0.5 : social === 'collective-mind' ? 0.15 : 0.35) + 0.35 * (nextFloat(rng) - 0.5)));
  const cooperation = r3(clamp01((social === 'hive' || social === 'collective-mind' ? 0.85 : social === 'egalitarian' ? 0.7 : 0.5) + 0.3 * (nextFloat(rng) - 0.5)));
  // Technology: fire and metallurgy need air; manipulators and curiosity help; collective minds coordinate.
  const fire = water ? 0.4 : habitat === 'aerial' ? 0.6 : (body.atmosphere?.composition.O2 ?? 0) > 0.1 ? 1 : 0.7;
  const hands = plan === 'sessile-network' ? 0.5 : plan === 'floater' ? 0.7 : 1;
  const techPotential = r3(clamp(0.7 * Math.sqrt(intelligence) * fire * hands * (0.8 + 0.4 * curiosity), 0.05, 1));
  const name = speciesName(rng, communication);
  const climate = bodyDerived(universeSeed, body).climate;
  const profile = profileOf(id, name, body, basis, habitat, adaptability, climate.minTempC, climate.maxTempC);
  const portrait = portraitOf(rng, (body.seed ^ 0x5bd1e995) >>> 0, plan, habitat, extremes, intelligence, basis.starTempK);
  return {
    id, name, homeBodyId: body.id, homeSystemId: systemId, biochemistry: biochemistryOf(basis), habitat, extremes, bodyPlan: plan,
    massKg, sizeM, intelligence, lifespanYears, generationYears, reproduction, offspring, social, communication, adaptability, techPotential,
    temperament: { aggression, curiosity, cooperation }, profile, portrait,
  };
}
