/**
 * Upgrade catalog — the player's main lever on a civilization.
 *
 * An upgrade line has many levels. Every level of a line grants the same `effects` (multiplicative
 * effects compound level over level), costs a share of GDP that grows with the level, takes a
 * number of era paces to develop and adds a little permanent upkeep. How far a line can be
 * developed is gated by the era (`caps`) and, for some lines, by technologies.
 *
 * Trade-offs are part of the data: an effect that hurts the civilization (see the stat's
 * `higherIsBetter`) is reported to the player as a consequence of the level.
 */
import type { EffectDef, TechId, UpgradeDef, UpgradeId } from '../types';
import { add, mul } from './stats';

/** Private balancing fields on top of the public UpgradeDef. */
export interface UpgradeSpec extends UpgradeDef {
  /** Effects granted by EACH level. */
  effects: EffectDef[];
  /** Highest level that can be developed in each era (indexed by era index). */
  caps: readonly number[];
  /** Technology needed before the line can be developed at all. */
  requiresTech?: TechId;
  /** Levels at or above `level` additionally need `tech`. */
  gates?: readonly { level: number; tech: TechId }[];
  /** Cost of the first level as a share of yearly GDP (later levels: see COST_GROWTH_PER_LEVEL). */
  costShare: number;
  /** Development time of the first level, in era paces. */
  buildPaces: number;
  /** Upkeep of each owned level: share of GDP per era pace. */
  upkeepShare: number;
}

/** Each owned level makes the next one this much more expensive (linear, relative to level 1). */
export const COST_GROWTH_PER_LEVEL = 0.1;
/** Each owned level makes the next one take this much longer (linear, relative to level 1). */
export const BUILD_GROWTH_PER_LEVEL = 0.03;

type Caps = readonly [number, number, number, number, number, number, number, number, number, number, number];

interface Entry extends Omit<UpgradeSpec, 'maxLevel' | 'caps' | 'costShare' | 'buildPaces' | 'upkeepShare'> {
  caps: Caps;
  costShare?: number;
  buildPaces?: number;
  upkeepShare?: number;
}

const DEFAULT_COST_SHARE = 0.02;
const DEFAULT_BUILD_PACES = 1;
const DEFAULT_UPKEEP_SHARE = 0.00015;

//                         stone anc cla med ren ind ato inf int fus ipl
const ENTRIES: Entry[] = [
  /* ------------------------------------------------------------ population */
  {
    id: 'population-growth', category: 'population', name: 'Population Growth', icon: 'population',
    description: 'Midwifery, family support and settlement programmes that raise the birth rate.',
    effects: [mul('fertility', 0.025), add('quality', -0.003)],
    caps: [2, 4, 6, 8, 10, 12, 14, 16, 18, 19, 20],
    costShare: 0.015,
  },
  {
    id: 'education', category: 'population', name: 'Education', icon: 'education',
    description: 'Teachers, schools and literacy for an ever larger share of the people.',
    effects: [add('education', 0.022), mul('research', 0.015)],
    caps: [1, 2, 4, 5, 7, 10, 13, 16, 18, 19, 20],
    upkeepShare: 0.00025, buildPaces: 1.4,
  },
  {
    id: 'healthcare', category: 'population', name: 'Healthcare', icon: 'health',
    description: 'Healers, hospitals and public medicine.',
    effects: [add('health', 0.022)],
    caps: [1, 3, 4, 5, 7, 10, 13, 16, 18, 19, 20],
    upkeepShare: 0.00025,
  },
  {
    id: 'housing', category: 'population', name: 'Housing', icon: 'housing',
    description: 'Durable dwellings and room for growing settlements.',
    effects: [mul('habitat', 0.15), add('quality', 0.004), add('health', 0.003), mul('landUse', 0.015)],
    caps: [2, 5, 8, 10, 12, 14, 16, 18, 20, 22, 24],
    buildPaces: 1.2,
  },
  {
    id: 'quality-of-life', category: 'population', name: 'Quality of Life', icon: 'quality',
    description: 'Leisure, culture, public spaces and services that make life worth living.',
    effects: [add('quality', 0.012), add('stability', 0.006), mul('productivity', -0.004)],
    caps: [1, 2, 4, 5, 7, 9, 12, 15, 17, 19, 20],
  },
  {
    id: 'social-development', category: 'population', name: 'Social Development', icon: 'society',
    description: 'Law, institutions and social safety nets that hold a society together.',
    effects: [add('stability', 0.016), mul('treasury', 0.02), add('education', 0.003)],
    caps: [1, 3, 5, 6, 8, 10, 12, 15, 17, 19, 20],
    buildPaces: 1.4,
  },

  /* ------------------------------------------------------------ economy */
  {
    id: 'agriculture', category: 'economy', name: 'Agriculture', icon: 'agriculture',
    description: 'More intensive farming: irrigation, better breeds, more land under the plough.',
    effects: [mul('foodYield', 0.15), mul('landUse', 0.03), mul('emissions', 0.01)],
    caps: [2, 5, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  },
  {
    id: 'mining', category: 'economy', name: 'Mining', icon: 'mining',
    description: 'Deeper and wider extraction of stone, ores and fuels.',
    effects: [mul('industry', 0.02), mul('resourceUse', 0.04), mul('landUse', 0.01), mul('emissions', 0.015)],
    caps: [1, 3, 5, 6, 8, 10, 12, 14, 16, 18, 20],
  },
  {
    id: 'energy-production', category: 'economy', name: 'Energy Production', icon: 'energy',
    description: 'More fuel gathered, more mills, plants and generating capacity per person.',
    effects: [mul('energyOutput', 0.1), mul('landUse', 0.01)],
    caps: [2, 4, 5, 6, 8, 11, 14, 17, 20, 23, 26],
    buildPaces: 1.2,
  },
  {
    id: 'manufacturing', category: 'economy', name: 'Manufacturing', icon: 'industry',
    description: 'Workshops, then factories, turning raw materials into goods.',
    effects: [mul('industry', 0.04), mul('energyIntensity', 0.02), mul('emissions', 0.03)],
    caps: [0, 2, 4, 5, 7, 10, 13, 16, 18, 19, 20],
    buildPaces: 1.2,
  },
  {
    id: 'trade', category: 'economy', name: 'Trade', icon: 'trade',
    description: 'Markets, routes and merchants moving goods to where they are worth most.',
    effects: [mul('productivity', 0.02), mul('treasury', 0.03), mul('emissions', 0.01)],
    caps: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 20],
  },
  {
    id: 'research-funding', category: 'economy', name: 'Research Funding', icon: 'research',
    description: 'Patronage and budgets that let more people spend their lives on discovery.',
    effects: [mul('research', 0.1)],
    caps: [0, 1, 3, 4, 6, 8, 11, 14, 16, 18, 20],
    upkeepShare: 0.0005, costShare: 0.015,
  },
  {
    id: 'infrastructure', category: 'economy', name: 'Infrastructure', icon: 'infrastructure',
    description: 'Roads, ports, water and networks that everything else relies on.',
    effects: [mul('productivity', 0.015), mul('habitat', 0.04), mul('treasury', 0.01), add('health', 0.004), mul('landUse', 0.01)],
    caps: [0, 2, 4, 5, 7, 10, 13, 16, 18, 19, 20],
    costShare: 0.03, buildPaces: 1.6, upkeepShare: 0.00025,
  },

  /* ------------------------------------------------------------ technology */
  {
    id: 'scientific-research', category: 'technology', name: 'Scientific Research', icon: 'science',
    description: 'Libraries, observatories and laboratories, and the people who work in them.',
    effects: [mul('research', 0.07), add('education', 0.004)],
    caps: [0, 1, 2, 3, 5, 8, 11, 14, 16, 18, 20],
    requiresTech: 'writing',
    upkeepShare: 0.0003, buildPaces: 1.4,
  },
  {
    id: 'automation', category: 'technology', name: 'Automation', icon: 'automation',
    description: 'Machines that do the work of hands — and, later, of minds.',
    effects: [mul('productivity', 0.035), mul('industry', 0.02), mul('energyIntensity', 0.02), add('stability', -0.01)],
    caps: [0, 0, 0, 0, 0, 2, 5, 8, 12, 15, 18],
    requiresTech: 'steam',
    costShare: 0.025,
  },
  {
    id: 'computing', category: 'technology', name: 'Computing', icon: 'computing',
    description: 'Processing power and software woven into every activity.',
    effects: [mul('research', 0.06), mul('productivity', 0.02), mul('energyIntensity', 0.015)],
    caps: [0, 0, 0, 0, 0, 0, 3, 7, 11, 14, 17],
    requiresTech: 'computing',
  },
  {
    id: 'artificial-intelligence', category: 'technology', name: 'Artificial Intelligence', icon: 'ai',
    description: 'Learning systems deployed across science, industry and administration.',
    effects: [mul('research', 0.09), mul('productivity', 0.04), mul('energyIntensity', 0.03), add('stability', -0.012)],
    caps: [0, 0, 0, 0, 0, 0, 0, 3, 8, 12, 16],
    requiresTech: 'ai',
    costShare: 0.025,
  },
  {
    id: 'biotechnology', category: 'technology', name: 'Biotechnology', icon: 'biotech',
    description: 'Engineered crops, vaccines and therapies.',
    effects: [mul('foodYield', 0.05), add('health', 0.012), mul('landUse', -0.02)],
    caps: [0, 0, 0, 0, 0, 0, 2, 5, 9, 12, 15],
    requiresTech: 'genetics',
  },
  {
    id: 'energy-technology', category: 'technology', name: 'Energy Technology', icon: 'energyTech',
    description: 'Cleaner generation and more efficient use of every joule.',
    effects: [add('cleanEnergy', 0.03), mul('energyIntensity', -0.03)],
    caps: [0, 0, 0, 0, 0, 2, 5, 8, 12, 16, 20],
    requiresTech: 'electricity',
    gates: [{ level: 10, tech: 'storage' }, { level: 14, tech: 'fusion' }],
    costShare: 0.025, buildPaces: 1.2,
  },
  {
    id: 'space-technology', category: 'technology', name: 'Space Technology', icon: 'space',
    description: 'Satellites for communication, navigation and observation; later, off-world resources.',
    effects: [mul('research', 0.03), mul('productivity', 0.01), mul('disasterLoss', -0.03), mul('resourceUse', -0.02)],
    caps: [0, 0, 0, 0, 0, 0, 2, 4, 7, 11, 16],
    requiresTech: 'rocketry',
    gates: [{ level: 9, tech: 'orbital-industry' }],
    costShare: 0.03, buildPaces: 1.4,
  },

  /* ------------------------------------------------------------ environment */
  {
    id: 'climate-adaptation', category: 'environment', name: 'Climate Adaptation', icon: 'climate',
    description: 'Flood defences, resilient crops and cities built for a changing climate.',
    effects: [mul('climateDamage', -0.07)],
    caps: [1, 2, 3, 4, 5, 6, 8, 10, 13, 16, 18],
  },
  {
    id: 'pollution-management', category: 'environment', name: 'Pollution Management', icon: 'pollution',
    description: 'Waste handling, filters and clean-air and clean-water rules.',
    effects: [mul('emissions', -0.07), mul('industry', -0.005)],
    caps: [0, 1, 2, 3, 4, 6, 8, 11, 14, 16, 18],
  },
  {
    id: 'resource-conservation', category: 'environment', name: 'Resource Conservation', icon: 'conservation',
    description: 'Managed forests, recycling and careful use of what cannot be replaced.',
    effects: [mul('resourceUse', -0.06), mul('energyIntensity', -0.015), mul('productivity', -0.003)],
    caps: [0, 1, 2, 3, 4, 6, 8, 11, 14, 16, 18],
  },
  {
    id: 'environmental-protection', category: 'environment', name: 'Environmental Protection', icon: 'protection',
    description: 'Reserves, restoration and limits on what may be cleared or drained.',
    effects: [mul('landUse', -0.05), mul('carbonSink', 0.12), mul('productivity', -0.005)],
    caps: [0, 0, 1, 2, 3, 5, 7, 10, 13, 16, 18],
    upkeepShare: 0.0003,
  },
  {
    id: 'disaster-preparedness', category: 'environment', name: 'Disaster Preparedness', icon: 'disaster',
    description: 'Granaries, warning systems, building codes and emergency services.',
    effects: [mul('disasterLoss', -0.07), mul('foodStorage', 0.06)],
    caps: [1, 2, 3, 4, 5, 6, 8, 10, 13, 16, 18],
  },
];

export const UPGRADES: readonly UpgradeSpec[] = ENTRIES.map((e) => ({
  ...e,
  maxLevel: e.caps[e.caps.length - 1],
  costShare: e.costShare ?? DEFAULT_COST_SHARE,
  buildPaces: e.buildPaces ?? DEFAULT_BUILD_PACES,
  upkeepShare: e.upkeepShare ?? DEFAULT_UPKEEP_SHARE,
}));

const BY_ID = new Map<UpgradeId, UpgradeSpec>(UPGRADES.map((u) => [u.id, u]));

export function findUpgrade(id: UpgradeId): UpgradeSpec | undefined {
  return BY_ID.get(id);
}
