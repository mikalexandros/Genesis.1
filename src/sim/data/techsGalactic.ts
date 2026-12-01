/**
 * Phase 7 technologies: the road from generation ships to interstellar civilization. Each unlocks a drive tier
 * (data/galaxy.ts DRIVE_TIERS) or the galactic-expansion stage; none is faster than light. Merged into the catalog by
 * date like the other parts (see techs.ts); costs are calibrated like every other technology.
 */
import type { TechEntry } from './techsExpansion';
import { add, mul } from './stats';

export const GALACTIC_TECHS: TechEntry[] = [
  {
    id: 'interstellar-colonization', name: 'Interstellar Colonization', domain: 'space', era: 'interplanetary', icon: 'galaxy', year: 2960,
    requires: ['generation-ships'],
    effects: [mul('research', 0.1), add('stability', 0.006)],
    description: 'Law, logistics and medicine for colonies light-years from home: charters, delayed command, closed ecologies for centuries.',
    discoveryText: 'Charters are drafted for colonies that will hear from home only once in a decade. Galactic expansion begins.',
  },
  {
    id: 'antimatter-starships', name: 'Antimatter Starships', domain: 'space', era: 'interplanetary', icon: 'rocket', year: 3080,
    requires: ['interstellar-colonization', 'antimatter'],
    effects: [mul('research', 0.1), add('probeSpeedC', 0.06)],
    description: 'Crewed ships driven by stored antimatter reach about 15 % of light speed.',
    discoveryText: 'A crewed ship reaches a seventh of the speed of light. Neighbouring stars are a generation away instead of a century.',
  },
  {
    id: 'beamed-sails', name: 'Beamed Propulsion', domain: 'space', era: 'interplanetary', icon: 'star', year: 3250,
    requires: ['antimatter-starships', 'stellar-power'],
    effects: [mul('research', 0.1), add('probeSpeedC', 0.1)],
    description: 'Space-based solar power feeds laser arrays that push light sails to 30 % of light speed.',
    discoveryText: 'A beam from the inner system pushes a sail kilometres wide. Ships ride on sunlight focused across light-years.',
  },
  {
    id: 'relativistic-flight', name: 'Relativistic Flight', domain: 'space', era: 'interplanetary', icon: 'galaxy', year: 3500,
    requires: ['beamed-sails', 'megastructures'],
    effects: [mul('research', 0.1), add('probeSpeedC', 0.15)],
    description: 'Shielded ships cruise at half the speed of light; time aboard runs measurably slower.',
    discoveryText: 'A ship crosses ten light-years in twenty years. Still slower than light — the stars remain far apart, but no longer unreachable.',
  },
];
