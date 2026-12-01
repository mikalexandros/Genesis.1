/**
 * Phase 6 catalogs: mission types, orbital infrastructure, anomaly kinds, space stages.
 *
 * CONTRACT DATA (ids, names, targets, requirements) — the sim builder calibrates the numbers
 * (costs, durations, risks, effects) and may add technologies / effects; ids are shared with the UI
 * and the renderer and must not change. Costs are ¤ at launch-cost factor 1 (modern GDP ≈ 1e14 ¤/yr, treasury
 * income ≈ 1e13 ¤/yr; reusable rockets halve the factor, so a modern lander costs about a month of income).
 */
import type { AnomalyDef, InfrastructureDef, MissionTypeDef, SpaceStageDef } from '../types';
import { add, mul } from './stats';

export const MISSION_TYPES: readonly MissionTypeDef[] = [
  {
    id: 'sounding-rocket', name: 'Sounding rocket', icon: 'rocket', stage: 1,
    description: 'A suborbital flight that tests rockets and samples the upper atmosphere.',
    requires: ['rocketry'], requiresByRange: { orbit: [] },
    baseCost: 2e10, buildYears: 0.5, operationsYears: 0, baseRisk: 0.15, crew: 0, knowledgeTo: null,
  },
  {
    id: 'satellite', name: 'Satellite launch', icon: 'satellite', stage: 2,
    description: 'Puts a constellation or observation satellite into orbit around the home world.',
    requires: ['satellites'], requiresByRange: { orbit: [] },
    builds: ['comms-constellation', 'earth-observation', 'navigation-constellation', 'deep-space-network'],
    baseCost: 2e11, buildYears: 1, operationsYears: 0, baseRisk: 0.08, crew: 0, knowledgeTo: null,
  },
  {
    id: 'space-station', name: 'Space station', icon: 'satellite', stage: 3,
    description: 'Assembles a crewed station in orbit: research in microgravity and a base to assemble bigger craft.',
    requires: ['space-station'], requiresByRange: { orbit: [] }, builds: ['space-station', 'orbital-shipyard'],
    baseCost: 1.5e12, buildYears: 4, operationsYears: 0, baseRisk: 0.06, crew: 3, knowledgeTo: null,
  },
  {
    id: 'probe-flyby', name: 'Flyby probe', icon: 'exploration', stage: 2,
    description: 'A robotic probe that passes close to a world once: its atmosphere and overall character become known.',
    requires: ['rocketry'], requiresByRange: { moon: [], planets: [] },
    baseCost: 3e11, buildYears: 2, operationsYears: 0, baseRisk: 0.12, crew: 0, knowledgeTo: 2, investigates: false,
  },
  {
    id: 'probe-orbiter', name: 'Orbiter', icon: 'satellite', stage: 3,
    description: 'Orbits a world for years and maps it: surface, resources from orbit, anomalies.',
    requires: ['satellites'], requiresByRange: { moon: [], planets: [] },
    baseCost: 6e11, buildYears: 3, operationsYears: 4, baseRisk: 0.1, crew: 0, knowledgeTo: 3, investigates: true,
  },
  {
    id: 'probe-lander', name: 'Lander', icon: 'exploration', stage: 4,
    description: 'Lands instruments on the surface: assays its resources and searches for life in place.',
    requires: ['moon-landing'], requiresByRange: { moon: [], planets: [] }, needsSurface: true,
    baseCost: 1e12, buildYears: 3, operationsYears: 2, baseRisk: 0.18, crew: 0, knowledgeTo: 3, prospects: true, investigates: true,
  },
  {
    id: 'sample-return', name: 'Sample return', icon: 'flask', stage: 5,
    description: 'Brings material back to home laboratories: the surest resource assay and life test.',
    requires: ['reusable-rockets'], requiresByRange: { moon: [], planets: ['asteroid-prospecting'] }, needsSurface: true,
    baseCost: 2e12, buildYears: 4, operationsYears: 0, baseRisk: 0.2, crew: 0, knowledgeTo: 3, prospects: true, investigates: true,
  },
  {
    id: 'crewed', name: 'Crewed mission', icon: 'rocket', stage: 4,
    description: 'Sends people to orbit, the Moon or — with pressurised habitats and an orbital station — other planets.',
    requires: ['moon-landing'], requiresByRange: { orbit: [], moon: [], planets: ['pressure-habitats'] },
    infrastructureByRange: { planets: ['space-station'] },
    baseCost: 3e12, buildYears: 4, operationsYears: 0.1, baseRisk: 0.08, crew: 4, knowledgeTo: 3, prospects: true, investigates: true,
  },
  {
    id: 'survey-ship', name: 'Survey ship', icon: 'exploration', stage: 7,
    description: 'A fusion-driven crewed survey of a distant world — or, with an interstellar drive, of a whole star system: full mapping, assays, anomaly investigation and contact.',
    requires: ['fusion-drive'], requiresByRange: { moon: [], planets: [], interstellar: ['generation-ships'] },
    infrastructureByRange: { moon: ['space-station'], planets: ['space-station'], interstellar: ['orbital-shipyard'] }, systemTarget: true,
    baseCost: 8e12, buildYears: 5, operationsYears: 3, baseRisk: 0.07, crew: 12, knowledgeTo: 3, prospects: true, investigates: true, contacts: true,
  },
  {
    id: 'outpost-ship', name: 'Outpost ship', icon: 'home', stage: 5,
    description: 'Lands a research outpost with its first crew; it then needs supplies from home.',
    requires: ['lunar-base'], requiresByRange: { moon: [], planets: ['mars-outpost'] }, infrastructureByRange: { planets: ['space-station'] },
    needsSurface: true, founds: 'outpost',
    baseCost: 1.5e13, buildYears: 6, operationsYears: 0, baseRisk: 0.1, crew: 0, knowledgeTo: 3, prospects: true,
  },
  {
    id: 'colony-ship', name: 'Colony ship', icon: 'home', stage: 8,
    description: 'Carries settlers to found a colony or turn an outpost into one; between stars with the interstellar drive of the day.',
    requires: ['orbital-habitats'], requiresByRange: { moon: [], planets: [], interstellar: ['generation-ships'] },
    infrastructureByRange: { moon: ['orbital-shipyard'], planets: ['orbital-shipyard'], interstellar: ['orbital-shipyard'] },
    needsSurface: true, founds: 'colony',
    baseCost: 5e13, buildYears: 10, operationsYears: 0, baseRisk: 0.12, crew: 0, knowledgeTo: 3, prospects: true,
  },
  {
    id: 'interstellar-probe', name: 'Interstellar probe', icon: 'star', stage: 9,
    description: 'A probe sent to another star at a fraction of light speed. Decades on the way; it sees the system as it is now.',
    requires: ['interstellar-probes'], requiresByRange: { interstellar: [] }, systemTarget: true,
    baseCost: 1e14, buildYears: 10, operationsYears: 20, baseRisk: 0.25, crew: 0, knowledgeTo: 3, investigates: true, contacts: true,
  },
];

export const INFRASTRUCTURE_DEFS: readonly InfrastructureDef[] = [
  {
    id: 'comms-constellation', name: 'Communications constellation', icon: 'satellite',
    description: 'Relays data and calls worldwide: faster research and commerce.',
    requires: ['satellites'], builtBy: 'satellite', effects: [mul('research', 0.005), mul('services', 0.01)],
    maxUnits: 4, upkeep: 2e10, lifetimeYears: 15, provides: [],
  },
  {
    id: 'earth-observation', name: 'Earth-observation satellites', icon: 'eye',
    description: 'Watches crops, storms and coasts: better harvests and earlier disaster warnings.',
    requires: ['satellites'], builtBy: 'satellite', effects: [mul('disasterLoss', -0.03), mul('foodYield', 0.005)],
    maxUnits: 3, upkeep: 1.5e10, lifetimeYears: 12, provides: [],
  },
  {
    id: 'navigation-constellation', name: 'Navigation constellation', icon: 'globe',
    description: 'Positioning for transport and logistics.',
    requires: ['gps'], builtBy: 'satellite', effects: [mul('productivity', 0.004)],
    maxUnits: 2, upkeep: 1.5e10, lifetimeYears: 15, provides: [],
  },
  {
    id: 'deep-space-network', name: 'Deep-space relay network', icon: 'satellite',
    description: 'Relay satellites and dishes that keep contact with distant craft: deep missions fail less often.',
    requires: ['space-station'], builtBy: 'satellite', effects: [mul('missionRisk', -0.1)],
    maxUnits: 2, upkeep: 3e10, lifetimeYears: 25, provides: ['relay'],
  },
  {
    id: 'space-station', name: 'Space station', icon: 'satellite',
    description: 'A crewed laboratory in orbit, and the yard where deep-space craft are assembled.',
    requires: ['space-station'], builtBy: 'space-station', effects: [mul('research', 0.01), add('launchCapacity', 1)],
    maxUnits: 3, upkeep: 1e11, lifetimeYears: 30, provides: ['assembly'],
  },
  {
    id: 'orbital-shipyard', name: 'Orbital shipyard', icon: 'gear',
    description: 'Builds large ships in orbit from lunar and asteroid material: cheaper launches, colony ships possible.',
    requires: ['orbital-industry'], builtBy: 'space-station', effects: [mul('launchCost', -0.2), add('launchCapacity', 2)],
    maxUnits: 2, upkeep: 3e11, lifetimeYears: null, provides: ['assembly', 'shipyard'],
  },
];

export const ANOMALY_DEFS: readonly AnomalyDef[] = [
  { kind: 'signal', name: 'Unusual signal', icon: 'eye', noticeLevel: 1, investigateBy: ['probe-orbiter', 'survey-ship', 'interstellar-probe'],
    description: 'A repeating emission that no known natural process explains well.' },
  { kind: 'ruins', name: 'Ancient ruins', icon: 'globe', noticeLevel: 3, investigateBy: ['probe-lander', 'crewed', 'survey-ship', 'interstellar-probe'],
    description: 'Structures left by a civilization that is gone.' },
  { kind: 'exotic-geology', name: 'Exotic geology', icon: 'mining', noticeLevel: 2, investigateBy: ['probe-orbiter', 'probe-lander', 'sample-return', 'crewed', 'survey-ship', 'interstellar-probe'],
    description: 'Formations or minerals that challenge planetary science.' },
  { kind: 'derelict-probe', name: 'Derelict probe', icon: 'satellite', noticeLevel: 2, investigateBy: ['probe-orbiter', 'crewed', 'survey-ship', 'interstellar-probe'],
    description: 'A dead spacecraft that was not built by your species.' },
  { kind: 'volatile-reservoir', name: 'Volatile reservoir', icon: 'water', noticeLevel: 2, investigateBy: ['probe-lander', 'sample-return', 'crewed', 'survey-ship', 'interstellar-probe'],
    description: 'A large buried store of ice or gas — water, air and fuel for settlers.' },
  { kind: 'microfossils', name: 'Possible microfossils', icon: 'dna', noticeLevel: 3, investigateBy: ['probe-lander', 'sample-return', 'crewed', 'survey-ship', 'interstellar-probe'],
    description: 'Mineral shapes that may be the remains of ancient microbes.' },
];

export const SPACE_STAGES: readonly SpaceStageDef[] = [
  { stage: 1, name: 'Early rockets', techIds: ['rocketry'], description: 'Rockets reach the edge of space.' },
  { stage: 2, name: 'Orbital satellites', techIds: ['satellites'], description: 'Machines circle the world and probes fly past its neighbours.' },
  { stage: 3, name: 'Space stations', techIds: ['space-station'], description: 'People live in orbit; orbiters map other worlds.' },
  { stage: 4, name: 'Crewed missions', techIds: ['moon-landing'], missionTypes: ['crewed'], description: 'People travel beyond the home world.' },
  { stage: 5, name: 'Lunar exploration', techIds: ['lunar-base'], description: 'A permanent presence on the Moon.' },
  { stage: 6, name: 'Mars exploration', techIds: ['mars-outpost'], description: 'Crews and outposts on another planet.' },
  { stage: 7, name: 'Interplanetary travel', techIds: ['fusion-drive'], description: 'Fast ships reach every world of the system.' },
  { stage: 8, name: 'Advanced spacecraft', techIds: ['orbital-habitats'], description: 'Colony ships and habitats for large populations.' },
  { stage: 9, name: 'Interstellar exploration', techIds: ['interstellar-probes'], description: 'Probes cross the gulf to other stars.' },
  { stage: 10, name: 'Galactic expansion', techIds: ['interstellar-colonization'], missionTypes: ['colony-ship'], description: 'A colony in another star system: the civilization becomes interstellar, governed across the light delay.' },
];

const TYPE_BY_ID = new Map(MISSION_TYPES.map((t) => [t.id, t]));
export function findMissionType(id: string): MissionTypeDef | undefined {
  return TYPE_BY_ID.get(id as MissionTypeDef['id']);
}
const INFRA_BY_ID = new Map(INFRASTRUCTURE_DEFS.map((d) => [d.id, d]));
export function findInfrastructure(id: string): InfrastructureDef | undefined {
  return INFRA_BY_ID.get(id as InfrastructureDef['id']);
}

/* ---- balance of the space model (sim/space) ---- */

/** Fixed grid of the space step (years). */
export const SPACE_TICK_YEARS = 0.5;
/** Share of the cost refunded by 'mission.cancel' (planned missions only). */
export const CANCEL_REFUND = 0.8;
/** Finished missions kept in SpaceState.missions (oldest dropped first). */
export const MAX_FINISHED_MISSIONS = 60;
/** Incidents kept per settlement. */
export const MAX_INCIDENTS = 12;
/** Ascent: a launched craft is 'launched' this long before it is 'in-transit'. */
export const ASCENT_YEARS = 0.01;
/** Population an outpost founded by a technology starts with (its yield is then the technology's old yield). */
export const TECH_OUTPOST_POP = 40;
/** Settlers: default and maximum per ship. */
export const SETTLERS = { outpost: { default: 24, max: 200 }, colony: { default: 2000, max: 20000 } } as const;
/** ¤ per settler carried (× launch cost factor). */
export const SETTLER_COST = { outpost: 2e9, colony: 3e8 } as const;
/** Generation ships travel at this share of the probe speed. */
export const GENERATION_SHIP_SPEED = 0.3;
/** Fusion torch ships: share of the Hohmann time, and they need no launch window. */
export const FUSION_TRAVEL_SHARE = 0.15;
