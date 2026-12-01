/**
 * Phase 7 catalogs: interstellar drive tiers, treaties, colony charters, large-scale events.
 * Ids are part of the contract (types.ts "galactic civilizations"); NUMBERS, technologies and effects are
 * first placeholders that the sim builder calibrates (and may extend with dedicated technologies).
 */
import { add, mul } from './stats';
import type { ColonyCharterDef, DriveTierDef, DriveTierId, GalacticEventDef, GalacticEventKind, TreatyDef, TreatyId, ColonyCharter } from '../types';

/**
 * Ordered slowest first; a civilization has the last tier whose technologies are all researched. Speeds are cruise
 * speeds of crewed ships (generation ships first, then faster and faster drives); none is faster than light.
 * `rangeLy` is how far from a base (Sol or a colony) ships of the tier are sent: beyond it neither the crews' lifetimes
 * nor resupply and communication across the delay are workable.
 */
export const DRIVE_TIERS: readonly DriveTierDef[] = [
  { id: 'none', name: 'No interstellar drive', description: 'Ships cannot cross between stars.', requires: [], speedC: 0, accelYears: 0, rangeLy: 0, speculative: false },
  { id: 'fusion-pulse', name: 'Fusion pulse drive', description: 'Fusion micro-explosions push generation ships to about 5 % of light speed: a century to the nearest stars.', requires: ['fusion-drive', 'generation-ships'], speedC: 0.05, accelYears: 2, rangeLy: 12, speculative: false },
  { id: 'antimatter', name: 'Antimatter drive', description: 'Matter–antimatter annihilation drives ships at about 15 % of light speed.', requires: ['antimatter-starships'], speedC: 0.15, accelYears: 1.5, rangeLy: 30, speculative: false },
  { id: 'beamed-sail', name: 'Beamed sails', description: 'Laser arrays powered by stellar collectors push light sails to 30 % of light speed; they brake with magnetic sails.', requires: ['beamed-sails'], speedC: 0.3, accelYears: 1, rangeLy: 60, speculative: false },
  { id: 'relativistic', name: 'Relativistic drive', description: 'Ships approach half of light speed; still slower than light, so every journey takes years.', requires: ['relativistic-flight'], speedC: 0.5, accelYears: 1, rangeLy: 120, speculative: false },
];

export const TREATY_DEFS: readonly TreatyDef[] = [
  { id: 'non-aggression', name: 'Non-aggression pact', icon: 'shield', description: 'Both sides renounce force; border incidents become rare.', minAttitude: -0.2, minTrust: 0.1, requires: [], effects: [add('security', 0.01)], tensionFactor: 0.4 },
  { id: 'research-pact', name: 'Research pact', icon: 'flask', description: 'A standing exchange of scientific results across the light delay.', minAttitude: 0.2, minTrust: 0.3, requires: ['non-aggression'], effects: [mul('research', 0.05)], tensionFactor: 0.8 },
  { id: 'trade-accord', name: 'Trade accord', icon: 'trade', description: 'Regular exchange of designs and rare goods across the light delay.', minAttitude: 0.1, minTrust: 0.25, requires: ['non-aggression'], effects: [mul('productivity', 0.03), mul('treasury', 0.02)], tensionFactor: 0.8 },
  { id: 'alliance', name: 'Alliance', icon: 'diplomacy', description: 'Mutual defence and shared frontiers (needs the galactic-expansion stage).', minAttitude: 0.5, minTrust: 0.6, requires: ['non-aggression', 'research-pact'], effects: [add('security', 0.03), add('stability', 0.01)], tensionFactor: 0.2 },
];

export const COLONY_CHARTERS: readonly ColonyCharterDef[] = [
  { id: 'directed', name: 'Directed from home', description: 'Every decision waits for orders from the home world: all output is shared, but resentment grows with the delay.', yieldShare: 1, loyaltyDrift: -0.01, growthFactor: 1, upkeepFactor: 1 },
  { id: 'chartered', name: 'Chartered colony', description: 'Local government within a charter; a share of its output stays local.', yieldShare: 0.7, loyaltyDrift: 0, growthFactor: 1.1, upkeepFactor: 0.8 },
  { id: 'self-governing', name: 'Self-governing', description: 'The colony runs itself and sends what it chooses; it stays loyal because it is free.', yieldShare: 0.4, loyaltyDrift: 0.01, growthFactor: 1.2, upkeepFactor: 0.5 },
];

/**
 * Natural events: `ratePerKyr` is the chance per thousand years that one is OBSERVED from Sol (rates from astronomy:
 * a supernova within ~1,500 ly every ~100,000 years, a gamma-ray burst pointed at us far rarer; interstellar objects
 * are common but small). Effects at magnitude 1 (a supernova at 50 ly; magnitude falls with distance squared).
 */
export const GALACTIC_EVENT_DEFS: readonly GalacticEventDef[] = [
  { kind: 'supernova', name: 'Nearby supernova', icon: 'star', description: 'A massive star explodes. Within a few dozen light-years its radiation strips ozone, harming crops and health; farther away it is a spectacle and a laboratory.', ratePerKyr: 0.01, effects: [mul('foodYield', -0.12), mul('health', -0.03), mul('epidemic', 0.2)], durationYears: 60 },
  { kind: 'gamma-ray-burst', name: 'Gamma-ray burst', icon: 'star', description: 'A narrow beam of gamma rays from a collapsing star sweeps across the system; the ozone layer is depleted for decades.', ratePerKyr: 0.001, effects: [mul('foodYield', -0.25), mul('health', -0.06), add('stability', -0.02)], durationYears: 40 },
  { kind: 'rogue-planet', name: 'Rogue planet passage', icon: 'globe', description: 'A planet without a star drifts through the outer system, shaking comets loose from their distant cloud.', ratePerKyr: 0.02, effects: [mul('disasterLoss', 0.15)], durationYears: 300 },
  { kind: 'interstellar-object', name: 'Interstellar object', icon: 'exploration', description: 'A body from another star crosses the inner system on a hyperbolic path; its composition tells of another planetary system.', ratePerKyr: 2, effects: [mul('research', 0.01)], durationYears: 10 },
  { kind: 'signal-wave', name: 'Alien signal wave', icon: 'eye', description: 'Deliberate transmissions from a civilization far beyond the neighbourhood sweep past Sol: a message from thousands of years ago.', ratePerKyr: 0.05, effects: [mul('research', 0.04), add('stability', -0.006)], durationYears: 50 },
  { kind: 'civ-collapse', name: 'Civilization collapse', icon: 'disaster', description: 'A known alien civilization falls apart; its frontier is abandoned.', ratePerKyr: 0, effects: [], durationYears: 0 },
  { kind: 'new-intelligence', name: 'New intelligent species', icon: 'dna', description: 'A species on a known world reaches intelligence.', ratePerKyr: 0, effects: [], durationYears: 0 },
  { kind: 'civs-contact', name: 'Two civilizations meet', icon: 'diplomacy', description: 'The frontiers of two alien civilizations meet: knowledge flows from the more advanced to the other.', ratePerKyr: 0, effects: [], durationYears: 0 },
];

/** Space stage of galactic expansion (gates the charters and treaties below). */
export const GALACTIC_STAGE = 10;
/** Least space stage at which each charter can be ordered (directed: always). */
export const CHARTER_MIN_STAGE: Readonly<Record<ColonyCharter, number>> = { directed: 0, chartered: GALACTIC_STAGE, 'self-governing': GALACTIC_STAGE };
/** Least space stage at which a treaty can be proposed. */
export const TREATY_MIN_STAGE: Readonly<Partial<Record<TreatyId, number>>> = { alliance: GALACTIC_STAGE };

const TIER = new Map(DRIVE_TIERS.map((t) => [t.id, t]));
export const findDriveTier = (id: DriveTierId): DriveTierDef => TIER.get(id) ?? DRIVE_TIERS[0];
const TREATY = new Map(TREATY_DEFS.map((t) => [t.id, t]));
export const findTreaty = (id: string): TreatyDef | undefined => TREATY.get(id as TreatyId);
const CHARTER = new Map(COLONY_CHARTERS.map((c) => [c.id, c]));
export const findCharter = (id: string): ColonyCharterDef | undefined => CHARTER.get(id as ColonyCharter);
const EVENT = new Map(GALACTIC_EVENT_DEFS.map((e) => [e.kind, e]));
export const findGalacticEvent = (kind: string): GalacticEventDef | undefined => EVENT.get(kind as GalacticEventKind);

/**
 * Galaxy step grid, years: the grid of the alien civilizations' own model (life/civ.ts LIFE_TICK_YEARS). Messages,
 * orders and news take effect at the first tick at or after their arrival (light delays are years to centuries).
 */
export const GALAXY_TICK_YEARS = 2;
