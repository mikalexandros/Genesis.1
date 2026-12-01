/**
 * Technology catalog, part four (Phase 5): searching for life and intelligence beyond the Solar System.
 * These raise the technosignature reach stats (`detect*Ly`, light-years; see SIGNATURE_DEFS in
 * data/life.ts): radio leakage and beacons, night-side lights, industrial gases, waste heat. Existing
 * observation technologies gain the matching reach in LIFE_EXTRA_EFFECTS. Every entry also has a small
 * effect at home. Entries are merged with the rest of the catalog by date (see techs.ts).
 */
import type { EffectDef, TechId } from '../types';
import { add, mul } from './stats';
import type { TechEntry } from './techsExpansion';

export const LIFE_TECHS: TechEntry[] = [
  {
    id: 'radio-astronomy', name: 'Radio Astronomy', domain: 'science', era: 'atomic', icon: 'satellite', year: 1951,
    requires: ['radar'],
    effects: [add('detectRadioLy', 0.5), mul('research', 0.005)],
    description: 'Dishes and antenna fields map the radio sky: pulsars, quasars, the hydrogen line — and anything artificial.',
    discoveryText: 'The sky has a radio voice. Great dishes turn toward the stars and listen.',
  },
  {
    id: 'seti', name: 'Search for Extraterrestrial Intelligence', domain: 'science', era: 'atomic', icon: 'eye', year: 1960,
    requires: ['radio-astronomy', 'electronics'],
    effects: [add('detectRadioLy', 1), add('education', 0.002)],
    description: 'Narrow-band searches for artificial signals; a targeted programme can be pointed at one nearby system.',
    discoveryText: 'A radio telescope is pointed at a nearby sunlike star to listen for someone else. The silence becomes a question.',
  },
  {
    id: 'radio-arrays', name: 'Square-Kilometre Radio Arrays', domain: 'science', era: 'information', icon: 'satellite', year: 2032,
    requires: ['seti', 'internet'],
    effects: [add('detectRadioLy', 12), mul('research', 0.01)],
    description: 'Thousands of linked antennas with a square kilometre of collecting area: sensitive enough to hear another world\'s ordinary radio leakage.',
    discoveryText: 'A continent-wide array hears the faint whisper of planets around the nearest stars.',
  },
  {
    id: 'waste-heat-surveys', name: 'Waste-Heat Sky Surveys', domain: 'space', era: 'intelligence', icon: 'star', year: 2041,
    requires: ['space-telescopes'],
    effects: [add('detectInfraredLy', 30), mul('research', 0.01)],
    description: 'Infrared surveys look for stars that glow too warmly for their light: the waste heat of structures built around them.',
    discoveryText: 'Every nearby star\'s heat is weighed against its light. Anything that hides starlight and glows instead would stand out.',
  },
  {
    id: 'technosignature-spectroscopy', name: 'Technosignature Spectroscopy', domain: 'science', era: 'intelligence', icon: 'flask', year: 2046,
    requires: ['space-telescopes', 'synbio'],
    effects: [add('detectSpectraLy', 10), mul('research', 0.01)],
    description: 'Spectra of planetary atmospheres searched for gases no geology or biology makes: CFCs, NO2 from combustion.',
    discoveryText: 'Atmospheres are read for the chemistry of industry — the fingerprints of factories light-years away.',
  },
  {
    id: 'far-side-observatory', name: 'Far-Side Radio Observatory', domain: 'space', era: 'intelligence', icon: 'satellite', year: 2086,
    requires: ['radio-arrays', 'lunar-base'],
    effects: [add('detectRadioLy', 30), mul('research', 0.01)],
    description: 'A radio telescope on the far side of the Moon, shielded from Earth\'s own noise.',
    discoveryText: 'Behind the Moon, in the quietest place near Earth, a crater becomes an ear.',
  },
];

/** Reach the existing observation technologies add for technosignatures. */
export const LIFE_EXTRA_EFFECTS: Readonly<Record<TechId, EffectDef[]>> = {
  'planet-imagers': [add('detectOpticalLy', 12), add('detectSpectraLy', 6)],
  'interferometers': [add('detectOpticalLy', 25), add('detectSpectraLy', 20)],
  'interstellar-probes': [add('detectRadioLy', 10)],
  'gravity-lens': [add('detectOpticalLy', 40), add('detectSpectraLy', 30), add('detectInfraredLy', 40)],
};
