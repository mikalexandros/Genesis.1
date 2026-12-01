/** Phase 5 catalogs: life stages and detectable signatures (data; the sim builder tunes values). */
import type { LifeStage, LifeStageDef, SignatureDef, SignatureKind } from '../types';

export const LIFE_STAGES: readonly LifeStageDef[] = [
  { id: 'none', index: 0, name: 'Lifeless', description: 'No life has arisen.', icon: 'planet' },
  { id: 'primitive', index: 1, name: 'Primitive organisms', description: 'The first self-copying organic chemistry and simple cells.', icon: 'flask' },
  { id: 'aquatic', index: 2, name: 'Simple aquatic life', description: 'Single-celled life and microbial mats fill the waters.', icon: 'water' },
  { id: 'complex', index: 3, name: 'Complex organisms', description: 'Multicellular organisms with specialised tissues.', icon: 'dna' },
  { id: 'land', index: 4, name: 'Land-based life', description: 'Life has conquered a new domain beyond the waters.', icon: 'leaf' },
  { id: 'intelligent', index: 5, name: 'Intelligent species', description: 'A tool-using, communicating species has evolved.', icon: 'eye' },
  { id: 'early-civ', index: 6, name: 'Primitive civilization', description: 'Settlements, agriculture and the first records.', icon: 'home' },
  { id: 'industrial', index: 7, name: 'Industrial civilization', description: 'Machines, chemical energy and radio.', icon: 'industry' },
  { id: 'advanced', index: 8, name: 'Advanced civilization', description: 'A post-industrial society working in orbit.', icon: 'satellite' },
  { id: 'spacefaring', index: 9, name: 'Spacefaring civilization', description: 'It lives across its own star system.', icon: 'rocket' },
  { id: 'collapsed', index: null, name: 'Collapsed civilization', description: 'The civilization fell apart; survivors remain and may rebuild.', icon: 'disaster' },
  { id: 'extinct', index: null, name: 'Extinct civilization', description: 'The intelligent species is gone; its ruins remain.', icon: 'clock' },
  { id: 'abandoned', index: null, name: 'Abandoned world', description: 'Its civilization left; empty cities remain.', icon: 'exploration' },
];

/** Stage scale of a living civilization (5..9), in order. */
export const CIV_STAGES = ['intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'] as const;

const BY_ID = new Map<LifeStage, LifeStageDef>(LIFE_STAGES.map((d) => [d.id, d]));
export function lifeStageDef(id: LifeStage): LifeStageDef {
  const d = BY_ID.get(id);
  if (!d) throw new Error(`Unknown life stage "${id}".`);
  return d;
}

/** Technosignature reach multiplier toward the target of the player's search programme ('life.observe'). */
export const LIFE_TARGET_REACH = 2;

export const SIGNATURE_DEFS: readonly SignatureDef[] = [
  { id: 'disequilibrium', category: 'biosignature', name: 'Atmospheric disequilibrium', description: 'Oxygen and methane (or another reactive pair) coexist: something keeps replenishing them.', minKnowledge: 2, reachStat: null, reachScale: 1 },
  { id: 'red-edge', category: 'biosignature', name: 'Vegetation red edge', description: 'Reflected light jumps at the edge of the pigment band: photosynthetic surfaces.', minKnowledge: 2, reachStat: null, reachScale: 1 },
  { id: 'radio-leakage', category: 'technosignature', name: 'Radio leakage', description: 'Narrow-band artificial radio emission.', minKnowledge: null, reachStat: 'detectRadioLy', reachScale: 1 },
  { id: 'beacon', category: 'technosignature', name: 'Deliberate beacon', description: 'A powerful, repeating artificial signal aimed outward.', minKnowledge: null, reachStat: 'detectRadioLy', reachScale: 5 },
  { id: 'city-lights', category: 'technosignature', name: 'Night-side city lights', description: 'Artificial light on the night side of the planet.', minKnowledge: 1, reachStat: 'detectOpticalLy', reachScale: 1 },
  { id: 'industrial-pollutants', category: 'technosignature', name: 'Industrial pollutants', description: 'Gases nature does not make (CFCs, NO2) in the atmosphere.', minKnowledge: 2, reachStat: 'detectSpectraLy', reachScale: 1 },
  { id: 'megastructure', category: 'technosignature', name: 'Megastructure', description: 'Waste heat and dimming of artificial structures around the planet or star.', minKnowledge: null, reachStat: 'detectInfraredLy', reachScale: 1 },
  { id: 'settlements', category: 'technosignature', name: 'Settlements', description: 'Fields, roads and towns on the mapped surface: a civilization without radio.', minKnowledge: 3, reachStat: null, reachScale: 1 },
  { id: 'ruins', category: 'technosignature', name: 'Ruins', description: 'Geometric remains of a civilization on the mapped surface.', minKnowledge: 3, reachStat: null, reachScale: 1 },
];

const SIG_BY_ID = new Map<SignatureKind, SignatureDef>(SIGNATURE_DEFS.map((d) => [d.id, d]));
export function signatureDef(id: SignatureKind): SignatureDef {
  const d = SIG_BY_ID.get(id);
  if (!d) throw new Error(`Unknown signature "${id}".`);
  return d;
}
