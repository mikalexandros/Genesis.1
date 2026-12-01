/**
 * Technology catalog — the breakthrough discoveries, from stone tools to stellar energy. The wider
 * tree around them lives in techsExpansion.ts and is merged in below.
 *
 * Everything a technology does is in its `effects` (numeric, applied by the modifier pipeline),
 * `advancesEra`, and the references other data makes to it (prerequisites of later technologies,
 * `requiresTech` / `gates` of upgrade lines). Texts shown to the player about what a discovery
 * changes are generated from those facts, never written by hand.
 *
 * Order matters: the catalog is in dependency order (a technology only requires earlier entries),
 * which is also the historical order. Scenarios grant "everything up to X".
 */
import type { BodyId, TechDef, TechId } from '../types';
import { add, mul } from './stats';
import { TECH_COSTS } from './techCosts';
import { EXPANSION, type TechEntry } from './techsExpansion';
import { PLANETARY, PLANETARY_EXTRA_EFFECTS } from './techsPlanetary';
import { LIFE_EXTRA_EFFECTS, LIFE_TECHS } from './techsLife';
import { SPACE_EXTRA_EFFECTS } from './techsSpace';
import { GALACTIC_TECHS } from './techsGalactic';

/** Private extensions of the public TechDef shape. */
export interface TechSpec extends TechDef {
  /**
   * Calendar year (astronomical numbering, negative = BCE) around which a civilization developing
   * at the historical pace makes this discovery. Research costs are calibrated against it.
   */
  year: number;
  /** Raises what is known about celestial bodies when discovered. */
  reveals?: { level: 1 | 2 | 3; bodies: 'system' | BodyId[] };
  /**
   * A crewed settlement on this body of the home system: the effects are what it yields on a world
   * as suitable as the species' home; they are scaled by the body's suitability for the species with
   * the civilization's adaptations (stats/modifiers.ts, planetary/suitability.ts `settlementEfficiency`).
   */
  settlement?: BodyId;
}

type Entry = TechEntry;

const CORE: Entry[] = [
  /* ------------------------------------------------------------ stone age */
  {
    id: 'toolmaking', name: 'Stone Toolmaking', domain: 'industry', era: 'stone', icon: 'gear', year: -2_600_000,
    effects: [mul('productivity', 0.1), mul('foodYield', 0.2)],
    description: 'Shaped stone blades, scrapers and points.',
    discoveryText: 'A struck flake of stone becomes an edge — the first deliberate technology.',
  },
  {
    id: 'fire', name: 'Control of Fire', domain: 'science', era: 'stone', icon: 'fire', year: -400_000,
    requires: ['toolmaking'],
    effects: [mul('energyOutput', 0.5), mul('foodYield', 0.15), mul('habitat', 0.2), add('health', 0.02)],
    description: 'Hearths for warmth, protection and cooked food.',
    discoveryText: 'Fire is kept, carried and rekindled at will. Night and cold lose some of their power.',
  },
  {
    id: 'language', name: 'Symbolic Language', domain: 'society', era: 'stone', icon: 'book', year: -44_000,
    requires: ['fire'],
    effects: [mul('research', 0.5), mul('productivity', 0.05), add('education', 0.01), add('stability', 0.03)],
    description: 'Rich speech, story and symbol let knowledge outlive the individual.',
    discoveryText: 'Stories, plans and names pass from one generation to the next. Knowledge now accumulates.',
  },
  {
    id: 'clothing', name: 'Clothing & Shelter', domain: 'society', era: 'stone', icon: 'home', year: -36_000,
    requires: ['fire'],
    effects: [mul('habitat', 0.6), mul('foodYield', 0.1), add('health', 0.01)],
    description: 'Sewn hides and built shelters open cold lands to settlement.',
    discoveryText: 'With needle, hide and hut, people settle lands that winter once closed to them.',
  },
  {
    id: 'hunting', name: 'Projectile Hunting', domain: 'industry', era: 'stone', icon: 'eye', year: -22_000,
    requires: ['toolmaking', 'language'],
    effects: [mul('foodYield', 0.25), mul('landUse', 0.15)],
    description: 'Spear-throwers and bows make large game a reliable food source.',
    discoveryText: 'Hunters now kill from a distance. Food is more plentiful — and the great herds begin to thin.',
  },
  {
    id: 'agriculture', name: 'Agriculture', domain: 'industry', era: 'stone', icon: 'agriculture', year: -9_500,
    requires: ['language', 'hunting'], major: true,
    effects: [mul('foodYield', 4), mul('habitat', 3.5), mul('landUse', 1.5), add('health', -0.01)],
    description: 'Sowing and harvesting domesticated plants.',
    discoveryText: 'Seeds saved from one harvest are sown for the next. A field can feed many times more people than a forest.',
  },
  {
    id: 'husbandry', name: 'Animal Husbandry', domain: 'industry', era: 'stone', icon: 'leaf', year: -8_000,
    requires: ['agriculture'],
    effects: [mul('foodYield', 0.3), mul('energyOutput', 0.4), mul('productivity', 0.03), mul('landUse', 0.2), add('health', -0.01), mul('epidemic', 0.1)],
    description: 'Herds for meat, milk, wool and muscle power.',
    discoveryText: 'Tamed herds give food and labour — and bring new diseases into the village.',
  },
  {
    id: 'pottery', name: 'Pottery & Storage', domain: 'industry', era: 'stone', icon: 'water', year: -6_500,
    requires: ['agriculture'],
    effects: [mul('foodYield', 0.15), mul('disasterLoss', -0.1), add('health', 0.01), mul('foodStorage', 1)],
    description: 'Fired vessels keep grain and water safe through lean seasons.',
    discoveryText: 'Sealed jars carry the surplus of a good year into a bad one.',
  },
  {
    id: 'cities', name: 'First Cities', domain: 'society', era: 'ancient', icon: 'home', year: -4_300,
    requires: ['clothing', 'husbandry', 'pottery'], advancesEra: 'ancient', major: true,
    effects: [
      mul('habitat', 0.8), mul('productivity', 0.1), mul('research', 0.4), mul('treasury', 0.1),
      mul('landUse', 0.1), add('health', -0.015), add('urbanisation', 0.02), mul('epidemic', 0.15),
    ],
    description: 'Dense permanent settlements with specialised labour and central stores.',
    discoveryText: 'Thousands now live within one wall. Specialists, markets and rulers appear — and history quickens.',
  },

  /* ------------------------------------------------------------ ancient */
  {
    id: 'wheel', name: 'The Wheel', domain: 'industry', era: 'ancient', icon: 'wheel', year: -3_500,
    requires: ['cities'],
    effects: [mul('productivity', 0.06), mul('foodYield', 0.1), mul('industry', 0.05)],
    description: 'Carts, potter\'s wheels and the ox-drawn plough.',
    discoveryText: 'Loads roll instead of being dragged. Fields are ploughed deeper and goods travel farther.',
  },
  {
    id: 'writing', name: 'Writing', domain: 'society', era: 'ancient', icon: 'book', year: -3_200,
    requires: ['cities'], major: true,
    effects: [mul('research', 0.6), mul('treasury', 0.1), add('education', 0.03), add('stability', 0.03)],
    description: 'Durable records for law, trade, taxation and knowledge.',
    discoveryText: 'Marks on clay hold a debt, a law, a star table. Memory no longer depends on the living.',
  },
  {
    id: 'bronze', name: 'Bronze Working', domain: 'industry', era: 'ancient', icon: 'mining', year: -2_800,
    requires: ['cities'],
    effects: [mul('industry', 0.12), mul('foodYield', 0.08), mul('resourceUse', 0.1)],
    description: 'Smelted copper and tin for tools that keep an edge.',
    discoveryText: 'Ore becomes metal. Tools last longer, and mines begin to scar the hills.',
  },
  {
    id: 'mathematics', name: 'Mathematics', domain: 'science', era: 'ancient', icon: 'science', year: -1_900,
    requires: ['writing'],
    effects: [mul('research', 0.35), mul('productivity', 0.03), add('education', 0.01)],
    description: 'Number, geometry and calculation as tools of thought.',
    discoveryText: 'Land is surveyed, calendars are computed and the motions of the sky are predicted.',
  },
  {
    id: 'sailing', name: 'Seafaring', domain: 'industry', era: 'ancient', icon: 'trade', year: -1_500,
    requires: ['wheel'],
    effects: [mul('productivity', 0.06), mul('habitat', 0.15), mul('foodYield', 0.08)],
    description: 'Sail and keel carry cargo and settlers across open water.',
    discoveryText: 'Ships link distant shores into one web of trade, fishing grounds and new colonies.',
  },
  {
    id: 'iron', name: 'Iron Working', domain: 'industry', era: 'classical', icon: 'industry', year: -1_000,
    requires: ['bronze'], advancesEra: 'classical', major: true,
    effects: [mul('foodYield', 0.3), mul('industry', 0.15), mul('habitat', 0.15), mul('landUse', 0.15), mul('resourceUse', 0.1)],
    description: 'Cheap, hard metal for ploughs, axes and tools for everyone.',
    discoveryText: 'Iron is everywhere and anyone can own it. Forests fall to the axe and heavy soils to the plough.',
  },

  /* ------------------------------------------------------------ classical */
  {
    id: 'currency', name: 'Coinage', domain: 'society', era: 'classical', icon: 'trade', year: -600,
    requires: ['bronze', 'mathematics'],
    effects: [mul('productivity', 0.07), mul('treasury', 0.12), mul('services', 0.06)],
    description: 'Standard money makes exchange and taxation simple.',
    discoveryText: 'Stamped metal of trusted weight replaces barter. Markets — and tax collectors — flourish.',
  },
  {
    id: 'philosophy', name: 'Philosophy', domain: 'science', era: 'classical', icon: 'book', year: -450,
    requires: ['mathematics', 'iron'],
    effects: [mul('research', 0.3), add('education', 0.02), add('stability', 0.02)],
    description: 'Systematic reasoning about nature, ethics and the state.',
    discoveryText: 'Schools of thought argue from evidence and logic. The habit of asking "why" takes root.',
  },
  {
    id: 'engineering', name: 'Engineering', domain: 'industry', era: 'classical', icon: 'infrastructure', year: -100,
    requires: ['mathematics', 'iron'],
    effects: [mul('habitat', 0.4), mul('productivity', 0.05), mul('energyOutput', 0.15), mul('foodYield', 0.12), add('health', 0.02), add('urbanisation', 0.015)],
    description: 'Roads, aqueducts, arches, irrigation and the water wheel.',
    discoveryText: 'Clean water flows into great cities along stone channels, and roads bind provinces together.',
  },
  {
    id: 'croprotation', name: 'Crop Rotation', domain: 'industry', era: 'medieval', icon: 'agriculture', year: 700,
    requires: ['iron', 'engineering'], advancesEra: 'medieval',
    effects: [mul('foodYield', 0.35), mul('habitat', 0.15)],
    description: 'Heavy ploughs and rotating fields keep soils fertile.',
    discoveryText: 'Fields rest and recover in turn. Harvests rise and villages multiply across the heavy northern soils.',
  },

  /* ------------------------------------------------------------ medieval */
  {
    id: 'mills', name: 'Wind & Water Mills', domain: 'industry', era: 'medieval', icon: 'energy', year: 1000,
    requires: ['engineering', 'croprotation'],
    effects: [mul('energyOutput', 0.3), mul('industry', 0.1)],
    description: 'Machines driven by rivers and wind grind, saw and hammer.',
    discoveryText: 'Rivers and wind do the work of many hands. Mechanical power becomes commonplace.',
  },
  {
    id: 'universities', name: 'Universities', domain: 'science', era: 'medieval', icon: 'education', year: 1150,
    requires: ['philosophy', 'croprotation'],
    effects: [mul('research', 0.35), add('education', 0.03)],
    description: 'Permanent communities of scholars and students.',
    discoveryText: 'Scholars gather in chartered schools that outlast their founders. Learning becomes an institution.',
  },
  {
    id: 'navigation', name: 'Ocean Navigation', domain: 'industry', era: 'medieval', icon: 'globe', year: 1380,
    requires: ['sailing', 'mathematics', 'croprotation'],
    effects: [mul('productivity', 0.08), mul('foodYield', 0.15), mul('habitat', 0.2), add('health', -0.01), mul('epidemic', 0.15)],
    description: 'Compass, astrolabe and ocean-going ships connect the continents.',
    discoveryText: 'Ships cross whole oceans. Crops, goods, people — and plagues — now travel the entire world.',
  },
  {
    id: 'printing', name: 'Printing Press', domain: 'society', era: 'renaissance', icon: 'book', year: 1450,
    requires: ['universities'], advancesEra: 'renaissance', major: true,
    effects: [mul('research', 0.5), mul('productivity', 0.05), add('education', 0.05)],
    description: 'Movable type makes books cheap and ideas unstoppable.',
    discoveryText: 'A book that took a scribe a year is printed in a day. Ideas spread faster than they can be suppressed.',
  },

  /* ------------------------------------------------------------ renaissance */
  {
    id: 'banking', name: 'Banking & Finance', domain: 'society', era: 'renaissance', icon: 'chart', year: 1550,
    requires: ['currency', 'printing'],
    effects: [mul('productivity', 0.1), mul('treasury', 0.15), add('stability', -0.01), mul('services', 0.08)],
    description: 'Credit, joint-stock companies and public debt mobilise capital.',
    discoveryText: 'Credit and shared ventures fund what no single purse could — along with the first great financial crises.',
  },
  {
    id: 'scientific-method', name: 'Scientific Method', domain: 'science', era: 'renaissance', icon: 'flask', year: 1650,
    requires: ['printing'], major: true,
    effects: [mul('research', 0.8), add('education', 0.02), add('health', 0.01)],
    reveals: { level: 1, bodies: 'system' },
    description: 'Hypothesis, experiment, measurement and peer scrutiny.',
    discoveryText: 'Nature is questioned by experiment and answered in mathematics. Telescopes reveal new worlds in the sky.',
  },
  {
    id: 'agronomy', name: 'Scientific Agriculture', domain: 'industry', era: 'renaissance', icon: 'agriculture', year: 1720,
    requires: ['croprotation', 'scientific-method'],
    effects: [mul('foodYield', 0.4), mul('landUse', 0.08)],
    description: 'Selective breeding, new crops and enclosed, improved farmland.',
    discoveryText: 'Farming becomes an experimental science. Yields climb, and fewer farmers feed more people.',
  },
  {
    id: 'steam', name: 'Steam Power', domain: 'industry', era: 'industrial', icon: 'industry', year: 1770,
    requires: ['scientific-method', 'mills'], advancesEra: 'industrial', major: true,
    effects: [
      mul('industry', 0.3), mul('energyOutput', 0.8), mul('productivity', 0.05), mul('foodYield', 0.15), mul('habitat', 0.3),
      mul('emissions', 0.2), add('fossil', 0.45), add('urbanisation', 0.03),
    ],
    description: 'Coal-fired engines drive factories, pumps and railways.',
    discoveryText: 'Heat becomes motion. Coal now does the work of millions — and its smoke begins to gather in the air.',
  },

  /* ------------------------------------------------------------ industrial */
  {
    id: 'sanitation', name: 'Germ Theory & Sanitation', domain: 'science', era: 'industrial', icon: 'health', year: 1860,
    requires: ['scientific-method', 'steam'],
    effects: [mul('habitat', 0.5), add('health', 0.12), add('urbanisation', 0.04), mul('epidemic', -0.3)],
    description: 'Clean water, sewers, antisepsis and the microbial cause of disease.',
    discoveryText: 'Invisible organisms are found to cause disease. Sewers and clean water make great cities survivable.',
  },
  {
    id: 'electricity', name: 'Electricity', domain: 'science', era: 'industrial', icon: 'energy', year: 1880,
    requires: ['steam'], major: true,
    effects: [
      mul('industry', 0.2), mul('productivity', 0.08), mul('research', 0.15), mul('energyOutput', 0.4), mul('habitat', 0.3),
      mul('foodYield', 0.15), mul('energyIntensity', -0.08), add('fossil', 0.15), add('urbanisation', 0.03),
    ],
    description: 'Generators, grids, motors and electric light.',
    discoveryText: 'Power flows through wires to every workshop and home. For the first time, the night side of the world begins to glow.',
  },
  {
    id: 'combustion', name: 'Internal Combustion', domain: 'industry', era: 'industrial', icon: 'gear', year: 1895,
    requires: ['steam'],
    effects: [
      mul('industry', 0.12), mul('productivity', 0.06), mul('foodYield', 0.4), mul('energyOutput', 0.4), mul('habitat', 0.25),
      mul('emissions', 0.15), add('fossil', 0.25), add('urbanisation', 0.025),
    ],
    description: 'Oil-burning engines for vehicles, tractors and aircraft.',
    discoveryText: 'Compact engines burning oil put the world on wheels and wings, and mechanise the farm.',
  },
  {
    id: 'fertilizer', name: 'Synthetic Fertilizer', domain: 'industry', era: 'industrial', icon: 'flask', year: 1912,
    requires: ['agronomy', 'electricity'],
    effects: [mul('foodYield', 1.2), mul('emissions', 0.1), mul('landUse', 0.05)],
    description: 'Nitrogen fixed from the air feeds crops at industrial scale.',
    discoveryText: 'Bread from air: fixed nitrogen more than doubles what a field can yield.',
  },
  {
    id: 'atomic-theory', name: 'Atomic Theory', domain: 'science', era: 'industrial', icon: 'atom', year: 1925,
    requires: ['electricity'],
    effects: [mul('research', 0.25)],
    description: 'The structure of the atom, quantum mechanics and relativity.',
    discoveryText: 'Matter turns out to be made of quanta and probabilities. Physics is rebuilt from its foundations.',
  },
  {
    id: 'antibiotics', name: 'Antibiotics & Vaccines', domain: 'science', era: 'industrial', icon: 'health', year: 1940,
    requires: ['sanitation', 'electricity'],
    effects: [add('health', 0.14), mul('epidemic', -0.4)],
    description: 'Mass immunisation and drugs that cure bacterial infection.',
    discoveryText: 'Infections that killed for millennia are cured in days. Death rates fall faster than at any time in history.',
  },
  {
    id: 'fission', name: 'Nuclear Fission', domain: 'science', era: 'atomic', icon: 'atom', year: 1945,
    requires: ['atomic-theory'], advancesEra: 'atomic', major: true,
    effects: [mul('energyOutput', 0.15), mul('research', 0.1), add('cleanEnergy', 0.04)],
    description: 'Energy released by splitting heavy nuclei.',
    discoveryText: 'The nucleus is split. A kilogram of metal now holds the energy of a coal train.',
  },

  /* ------------------------------------------------------------ atomic */
  {
    id: 'electronics', name: 'Electronics', domain: 'science', era: 'atomic', icon: 'computing', year: 1955,
    requires: ['electricity', 'atomic-theory'],
    effects: [mul('industry', 0.1), mul('productivity', 0.06), mul('research', 0.2), mul('energyIntensity', -0.06)],
    description: 'Transistors and integrated circuits.',
    discoveryText: 'A switch with no moving parts, etched by the million onto a sliver of silicon.',
  },
  {
    id: 'rocketry', name: 'Rocketry & Spaceflight', domain: 'space', era: 'atomic', icon: 'rocket', year: 1962,
    requires: ['combustion', 'electronics'], major: true,
    effects: [mul('research', 0.05), mul('disasterLoss', -0.05)],
    reveals: { level: 2, bodies: 'system' },
    description: 'Launch vehicles, satellites and the first journeys beyond the atmosphere.',
    discoveryText: 'Machines, then people, leave the planet. Probes begin to survey every world of the system.',
  },
  {
    id: 'computing', name: 'Digital Computing', domain: 'science', era: 'atomic', icon: 'computing', year: 1968,
    requires: ['electronics'],
    effects: [mul('research', 0.3), mul('productivity', 0.08)],
    description: 'Programmable machines that calculate, store and simulate.',
    discoveryText: 'Calculation becomes cheap and tireless. Any problem that can be written as steps can be automated.',
  },
  {
    id: 'genetics', name: 'Genetics', domain: 'science', era: 'atomic', icon: 'dna', year: 1978,
    requires: ['antibiotics', 'electronics'],
    effects: [mul('foodYield', 0.8), add('health', 0.03)],
    description: 'The molecular code of life, high-yield crops and genetic engineering.',
    discoveryText: 'The code of life is read and edited. High-yield crops avert the famines that had seemed inevitable.',
  },
  {
    id: 'internet', name: 'The Internet', domain: 'science', era: 'information', icon: 'globe', year: 1992,
    requires: ['computing'], advancesEra: 'information', major: true,
    effects: [mul('productivity', 0.12), mul('research', 0.3), add('education', 0.04), mul('services', 0.12)],
    description: 'A global network linking every computer and, soon, every person.',
    discoveryText: 'Every library, market and conversation on the planet joins a single network.',
  },

  /* ------------------------------------------------------------ information */
  {
    id: 'renewables', name: 'Renewable Energy', domain: 'industry', era: 'information', icon: 'energyTech', year: 2008,
    requires: ['electronics', 'computing'],
    effects: [mul('energyOutput', 0.1), mul('emissions', -0.05), add('cleanEnergy', 0.06)],
    description: 'Cheap solar cells and wind turbines at industrial scale.',
    discoveryText: 'Sunlight and wind become the cheapest new sources of power ever built.',
  },
  {
    id: 'ai', name: 'Machine Learning', domain: 'advanced', era: 'information', icon: 'ai', year: 2018,
    requires: ['internet'],
    effects: [mul('research', 0.15), mul('productivity', 0.04)],
    description: 'Systems that learn patterns from data instead of being programmed.',
    discoveryText: 'Machines learn to see, translate and write by example. Narrow artificial intelligence enters daily life.',
  },
  {
    id: 'storage', name: 'Grid-Scale Storage', domain: 'industry', era: 'information', icon: 'energyTech', year: 2032,
    requires: ['renewables'],
    effects: [mul('energyIntensity', -0.06), add('cleanEnergy', 0.1)],
    description: 'Cheap batteries and long-duration storage for clean power on demand.',
    discoveryText: 'Clean power is stored by the terawatt-hour. The sun now also powers the night.',
  },
  {
    id: 'synbio', name: 'Synthetic Biology', domain: 'advanced', era: 'information', icon: 'biotech', year: 2038,
    requires: ['genetics', 'ai'],
    effects: [mul('foodYield', 0.2), mul('landUse', -0.08), add('health', 0.04)],
    description: 'Designed organisms, cellular agriculture and programmable medicine.',
    discoveryText: 'Cells are programmed like machines: medicines, materials and food are grown to order.',
  },
  {
    id: 'agi', name: 'General Artificial Intelligence', domain: 'advanced', era: 'intelligence', icon: 'ai', year: 2046,
    requires: ['ai'], advancesEra: 'intelligence', major: true,
    effects: [mul('research', 0.8), mul('productivity', 0.2), mul('energyIntensity', 0.1), add('stability', -0.04)],
    description: 'Machines that match human ability across intellectual work.',
    discoveryText: 'Machines now reason across every field of knowledge. Discovery accelerates — and society strains to keep up.',
  },

  /* ------------------------------------------------------------ intelligence */
  {
    id: 'carbon-capture', name: 'Carbon Capture', domain: 'industry', era: 'intelligence', icon: 'climate', year: 2054,
    requires: ['storage', 'agi'],
    effects: [mul('carbonSink', 4), mul('emissions', -0.1)],
    description: 'Industrial removal of carbon dioxide from the air.',
    discoveryText: 'Carbon is pulled back out of the sky at scale. The long work of undoing the warming can begin.',
  },
  {
    id: 'quantum', name: 'Quantum Computing', domain: 'science', era: 'intelligence', icon: 'atom', year: 2060,
    requires: ['agi'],
    effects: [mul('research', 0.4), mul('productivity', 0.05)],
    description: 'Fault-tolerant quantum machines for chemistry, materials and optimisation.',
    discoveryText: 'Quantum machines simulate molecules exactly. Chemistry and materials become design problems.',
  },
  {
    id: 'materials', name: 'Advanced Materials', domain: 'industry', era: 'intelligence', icon: 'gear', year: 2068,
    requires: ['agi', 'synbio'],
    effects: [mul('industry', 0.15), mul('resourceUse', -0.2), mul('energyIntensity', -0.08), add('recycling', 0.1)],
    description: 'Designed materials, near-total recycling and room-temperature superconductors.',
    discoveryText: 'Materials are designed atom by atom and recycled almost without loss.',
  },
  {
    id: 'fusion', name: 'Fusion Power', domain: 'science', era: 'fusion', icon: 'star', year: 2080,
    requires: ['fission', 'quantum', 'materials'], advancesEra: 'fusion', major: true,
    effects: [mul('energyOutput', 1), add('cleanEnergy', 0.35)],
    description: 'Commercial power from fusing hydrogen, as stars do.',
    discoveryText: 'A star is lit and held on the ground. Clean energy is, for the first time, effectively unlimited.',
  },

  /* ------------------------------------------------------------ fusion */
  {
    id: 'longevity', name: 'Longevity Medicine', domain: 'advanced', era: 'fusion', icon: 'heart', year: 2100,
    requires: ['synbio', 'fusion'],
    effects: [add('health', 0.08)],
    description: 'Therapies that slow and partly reverse ageing.',
    discoveryText: 'Ageing itself becomes treatable. Healthy lifespans stretch well beyond a century.',
  },
  {
    id: 'orbital-industry', name: 'Orbital Industry', domain: 'space', era: 'fusion', icon: 'satellite', year: 2125,
    requires: ['rocketry', 'materials', 'fusion'],
    effects: [mul('industry', 0.2), mul('resourceUse', -0.35), mul('emissions', -0.15), add('recycling', 0.15)],
    description: 'Factories and refineries in orbit, fed by off-world raw materials.',
    discoveryText: 'Heavy industry begins to leave the biosphere. Metals arrive from space instead of from mines.',
  },
  {
    id: 'fusion-drive', name: 'Fusion Propulsion', domain: 'space', era: 'interplanetary', icon: 'rocket', year: 2160,
    requires: ['orbital-industry'], advancesEra: 'interplanetary', major: true,
    effects: [mul('research', 0.2), mul('productivity', 0.1), mul('resourceUse', -0.15)],
    reveals: { level: 3, bodies: 'system' },
    description: 'Fusion drives cut journeys between planets from years to weeks.',
    discoveryText: 'Fusion torches cross the system in weeks. Every world around the home star is within reach.',
  },

  /* ------------------------------------------------------------ interplanetary */
  {
    id: 'geoengineering', name: 'Planetary Engineering', domain: 'advanced', era: 'interplanetary', icon: 'planet', year: 2250,
    requires: ['carbon-capture', 'fusion-drive'],
    effects: [mul('carbonSink', 3), mul('climateDamage', -0.3), mul('landUse', -0.15)],
    description: 'Deliberate management of a whole planet\'s climate and carbon cycle.',
    discoveryText: 'A planet\'s climate becomes something that can be steered, carefully, on purpose.',
  },
  {
    id: 'stellar-power', name: 'Space-Based Solar', domain: 'space', era: 'interplanetary', icon: 'star', year: 2340,
    requires: ['fusion-drive'],
    effects: [mul('energyOutput', 1.5), add('cleanEnergy', 0.25)],
    description: 'Vast orbital collectors beam the star\'s power to where it is needed.',
    discoveryText: 'Collectors the size of continents gather sunlight that would otherwise fall into the dark.',
  },
  {
    id: 'molecular', name: 'Molecular Manufacturing', domain: 'advanced', era: 'interplanetary', icon: 'atom', year: 2430,
    requires: ['materials', 'fusion-drive'],
    effects: [mul('industry', 0.4), mul('resourceUse', -0.3), mul('emissions', -0.3), add('recycling', 0.2)],
    description: 'Products assembled molecule by molecule with almost no waste.',
    discoveryText: 'Factories build with atomic precision. Waste, in the old sense, almost ceases to exist.',
  },
  {
    id: 'biosphere', name: 'Biosphere Restoration', domain: 'advanced', era: 'interplanetary', icon: 'leaf', year: 2600,
    requires: ['geoengineering', 'longevity'],
    effects: [mul('landUse', -0.3), mul('carbonSink', 1), add('health', 0.02)],
    description: 'Rebuilding lost ecosystems species by species.',
    discoveryText: 'Extinct ecosystems are reassembled from archives and living remnants. The wild returns.',
  },
  {
    id: 'dyson', name: 'Stellar Collectors', domain: 'space', era: 'interplanetary', icon: 'star', year: 2800,
    requires: ['stellar-power', 'molecular'],
    effects: [mul('energyOutput', 3), mul('industry', 0.3), add('cleanEnergy', 0.3)],
    description: 'Self-replicating swarms harvest a meaningful share of the star\'s output.',
    discoveryText: 'A growing swarm of collectors begins to dim the star, very slightly, as seen from far away.',
  },
];

/** The whole catalog in historical order (stable for equal dates), which is also dependency order. */
const ENTRIES: Entry[] = [...CORE, ...EXPANSION, ...PLANETARY, ...LIFE_TECHS, ...GALACTIC_TECHS]
  .map((entry, i) => ({ entry, i }))
  .sort((a, b) => a.entry.year - b.entry.year || a.i - b.i)
  .map((x) => x.entry);

export const TECHS: readonly TechSpec[] = ENTRIES.map((e) => {
  const cost = TECH_COSTS[e.id];
  if (!(cost > 0)) throw new Error(`Technology "${e.id}" has no research cost.`);
  const spec: TechSpec = {
    id: e.id, name: e.name, description: e.description, domain: e.domain, era: e.era, icon: e.icon,
    cost, requires: e.requires ?? [], effects: [...e.effects, ...(PLANETARY_EXTRA_EFFECTS[e.id] ?? []), ...(LIFE_EXTRA_EFFECTS[e.id] ?? []), ...(SPACE_EXTRA_EFFECTS[e.id] ?? [])], year: e.year, discoveryText: e.discoveryText,
  };
  if (e.advancesEra) spec.advancesEra = e.advancesEra;
  if (e.major) spec.major = true;
  if (e.reveals) spec.reveals = e.reveals;
  if (e.settlement) spec.settlement = e.settlement;
  return spec;
});

const BY_ID = new Map<TechId, TechSpec>(TECHS.map((t) => [t.id, t]));
const INDEX = new Map<TechId, number>(TECHS.map((t, i) => [t.id, i]));

export function findTech(id: TechId): TechSpec | undefined {
  return BY_ID.get(id);
}

/** Position in the catalog (dependency order), or -1. */
export function techIndex(id: TechId): number {
  return INDEX.get(id) ?? -1;
}

/** Every technology up to and including `id`, in catalog order. */
export function techsThrough(id: TechId): TechId[] {
  const i = techIndex(id);
  if (i < 0) throw new Error(`Unknown technology "${id}".`);
  return TECHS.slice(0, i + 1).map((t) => t.id);
}

/** Technologies that list `id` as a direct prerequisite. */
export function techsRequiring(id: TechId): TechSpec[] {
  return TECHS.filter((t) => t.requires.includes(id));
}

/** Discovering this technology is what first lights up the night side of a world. */
export const ELECTRIFICATION_TECH: TechId = 'electricity';
