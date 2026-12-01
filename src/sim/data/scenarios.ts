/**
 * Starting points on the cosmic timeline. The four human-era scenarios run on the civilization
 * model; the cosmic and biological ones need systems that arrive in later phases.
 *
 * A playable scenario states only what a model cannot derive: the date, the technologies and
 * development levels already achieved, the population and the state of the environment (including
 * the carbon in the air and the height of the sea, which remember the past). GDP,
 * energy, growth, indices and everything else then come out of the simulation's own formulas.
 */
import type { BodyId, ScenarioDef, ScenarioId, SystemId, TechId, UpgradeCategory, UpgradeId } from '../types';
import { CE_EPOCH_AGE } from '../types';

const NOW = CE_EPOCH_AGE + 2026;

export interface ScenarioSetup {
  /** Every technology up to and including this one (catalog order) is already known. */
  techThrough: TechId;
  /** Later catalog entries (merged by date) that are nonetheless known at the start. */
  extraTechs?: TechId[];
  /** Home-system bodies already mapped at the start (stored knowledge levels, e.g. by orbiters and rovers). */
  knownBodies?: Partial<Record<BodyId, 1 | 2 | 3>>;
  population: number;
  /** Starting treasury as a share of yearly GDP. */
  treasuryShare: number;
  /** Development level of each line as a fraction of what the starting era allows… */
  levelFraction: Record<Exclude<UpgradeCategory, 'military' | 'space'>, number>;
  /** …unless a line is listed here explicitly. */
  levels?: Partial<Record<UpgradeId, number>>;
  environment: { pollution: number; co2ppm: number; climateAnomalyC: number; seaLevelM: number; biodiversity: number; resourceDepletion: number };
  /**
   * Colonies in other star systems already founded at the start: the first of `systems` with a solid world and no native
   * civilization gets one, `yearsAgo` before the start (Phase 7 'interstellar' start).
   */
  colonies?: { systems: SystemId[]; population: number; yearsAgo: number }[];
}

const LATER =
  'Not playable yet: this beginning needs systems that arrive in later phases';

export const SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'bigbang', order: 0, name: 'The Big Bang', startAge: 0, startLabel: 'Universe Age: 0 years',
    tagline: 'Begin where everything begins.',
    description: 'Space, time, matter and energy emerge. Watch the first atoms, stars and galaxies form.',
    available: false, unavailableNote: `${LATER} (cosmic evolution: matter, stars and galaxy formation).`,
  },
  {
    id: 'milkyway', order: 1, name: 'Birth of the Milky Way', startAge: 187_000_000, startLabel: 'Universe Age: 187 million years',
    tagline: 'A galaxy gathers out of the dark.',
    description: 'Gas clouds collapse into the first generations of stars of what will become our galaxy.',
    available: false, unavailableNote: `${LATER} (galaxy formation and stellar life cycles).`,
  },
  {
    id: 'earth-formation', order: 2, name: 'Formation of Earth', startAge: NOW - 4_540_000_000, startLabel: 'Earth Age: 0 years',
    tagline: 'A molten world in a young solar system.',
    description: 'Dust and rock around a newborn Sun gather into a planet, 4.54 billion years before the present.',
    available: false, unavailableNote: `${LATER} (planet formation, geology and climate over deep time).`,
  },
  {
    id: 'first-life', order: 3, name: 'First Life', startAge: NOW - 3_800_000_000, startLabel: '3.8 billion years ago',
    tagline: 'Chemistry becomes biology.',
    description: 'In the oceans of the young Earth, the first self-replicating cells appear.',
    available: false, unavailableNote: `${LATER} (the evolution of life, from microbes to minds).`,
  },
  {
    id: 'prehistoric', order: 4, name: 'Prehistoric Era', startAge: CE_EPOCH_AGE - 49_999, startLabel: '50,000 BCE',
    tagline: 'A few million people, fire and stone.',
    description: 'Bands of hunter-gatherers have tools and fire, and little else. Language, farming and cities are all still to come.',
    available: true,
  },
  {
    id: 'civilization', order: 5, name: 'Dawn of Civilization', startAge: CE_EPOCH_AGE - 3_999, startLabel: '4000 BCE',
    tagline: 'The first cities rise.',
    description: 'Farming villages have grown into the first cities. Writing, metal and empire lie ahead.',
    available: true,
  },
  {
    id: 'modern', order: 6, name: 'Modern Era', startAge: NOW, startLabel: 'Year 2026',
    tagline: 'Eight billion people at a turning point.',
    description: 'A networked, industrial planet: richer than ever, warming, and close to machines that think.',
    available: true,
  },
  {
    id: 'future', order: 7, name: 'Future Era', startAge: CE_EPOCH_AGE + 2500, startLabel: 'Year 2500',
    tagline: 'An interplanetary civilization.',
    description: 'Fusion, thinking machines and industry in orbit have transformed humanity. The home world still bears the scars of how it got here.',
    available: true,
  },
  {
    id: 'interstellar', order: 8, name: 'Interstellar Dawn', startAge: CE_EPOCH_AGE + 3000, startLabel: 'Year 3000',
    tagline: 'The first colony beyond the Sun.',
    description: 'Generation ships have crossed to the nearest stars. A young colony hears from home only once every few years — galactic expansion begins.',
    available: true,
  },
];

export const SCENARIO_SETUPS: Readonly<Record<ScenarioId, ScenarioSetup>> = {
  prehistoric: {
    techThrough: 'fire', population: 2.0e6, treasuryShare: 0.03,
    levelFraction: { population: 0, economy: 0, technology: 0, environment: 0 },
    environment: { pollution: 0, co2ppm: 280, climateAnomalyC: 0, seaLevelM: 0, biodiversity: 1, resourceDepletion: 0 },
  },
  civilization: {
    techThrough: 'cities', population: 2.0e7, treasuryShare: 0.03,
    levelFraction: { population: 0.4, economy: 0.4, technology: 0, environment: 0 },
    levels: { agriculture: 1 },
    environment: { pollution: 0, co2ppm: 280, climateAnomalyC: 0, seaLevelM: 0, biodiversity: 0.97, resourceDepletion: 0.001 },
  },
  modern: {
    techThrough: 'ai', population: 8.2e9, treasuryShare: 0.05,
    // JWST (2021) is in service by 2026; orbiters, landers and rovers have mapped these worlds.
    extraTechs: ['space-telescopes'],
    knownBodies: {
      'sol:mercury': 3, 'sol:venus': 3, 'sol:mars': 3, 'sol:jupiter:io': 3, 'sol:jupiter:europa': 3,
      'sol:jupiter:ganymede': 3, 'sol:jupiter:callisto': 3, 'sol:saturn:titan': 3,
    },
    levelFraction: { population: 0.8, economy: 0.85, technology: 0.8, environment: 0.5 },
    levels: {
      'population-growth': 8, education: 14, healthcare: 12, housing: 16, 'quality-of-life': 12, 'social-development': 13,
      agriculture: 18, mining: 13, 'energy-production': 17, manufacturing: 15, trade: 14, 'research-funding': 11, infrastructure: 14,
      'scientific-research': 12, automation: 7, computing: 6, 'artificial-intelligence': 2, biotechnology: 4,
      'energy-technology': 6, 'space-technology': 3,
      'climate-adaptation': 4, 'pollution-management': 6, 'resource-conservation': 5, 'environmental-protection': 5,
      'disaster-preparedness': 7,
    },
    environment: { pollution: 0.45, co2ppm: 425, climateAnomalyC: 1.3, seaLevelM: 0.23, biodiversity: 0.6, resourceDepletion: 0.3 },
  },
  future: {
    techThrough: 'molecular', population: 1.9e10, treasuryShare: 0.05,
    levelFraction: { population: 0.85, economy: 0.85, technology: 0.85, environment: 0.8 },
    levels: { 'population-growth': 8 },
    environment: { pollution: 0.3, co2ppm: 312, climateAnomalyC: 0.4, seaLevelM: 1.1, biodiversity: 0.5, resourceDepletion: 0.78 },
  },
  interstellar: {
    techThrough: 'interstellar-colonization', population: 2.4e10, treasuryShare: 0.08,
    levelFraction: { population: 0.9, economy: 0.9, technology: 0.9, environment: 0.85 },
    levels: { 'population-growth': 8 },
    environment: { pollution: 0.2, co2ppm: 300, climateAnomalyC: 0.25, seaLevelM: 1.3, biodiversity: 0.52, resourceDepletion: 0.82 },
    // A generation ship reached the nearest stars a few decades ago.
    colonies: [{ systems: ['proxima-centauri', 'alpha-centauri-a', 'alpha-centauri-b', 'barnards-star', 'wolf-359', 'lalande-21185'], population: 12000, yearsAgo: 30 }],
  },
};

export function findScenario(id: ScenarioId): ScenarioDef | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
