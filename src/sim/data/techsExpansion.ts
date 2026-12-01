/**
 * Technology catalog, part two: the wider tree around the breakthrough discoveries of techs.ts —
 * crafts, institutions, armies, medicine, transport, communication and the road into space.
 * Entries are merged with the core list by historical date (see techs.ts); a technology may only
 * require discoveries that are dated earlier.
 */
import type { BodyId, EffectDef, EraId, IconId, TechDomain, TechId } from '../types';
import { add, mul } from './stats';

export interface TechEntry {
  id: TechId;
  name: string;
  domain: TechDomain;
  era: EraId;
  icon: IconId;
  /** Calendar year (astronomical numbering) of the historical discovery. */
  year: number;
  requires?: TechId[];
  effects: EffectDef[];
  advancesEra?: EraId;
  major?: boolean;
  reveals?: { level: 1 | 2 | 3; bodies: 'system' | BodyId[] };
  /** Crewed settlement on that body: effects scale with its suitability (see TechSpec.settlement). */
  settlement?: BodyId;
  description: string;
  discoveryText: string;
}

export const EXPANSION: TechEntry[] = [
  /* ------------------------------------------------------------ stone age */
  {
    id: 'art', name: 'Art & Ritual', domain: 'society', era: 'stone', icon: 'quality', year: -40_000, requires: ['language'],
    effects: [add('stability', 0.008), add('quality', 0.004)],
    description: 'Painting, music and shared ceremony bind bands into peoples.',
    discoveryText: 'Animals appear on cave walls and flutes sound by the fire. A band becomes a people with a past.',
  },
  {
    id: 'fishing', name: 'Boats & Fishing', domain: 'industry', era: 'stone', icon: 'water', year: -30_000, requires: ['toolmaking', 'language'],
    effects: [mul('foodYield', 0.03), mul('habitat', 0.03)],
    description: 'Rafts, nets and hooks open rivers, lakes and coasts.',
    discoveryText: 'Nets and dugouts turn water from a barrier into a larder and a road.',
  },
  {
    id: 'warbands', name: 'Organised Warbands', domain: 'military', era: 'stone', icon: 'military', year: -18_000, requires: ['hunting'],
    effects: [add('security', 0.03), mul('disasterLoss', -0.02)],
    description: 'Hunters who train and fight together under a leader.',
    discoveryText: 'The skills of the hunt are turned to guarding the band — and to raiding its neighbours.',
  },
  {
    id: 'herbal', name: 'Herbal Medicine', domain: 'science', era: 'stone', icon: 'heart', year: -14_000, requires: ['language'],
    effects: [add('health', 0.003), mul('epidemic', -0.05)],
    description: 'Knowledge of healing plants, passed from healer to apprentice.',
    discoveryText: 'Which bark eases fever, which leaf closes a wound: healers begin to keep and pass on what works.',
  },
  {
    id: 'weaving', name: 'Weaving & Basketry', domain: 'industry', era: 'stone', icon: 'gear', year: -7_000, requires: ['agriculture'],
    effects: [mul('industry', 0.015), add('quality', 0.002)],
    description: 'Spun thread, looms and woven containers.',
    discoveryText: 'Fibre is spun and woven into cloth, rope and baskets — the first manufactured goods.',
  },
  {
    id: 'irrigation', name: 'Irrigation', domain: 'industry', era: 'stone', icon: 'water', year: -6_000, requires: ['agriculture', 'pottery'],
    effects: [mul('foodYield', 0.04), mul('foodStorage', 0.15), mul('landUse', 0.04)],
    description: 'Ditches and basins carry river water to the fields.',
    discoveryText: 'Channels lead the river to the fields. Harvests no longer wait for rain.',
  },
  {
    id: 'barter', name: 'Barter Networks', domain: 'society', era: 'stone', icon: 'trade', year: -5_500, requires: ['pottery', 'weaving'],
    effects: [mul('services', 0.06), mul('productivity', 0.005)],
    description: 'Regular exchange of obsidian, salt, shells and cloth between villages.',
    discoveryText: 'Obsidian and salt travel hundreds of kilometres hand to hand. Villages begin to specialise.',
  },
  {
    id: 'copper', name: 'Copper Smelting', domain: 'industry', era: 'stone', icon: 'mining', year: -5_000, requires: ['pottery'],
    effects: [mul('industry', 0.02), mul('resourceUse', 0.03)],
    description: 'Kilns hot enough to win metal from green stone.',
    discoveryText: 'In a potter\'s kiln, green ore runs as bright metal. The age of stone has an end in sight.',
  },

  /* ------------------------------------------------------------ ancient */
  {
    id: 'masonry', name: 'Masonry', domain: 'industry', era: 'ancient', icon: 'infrastructure', year: -2_700, requires: ['cities'],
    effects: [mul('habitat', 0.025), add('urbanisation', 0.005), mul('disasterLoss', -0.04)],
    description: 'Dressed stone and fired brick for walls, temples and granaries.',
    discoveryText: 'Cut stone rises into walls and monuments meant to outlast their builders.',
  },
  {
    id: 'calendar', name: 'Calendar & Astronomy', domain: 'science', era: 'ancient', icon: 'star', year: -2_500, requires: ['writing'],
    effects: [mul('research', 0.1), mul('foodYield', 0.01)],
    description: 'Recorded cycles of sun, moon and stars fix the seasons.',
    discoveryText: 'Priests count the days between floods and risings of stars. Sowing and festivals follow the sky.',
  },
  {
    id: 'law', name: 'Codes of Law', domain: 'society', era: 'ancient', icon: 'society', year: -2_100, requires: ['writing'],
    effects: [add('stability', 0.01), add('security', 0.02), mul('treasury', 0.05)],
    description: 'Written, public rules for property, contracts and punishment.',
    discoveryText: 'The law is carved where all can see it. Disputes are settled by rule rather than by feud.',
  },
  {
    id: 'chariot', name: 'Chariots & Standing Armies', domain: 'military', era: 'ancient', icon: 'military', year: -1_800, requires: ['wheel', 'bronze'],
    effects: [add('security', 0.04), mul('treasury', -0.03), add('stability', 0.002)],
    description: 'Professional soldiers, bronze arms and fast war carts.',
    discoveryText: 'Kings keep soldiers under arms all year. Order is enforced — and paid for.',
  },
  {
    id: 'medicine', name: 'Early Medicine', domain: 'science', era: 'ancient', icon: 'health', year: -1_600, requires: ['writing', 'herbal'],
    effects: [add('health', 0.005), mul('epidemic', -0.05)],
    description: 'Written case books, surgery and trained physicians.',
    discoveryText: 'Physicians write down symptoms, treatments and outcomes. Medicine becomes a body of knowledge.',
  },
  {
    id: 'alphabet', name: 'The Alphabet', domain: 'society', era: 'ancient', icon: 'book', year: -1_200, requires: ['writing'],
    effects: [add('education', 0.006), mul('research', 0.1)],
    description: 'A few dozen signs for sounds put writing within anyone\'s reach.',
    discoveryText: 'Two dozen letters replace a thousand signs. Reading is no longer the secret of scribes.',
  },

  /* ------------------------------------------------------------ classical */
  {
    id: 'phalanx', name: 'Disciplined Infantry', domain: 'military', era: 'classical', icon: 'shield', year: -700, requires: ['iron', 'chariot'],
    effects: [add('security', 0.04), add('stability', 0.004), mul('treasury', -0.02)],
    description: 'Citizen soldiers drilled to fight in formation with iron arms.',
    discoveryText: 'Ranks of armoured citizens hold the line together. Those who fight begin to demand a say.',
  },
  {
    id: 'democracy', name: 'Civic Government', domain: 'society', era: 'classical', icon: 'society', year: -500, requires: ['law', 'alphabet'],
    effects: [add('stability', 0.012), add('education', 0.004), mul('services', 0.03)],
    description: 'Assemblies, councils and offices held by citizens.',
    discoveryText: 'Citizens debate and vote on their own laws. Government becomes a public matter.',
  },
  {
    id: 'roads', name: 'Road Networks', domain: 'industry', era: 'classical', icon: 'infrastructure', year: -312, requires: ['iron', 'law'],
    effects: [mul('productivity', 0.01), mul('services', 0.048), add('urbanisation', 0.01), mul('epidemic', 0.05)],
    description: 'Paved, surveyed highways with way stations and couriers.',
    discoveryText: 'Paved roads carry legions, merchants and letters at a pace never seen before — and diseases with them.',
  },
  {
    id: 'mechanics', name: 'Mechanics', domain: 'science', era: 'classical', icon: 'gear', year: -250, requires: ['mathematics', 'philosophy'],
    effects: [mul('research', 0.12), mul('industry', 0.015)],
    description: 'Levers, pulleys, screws and gears understood through geometry.',
    discoveryText: 'The lever and the screw are explained by mathematics. Machines can now be designed, not just found.',
  },
  {
    id: 'concrete', name: 'Concrete & the Arch', domain: 'industry', era: 'classical', icon: 'infrastructure', year: 50, requires: ['engineering', 'masonry'],
    effects: [mul('habitat', 0.025), add('urbanisation', 0.01), mul('disasterLoss', -0.04)],
    description: 'Poured stone, vaults and domes for harbours, baths and apartment blocks.',
    discoveryText: 'Liquid stone sets under water and spans great halls. Cities of a million become buildable.',
  },
  {
    id: 'glass', name: 'Glassblowing', domain: 'industry', era: 'classical', icon: 'flask', year: 100, requires: ['engineering'],
    effects: [mul('industry', 0.015), mul('research', 0.05)],
    description: 'Cheap blown glass for vessels, windows and, later, instruments.',
    discoveryText: 'A breath through a pipe shapes molten glass. Clear vessels and windows become everyday things.',
  },
  {
    id: 'paper', name: 'Paper', domain: 'society', era: 'classical', icon: 'book', year: 110, requires: ['alphabet'],
    effects: [add('education', 0.006), mul('research', 0.12), mul('treasury', 0.03)],
    description: 'A cheap writing surface made from pulped fibre.',
    discoveryText: 'Rags and bark become smooth, cheap sheets. Records, letters and books multiply.',
  },
  {
    id: 'siegecraft', name: 'Siegecraft & Fortification', domain: 'military', era: 'classical', icon: 'defense', year: 200, requires: ['mechanics', 'phalanx'],
    effects: [add('security', 0.04), mul('disasterLoss', -0.03)],
    description: 'Engines that throw stones, and walls built to withstand them.',
    discoveryText: 'Torsion engines batter walls; engineers answer with deeper ditches and thicker towers.',
  },
  {
    id: 'hospitals', name: 'Hospitals', domain: 'science', era: 'classical', icon: 'health', year: 400, requires: ['medicine', 'philosophy'],
    effects: [add('health', 0.006), mul('epidemic', -0.06), add('quality', 0.002)],
    description: 'Permanent houses of care, staffed by trained physicians.',
    discoveryText: 'The sick are gathered and cared for in houses built for the purpose. Medicine gains a place to learn.',
  },

  /* ------------------------------------------------------------ medieval */
  {
    id: 'algebra', name: 'Algebra & Numerals', domain: 'science', era: 'medieval', icon: 'science', year: 820, requires: ['mathematics', 'paper'],
    effects: [mul('research', 0.15), mul('services', 0.03)],
    description: 'Positional numbers, zero and the solving of equations.',
    discoveryText: 'Ten digits and a zero make every merchant a calculator; unknowns are solved for with symbols.',
  },
  {
    id: 'cavalry', name: 'Heavy Cavalry', domain: 'military', era: 'medieval', icon: 'military', year: 900, requires: ['phalanx', 'croprotation'],
    effects: [add('security', 0.03), mul('treasury', -0.02)],
    description: 'Stirrup, lance and armoured horsemen sustained by landed estates.',
    discoveryText: 'The stirrup turns horse and rider into one weapon. A warrior class holds the land — and lives off it.',
  },
  {
    id: 'guilds', name: 'Guilds & Town Charters', domain: 'society', era: 'medieval', icon: 'trade', year: 1100, requires: ['currency', 'croprotation'],
    effects: [mul('industry', 0.02), mul('services', 0.048), add('urbanisation', 0.01)],
    description: 'Self-governing towns and associations of craftsmen and merchants.',
    discoveryText: 'Towns buy their freedom and craftsmen set their own standards. A class of burghers is born.',
  },
  {
    id: 'gunpowder', name: 'Gunpowder', domain: 'military', era: 'medieval', icon: 'fire', year: 1250, requires: ['siegecraft', 'algebra'],
    effects: [add('security', 0.05), add('stability', -0.004), mul('industry', 0.01), mul('emissions', 0.02)],
    description: 'Explosive powder for bombs, cannon and mines.',
    discoveryText: 'Saltpetre, sulphur and charcoal: castle walls and armoured knights are suddenly obsolete.',
  },
  {
    id: 'optics', name: 'Optics & Lenses', domain: 'science', era: 'medieval', icon: 'eye', year: 1290, requires: ['glass', 'algebra'],
    effects: [mul('research', 0.12), add('health', 0.002)],
    description: 'Ground lenses for spectacles and, in time, instruments.',
    discoveryText: 'Ground glass gives scholars and craftsmen decades more of working sight.',
  },
  {
    id: 'clockwork', name: 'Mechanical Clocks', domain: 'industry', era: 'medieval', icon: 'clock', year: 1320, requires: ['mechanics', 'mills'],
    effects: [mul('productivity', 0.01), mul('industry', 0.015), mul('services', 0.024)],
    description: 'Escapements and gear trains that keep the hours.',
    discoveryText: 'Town clocks strike equal hours for everyone. Work, trade and prayer run to a shared time.',
  },
  {
    id: 'quarantine', name: 'Quarantine', domain: 'society', era: 'medieval', icon: 'shield', year: 1400, requires: ['hospitals', 'guilds'],
    effects: [mul('epidemic', -0.12), add('stability', 0.002)],
    description: 'Health boards isolate ships, travellers and the sick.',
    discoveryText: 'Forty days at anchor before a ship may land: cities learn to shut the door on plague.',
  },
  {
    id: 'blast-furnace', name: 'Blast Furnace', domain: 'industry', era: 'medieval', icon: 'industry', year: 1420, requires: ['mills', 'iron'],
    effects: [mul('industry', 0.025), mul('resourceUse', 0.05), mul('emissions', 0.03)],
    description: 'Water-blown furnaces pour cast iron by the tonne.',
    discoveryText: 'Bellows driven by water wheels melt iron like wax. Metal becomes cheap enough to cast into cannon and pots.',
  },

  /* ------------------------------------------------------------ renaissance */
  {
    id: 'firearms', name: 'Firearms & Professional Armies', domain: 'military', era: 'renaissance', icon: 'military', year: 1500, requires: ['gunpowder', 'blast-furnace'],
    effects: [add('security', 0.05), mul('treasury', -0.03), add('stability', 0.004)],
    description: 'Muskets, field artillery and drilled, salaried regiments.',
    discoveryText: 'Paid regiments with muskets replace feudal levies. War becomes the costliest business of the state.',
  },
  {
    id: 'cartography', name: 'Cartography', domain: 'science', era: 'renaissance', icon: 'globe', year: 1570, requires: ['navigation', 'printing'],
    effects: [mul('services', 0.036), mul('productivity', 0.01), mul('research', 0.05)],
    description: 'Printed atlases and projections that chart the whole globe.',
    discoveryText: 'The world is drawn on a grid of latitude and longitude and printed for every captain.',
  },
  {
    id: 'heliocentrism', name: 'Heliocentric Astronomy', domain: 'science', era: 'renaissance', icon: 'star', year: 1610, requires: ['optics', 'printing'],
    effects: [mul('research', 0.15)],
    description: 'The Earth moves around the Sun; lenses are turned to the sky.',
    discoveryText: 'Moons circle Jupiter in a spyglass. The Earth is one planet among several.',
  },
  {
    id: 'nation-state', name: 'The Sovereign State', domain: 'society', era: 'renaissance', icon: 'diplomacy', year: 1640, requires: ['law', 'printing', 'firearms'],
    effects: [add('stability', 0.012), mul('treasury', 0.08), add('security', 0.03)],
    description: 'Bureaucracies, borders, permanent taxation and diplomacy between equals.',
    discoveryText: 'Rulers agree on borders and on leaving each other\'s subjects alone. The state acquires clerks, censuses and budgets.',
  },
  {
    id: 'calculus', name: 'Calculus & Mechanics', domain: 'science', era: 'renaissance', icon: 'science', year: 1687, requires: ['algebra', 'scientific-method'],
    effects: [mul('research', 0.2), mul('industry', 0.015)],
    description: 'The mathematics of change and the laws of motion and gravitation.',
    discoveryText: 'One set of laws describes a falling apple and the orbit of the Moon. The universe turns out to be calculable.',
  },
  {
    id: 'insurance', name: 'Insurance & Statistics', domain: 'society', era: 'renaissance', icon: 'chart', year: 1700, requires: ['banking', 'calculus'],
    effects: [mul('disasterLoss', -0.06), mul('services', 0.048), add('stability', 0.004)],
    description: 'Risk is measured, priced and shared.',
    discoveryText: 'Tables of mortality and shipwreck turn misfortune into a premium. A single disaster no longer ruins a family or a firm.',
  },
  {
    id: 'enlightenment', name: 'The Enlightenment', domain: 'society', era: 'renaissance', icon: 'book', year: 1740, requires: ['scientific-method', 'nation-state'],
    effects: [add('education', 0.012), add('stability', 0.004), mul('research', 0.1)],
    description: 'Reason, rights and encyclopaedias challenge inherited authority.',
    discoveryText: 'Salons and pamphlets argue that reason, not birth, should rule. Knowledge is collected for everyone to read.',
  },
  {
    id: 'canals', name: 'Canals & Turnpikes', domain: 'industry', era: 'renaissance', icon: 'water', year: 1750, requires: ['roads', 'banking'],
    effects: [mul('productivity', 0.015), mul('services', 0.036), add('urbanisation', 0.01), mul('foodStorage', 0.1)],
    description: 'Privately financed waterways and toll roads move bulk goods cheaply.',
    discoveryText: 'A single horse pulls fifty tonnes along a canal. Coal, grain and pottery reach inland towns.',
  },
  {
    id: 'inoculation', name: 'Inoculation', domain: 'science', era: 'renaissance', icon: 'health', year: 1760, requires: ['hospitals', 'scientific-method'],
    effects: [add('health', 0.008), mul('epidemic', -0.1)],
    description: 'Deliberate mild infection that protects against smallpox.',
    discoveryText: 'A scratch with matter from a mild case protects for life. For the first time a great killer can be prevented.',
  },

  /* ------------------------------------------------------------ industrial */
  {
    id: 'factories', name: 'The Factory System', domain: 'industry', era: 'industrial', icon: 'industry', year: 1785, requires: ['steam', 'guilds'],
    effects: [mul('industry', 0.04), add('urbanisation', 0.03), add('quality', -0.004), mul('emissions', 0.04)],
    description: 'Powered machines and wage labour under one roof.',
    discoveryText: 'Spinning frames and power looms gather hundreds of workers under one roof. Mill towns grow overnight.',
  },
  {
    id: 'chemistry', name: 'Modern Chemistry', domain: 'science', era: 'industrial', icon: 'flask', year: 1800, requires: ['calculus', 'steam'],
    effects: [mul('research', 0.15), mul('industry', 0.02)],
    description: 'Elements, atoms and the conservation of mass.',
    discoveryText: 'Matter is weighed before and after: elements combine in fixed proportions. Alchemy gives way to chemistry.',
  },
  {
    id: 'conscription', name: 'Mass Conscription', domain: 'military', era: 'industrial', icon: 'military', year: 1805, requires: ['nation-state', 'firearms'],
    effects: [add('security', 0.04), add('stability', -0.004), mul('treasury', -0.02)],
    description: 'The nation in arms: every citizen a potential soldier.',
    discoveryText: 'Whole nations are called to the colours. Armies of a million march — and expect rights in return.',
  },
  {
    id: 'railways', name: 'Railways', domain: 'industry', era: 'industrial', icon: 'wheel', year: 1830, requires: ['steam', 'blast-furnace'],
    effects: [mul('productivity', 0.02), mul('services', 0.06), add('urbanisation', 0.03), mul('foodStorage', 0.2), mul('emissions', 0.03)],
    description: 'Steam locomotives on iron rails tie regions into national markets.',
    discoveryText: 'A journey of days takes hours. Grain can reach a hungry province before the famine does.',
  },
  {
    id: 'telegraph', name: 'The Telegraph', domain: 'science', era: 'industrial', icon: 'globe', year: 1845, requires: ['chemistry'],
    effects: [mul('services', 0.06), mul('research', 0.06), mul('disasterLoss', -0.03)],
    description: 'Messages sent along wires at the speed of electricity.',
    discoveryText: 'News outruns the fastest horse and ship. Prices, orders and warnings cross continents in minutes.',
  },
  {
    id: 'steel', name: 'Cheap Steel', domain: 'industry', era: 'industrial', icon: 'industry', year: 1856, requires: ['blast-furnace', 'chemistry'],
    effects: [mul('industry', 0.04), mul('habitat', 0.02), mul('resourceUse', 0.08), mul('emissions', 0.04)],
    description: 'Converters turn pig iron into steel by the shipload.',
    discoveryText: 'Air blown through molten iron makes steel in minutes. Rails, bridges, ships and towers follow.',
  },
  {
    id: 'public-education', name: 'Public Schooling', domain: 'society', era: 'industrial', icon: 'education', year: 1870, requires: ['enlightenment', 'printing'],
    effects: [add('education', 0.02), add('stability', 0.004), mul('fertility', -0.03)],
    description: 'Free, compulsory elementary schools for every child.',
    discoveryText: 'Every child is sent to school. Within two generations, reading is universal.',
  },
  {
    id: 'evolution', name: 'Evolutionary Biology', domain: 'science', era: 'industrial', icon: 'dna', year: 1872, requires: ['chemistry', 'cartography'],
    effects: [mul('research', 0.1), mul('foodYield', 0.015)],
    description: 'Natural selection and heredity explain the diversity of life.',
    discoveryText: 'Species are shown to change and to share ancestors. Biology gains its organising idea.',
  },
  {
    id: 'refrigeration', name: 'Refrigeration & Canning', domain: 'industry', era: 'industrial', icon: 'water', year: 1876, requires: ['chemistry', 'railways'],
    effects: [mul('foodStorage', 0.6), add('health', 0.004), mul('foodYield', 0.015)],
    description: 'Food preserved for months and shipped across oceans.',
    discoveryText: 'Meat crosses the equator frozen and vegetables keep for years in tins. A bad harvest somewhere is no longer a famine there.',
  },
  {
    id: 'labour', name: 'Labour Movement & Social Insurance', domain: 'society', era: 'industrial', icon: 'heart', year: 1889, requires: ['factories', 'public-education'],
    effects: [add('stability', 0.012), add('quality', 0.008), mul('productivity', -0.005)],
    description: 'Unions, shorter hours, pensions and insurance against sickness.',
    discoveryText: 'Workers organise, strike and win: the eight-hour day, pensions and sick pay take the edge off industrial life.',
  },
  {
    id: 'industrial-warfare', name: 'Industrial Warfare', domain: 'military', era: 'industrial', icon: 'military', year: 1906, requires: ['steel', 'conscription', 'combustion'],
    effects: [add('security', 0.05), mul('industry', 0.015), mul('treasury', -0.03), mul('emissions', 0.03)],
    description: 'Battleships, machine guns and armies supplied by whole economies.',
    discoveryText: 'Steel fleets and quick-firing guns are built by entire industries. Military power is now measured in factories.',
  },
  {
    id: 'radio', name: 'Radio & Broadcasting', domain: 'science', era: 'industrial', icon: 'satellite', year: 1908, requires: ['electricity', 'telegraph'],
    effects: [mul('services', 0.06), add('education', 0.004), mul('disasterLoss', -0.04)],
    description: 'Wireless signals reach ships at sea and every home.',
    discoveryText: 'Voices travel without wires. A storm warning or a speech reaches a whole nation at once.',
  },
  {
    id: 'mass-production', name: 'Mass Production', domain: 'industry', era: 'industrial', icon: 'automation', year: 1913, requires: ['combustion', 'steel'],
    effects: [mul('industry', 0.05), mul('productivity', 0.02), add('quality', 0.004), mul('resourceUse', 0.06)],
    description: 'Interchangeable parts and the moving assembly line.',
    discoveryText: 'The work moves to the worker. A car that took twelve hours to build takes ninety minutes — and its builders can afford one.',
  },
  {
    id: 'aviation', name: 'Aviation', domain: 'industry', era: 'industrial', icon: 'exploration', year: 1920, requires: ['combustion'],
    effects: [mul('services', 0.048), mul('productivity', 0.01), mul('epidemic', 0.08), mul('emissions', 0.03)],
    description: 'Powered flight for mail, passengers and freight.',
    discoveryText: 'Aircraft carry mail and passengers over mountains and oceans. No place on Earth is more than days away — for people or their germs.',
  },
  {
    id: 'plastics', name: 'Petrochemicals & Plastics', domain: 'industry', era: 'industrial', icon: 'flask', year: 1930, requires: ['chemistry', 'combustion'],
    effects: [mul('industry', 0.03), mul('emissions', 0.06), mul('resourceUse', 0.05)],
    description: 'Synthetic materials, fibres and solvents made from oil.',
    discoveryText: 'Oil is cracked and rebuilt into materials nature never made: cheap, light, and almost indestructible.',
  },
  {
    id: 'macroeconomics', name: 'Macroeconomic Management', domain: 'society', era: 'industrial', icon: 'chart', year: 1936, requires: ['banking', 'labour'],
    effects: [mul('treasury', 0.08), add('stability', 0.008), mul('services', 0.03)],
    description: 'Central banks and budgets used to steady the business cycle.',
    discoveryText: 'After a great depression, governments learn to spend against slumps. National accounts measure the whole economy.',
  },
  {
    id: 'radar', name: 'Radar & Operations Research', domain: 'military', era: 'industrial', icon: 'defense', year: 1941, requires: ['radio', 'atomic-theory'],
    effects: [add('security', 0.03), mul('disasterLoss', -0.05), mul('research', 0.05)],
    description: 'Radio echoes find ships, aircraft and storms; mathematics plans campaigns.',
    discoveryText: 'Radio pulses see through night and cloud. The same screens will soon track hurricanes.',
  },

  /* ------------------------------------------------------------ atomic */
  {
    id: 'nuclear-deterrence', name: 'Nuclear Deterrence', domain: 'military', era: 'atomic', icon: 'atom', year: 1949, requires: ['fission', 'radar'],
    effects: [add('security', 0.06), add('stability', -0.008), add('quality', -0.004)],
    description: 'Arsenals that make a great war unwinnable.',
    discoveryText: 'Two powers can each destroy the other in an afternoon. The peace that follows is real, and held together by fear.',
  },
  {
    id: 'agrochemicals', name: 'Agrochemicals', domain: 'industry', era: 'atomic', icon: 'agriculture', year: 1950, requires: ['plastics', 'fertilizer'],
    effects: [mul('foodYield', 0.03), mul('emissions', 0.05), mul('landUse', -0.02)],
    description: 'Synthetic pesticides and herbicides protect ever larger harvests.',
    discoveryText: 'Sprays keep insects and weeds off the crops. Yields rise again — and the residues spread through soil and water.',
  },
  {
    id: 'jet-age', name: 'The Jet Age', domain: 'industry', era: 'atomic', icon: 'rocket', year: 1958, requires: ['aviation', 'electronics'],
    effects: [mul('services', 0.06), mul('productivity', 0.01), mul('epidemic', 0.08), mul('emissions', 0.03)],
    description: 'Jet airliners make intercontinental travel routine.',
    discoveryText: 'Jet airliners shrink the oceans to a few hours. Tourism, business — and new viruses — go global.',
  },
  {
    id: 'containers', name: 'Container Shipping', domain: 'industry', era: 'atomic', icon: 'trade', year: 1964, requires: ['mass-production', 'railways'],
    effects: [mul('productivity', 0.02), mul('services', 0.06), mul('foodStorage', 0.15)],
    description: 'A standard steel box moves by ship, rail and truck without being opened.',
    discoveryText: 'A standard box cuts the cost of shipping by nine tenths. Factories can be anywhere.',
  },
  {
    id: 'satellites', name: 'Satellites', domain: 'space', era: 'atomic', icon: 'satellite', year: 1965, requires: ['rocketry'],
    effects: [mul('disasterLoss', -0.08), mul('services', 0.036), mul('research', 0.05)],
    description: 'Orbiting relays and cameras for weather, communication and survey.',
    discoveryText: 'Storms are watched from above as they form. Telephone calls and television cross oceans by way of orbit.',
  },
  {
    id: 'moon-landing', name: 'Crewed Lunar Landings', domain: 'space', era: 'atomic', icon: 'rocket', year: 1969, requires: ['rocketry', 'computing'],
    effects: [mul('research', 0.06), add('stability', 0.004)],
    reveals: { level: 3, bodies: ['sol:earth:moon'] },
    description: 'People walk on another world and return.',
    discoveryText: 'Footprints are left in lunar dust and rocks are brought home. Earth is photographed whole, small and blue.',
  },
  {
    id: 'environmentalism', name: 'Environmental Regulation', domain: 'society', era: 'atomic', icon: 'leaf', year: 1970, requires: ['labour', 'agrochemicals'],
    effects: [mul('emissions', -0.1), mul('landUse', -0.03), mul('productivity', -0.005)],
    description: 'Clean-air and clean-water laws, protected species and impact assessments.',
    discoveryText: 'Dead rivers and silent springs become political. Pollution is, for the first time, something laws forbid.',
  },
  {
    id: 'nuclear-power', name: 'Civil Nuclear Power', domain: 'industry', era: 'atomic', icon: 'atom', year: 1972, requires: ['fission', 'electronics'],
    effects: [add('cleanEnergy', 0.02), mul('energyOutput', 0.01)],
    description: 'Fleets of reactors feed the grid without burning anything.',
    discoveryText: 'Reactors supply whole regions with electricity from a few tonnes of fuel a year.',
  },
  {
    id: 'microprocessor', name: 'Microprocessors', domain: 'science', era: 'atomic', icon: 'computing', year: 1974, requires: ['computing'],
    effects: [mul('research', 0.1), mul('industry', 0.02), mul('energyIntensity', -0.02)],
    description: 'A whole computer on one chip, cheap enough to put in anything.',
    discoveryText: 'A computer shrinks to the size of a fingernail and the price of a meal. Machines of every kind begin to think a little.',
  },
  {
    id: 'recycling', name: 'Recycling Systems', domain: 'industry', era: 'atomic', icon: 'conservation', year: 1980, requires: ['environmentalism', 'plastics'],
    effects: [add('recycling', 0.08), mul('emissions', -0.03)],
    description: 'Collection, sorting and re-melting of metals, glass and paper.',
    discoveryText: 'Scrap becomes a resource: a growing share of metal, glass and paper is used more than once.',
  },
  {
    id: 'modern-medicine', name: 'High-Technology Medicine', domain: 'science', era: 'atomic', icon: 'heart', year: 1983, requires: ['antibiotics', 'microprocessor'],
    effects: [add('health', 0.012), mul('epidemic', -0.05)],
    description: 'Imaging, intensive care, transplants and designed drugs.',
    discoveryText: 'Scanners look inside the living body and hearts are transplanted. Once-fatal conditions become treatable.',
  },
  {
    id: 'personal-computer', name: 'Personal Computing', domain: 'society', era: 'atomic', icon: 'computing', year: 1985, requires: ['microprocessor'],
    effects: [mul('services', 0.072), mul('productivity', 0.015), add('education', 0.004)],
    description: 'A computer on every desk, with software for everyone.',
    discoveryText: 'Spreadsheets and word processors land on every desk. Office work is rebuilt around the screen.',
  },
  {
    id: 'globalisation', name: 'Global Supply Chains', domain: 'society', era: 'atomic', icon: 'trade', year: 1990, requires: ['containers', 'macroeconomics'],
    effects: [mul('productivity', 0.02), mul('services', 0.06), add('stability', -0.004), mul('epidemic', 0.05)],
    description: 'Open trade and finance spread production across the planet.',
    discoveryText: 'A product is designed on one continent, assembled on another and sold on a third. Old industrial towns pay the price.',
  },
  {
    id: 'precision-warfare', name: 'Precision Warfare', domain: 'military', era: 'atomic', icon: 'military', year: 1991, requires: ['microprocessor', 'satellites', 'nuclear-deterrence'],
    effects: [add('security', 0.04), mul('treasury', -0.02)],
    description: 'Guided weapons, stealth and networked surveillance.',
    discoveryText: 'Weapons find their targets by satellite. Small professional forces replace mass armies.',
  },

  /* ------------------------------------------------------------ information */
  {
    id: 'gps', name: 'Satellite Navigation', domain: 'space', era: 'information', icon: 'satellite', year: 1995, requires: ['satellites', 'microprocessor'],
    effects: [mul('productivity', 0.01), mul('services', 0.036), mul('disasterLoss', -0.04), mul('foodYield', 0.01)],
    description: 'Position and time, anywhere on Earth, to within metres.',
    discoveryText: 'Any receiver on Earth knows where and when it is. Ships, tractors and rescue teams steer by orbiting clocks.',
  },
  {
    id: 'mobile', name: 'Mobile Telephony', domain: 'science', era: 'information', icon: 'globe', year: 2000, requires: ['internet', 'radio'],
    effects: [mul('services', 0.072), mul('productivity', 0.015), add('education', 0.004)],
    description: 'A connected computer in every pocket.',
    discoveryText: 'Villages that never had a telephone line leap straight to pocket computers, banking and maps included.',
  },
  {
    id: 'genomics', name: 'Genome Sequencing', domain: 'science', era: 'information', icon: 'dna', year: 2003, requires: ['genetics', 'internet'],
    effects: [add('health', 0.008), mul('research', 0.08), mul('epidemic', -0.05)],
    description: 'Whole genomes read quickly and cheaply.',
    discoveryText: 'The three billion letters of a human genome are read end to end. A new pathogen can be identified in days.',
  },
  {
    id: 'space-station', name: 'Orbital Stations', domain: 'space', era: 'information', icon: 'space', year: 2005, requires: ['moon-landing', 'satellites'],
    effects: [mul('research', 0.04), add('recycling', 0.01)],
    description: 'Permanently crewed laboratories in orbit.',
    discoveryText: 'Crews live in orbit for years on end, recycling their air and water. Living in space becomes routine.',
  },
  {
    id: 'social-media', name: 'Social Networks', domain: 'society', era: 'information', icon: 'society', year: 2010, requires: ['mobile'],
    effects: [mul('services', 0.048), add('stability', -0.008), add('education', 0.002)],
    description: 'Everyone publishes to everyone, sorted by algorithms.',
    discoveryText: 'Billions publish and argue in one global square. Movements form in days; so do panics.',
  },
  {
    id: 'shale', name: 'Unconventional Oil & Gas', domain: 'industry', era: 'information', icon: 'mining', year: 2011, requires: ['plastics', 'gps'],
    effects: [mul('energyOutput', 0.01), mul('emissions', 0.03), mul('landUse', 0.01)],
    description: 'Horizontal drilling and fracturing open tight rock.',
    discoveryText: 'Steerable drills and fractured shale release oil and gas once thought unreachable. Fossil fuel stays cheap a little longer.',
  },
  {
    id: 'reusable-rockets', name: 'Reusable Launch Vehicles', domain: 'space', era: 'information', icon: 'rocket', year: 2015, requires: ['space-station', 'gps'],
    effects: [mul('research', 0.04), mul('services', 0.018), mul('disasterLoss', -0.02)],
    description: 'Boosters that land and fly again cut the cost of reaching orbit.',
    discoveryText: 'A booster returns from the edge of space and lands upright. The price of a kilogram in orbit starts to fall.',
  },
  {
    id: 'cyber', name: 'Cyber Defence & Drones', domain: 'military', era: 'information', icon: 'defense', year: 2016, requires: ['precision-warfare', 'internet'],
    effects: [add('security', 0.03), add('stability', -0.004)],
    description: 'Uncrewed aircraft and the defence of networks.',
    discoveryText: 'Conflict moves into networks and remotely piloted aircraft. The front line is everywhere and nowhere.',
  },
  {
    id: 'mrna', name: 'mRNA Vaccines', domain: 'science', era: 'information', icon: 'biotech', year: 2021, requires: ['genomics'],
    effects: [add('health', 0.008), mul('epidemic', -0.15)],
    description: 'Vaccines designed from a genome sequence in days.',
    discoveryText: 'A vaccine is designed within days of a virus being sequenced, and given to billions within two years.',
  },
  {
    id: 'llm', name: 'Generative AI', domain: 'advanced', era: 'information', icon: 'ai', year: 2023, requires: ['ai'],
    effects: [mul('services', 0.06), mul('research', 0.1), add('education', 0.004), add('stability', -0.004), mul('energyIntensity', 0.02)],
    description: 'Models that write, draw and program from a description.',
    discoveryText: 'Machines draft text, images and software on request. Knowledge work begins to change shape.',
  },
  {
    id: 'ev', name: 'Electric Vehicles', domain: 'industry', era: 'information', icon: 'energyTech', year: 2026, requires: ['renewables'],
    effects: [add('fossil', -0.06), mul('emissions', -0.06), mul('energyIntensity', -0.03), mul('resourceUse', 0.04)],
    description: 'Battery cars, buses and trucks displace the combustion engine.',
    discoveryText: 'Electric cars become cheaper to buy and run than combustion cars. Oil loses its largest market — and mines gain one.',
  },
  {
    id: 'smart-grid', name: 'Smart Grids', domain: 'industry', era: 'information', icon: 'energy', year: 2029, requires: ['renewables', 'ai'],
    effects: [mul('energyIntensity', -0.04), add('cleanEnergy', 0.04), mul('disasterLoss', -0.03)],
    description: 'Continent-wide transmission and demand that follows supply.',
    discoveryText: 'Power lines span continents and appliances listen to the grid. Wind from one coast lights cities on the other.',
  },
  {
    id: 'precision-ag', name: 'Precision Agriculture', domain: 'industry', era: 'information', icon: 'agriculture', year: 2034, requires: ['gps', 'ai'],
    effects: [mul('foodYield', 0.06), mul('landUse', -0.06), mul('emissions', -0.03)],
    description: 'Sensors, robots and indoor farms dose every plant individually.',
    discoveryText: 'Fields are tended plant by plant by machines; greens grow in towers downtown. More food comes from less land.',
  },
  {
    id: 'circular', name: 'Circular Economy', domain: 'industry', era: 'information', icon: 'conservation', year: 2036, requires: ['recycling', 'ai'],
    effects: [add('recycling', 0.15), mul('resourceUse', -0.08)],
    description: 'Products designed to be taken apart; materials tracked and reused.',
    discoveryText: 'Every product carries a record of what it is made of. Most of yesterday\'s goods become tomorrow\'s raw material.',
  },
  {
    id: 'autonomy', name: 'Autonomous Machines', domain: 'advanced', era: 'information', icon: 'automation', year: 2040, requires: ['ai', 'ev'],
    effects: [mul('productivity', 0.03), mul('services', 0.06), add('stability', -0.008)],
    description: 'Self-driving vehicles and general-purpose robots.',
    discoveryText: 'Vehicles drive themselves and robots stock shelves and build houses. Millions of jobs change or vanish.',
  },
  {
    id: 'smr', name: 'Advanced Fission', domain: 'industry', era: 'information', icon: 'atom', year: 2042, requires: ['nuclear-power', 'storage'],
    effects: [add('cleanEnergy', 0.06), mul('energyOutput', 0.04)],
    description: 'Factory-built reactors that cannot melt down.',
    discoveryText: 'Small reactors roll off production lines and replace coal plants on the same sites.',
  },
  {
    id: 'digital-governance', name: 'Digital Governance', domain: 'society', era: 'information', icon: 'diplomacy', year: 2044, requires: ['social-media', 'llm'],
    effects: [add('stability', 0.012), mul('treasury', 0.06), add('security', 0.02)],
    description: 'Public services, identity and deliberation rebuilt on trusted networks.',
    discoveryText: 'Taxes file themselves and citizens\' assemblies deliberate online. Institutions catch up with the networks.',
  },

  /* ------------------------------------------------------------ intelligence */
  {
    id: 'biosurveillance', name: 'Universal Biosurveillance', domain: 'science', era: 'intelligence', icon: 'shield', year: 2050, requires: ['mrna', 'agi'],
    effects: [mul('epidemic', -0.4), add('health', 0.008)],
    description: 'Every new pathogen is sequenced and answered within weeks.',
    discoveryText: 'Sewers, airports and clinics are watched for new pathogens; a tailored vaccine follows within weeks.',
  },
  {
    id: 'basic-services', name: 'Universal Basic Services', domain: 'society', era: 'intelligence', icon: 'heart', year: 2052, requires: ['agi', 'digital-governance'],
    effects: [add('stability', 0.02), add('quality', 0.012), mul('treasury', -0.05)],
    description: 'Housing, care, transport and income guaranteed to all.',
    discoveryText: 'As machines take over work, their dividend is shared out. Nobody is left without a home, care or an income.',
  },
  {
    id: 'autonomous-defence', name: 'Autonomous Defence', domain: 'military', era: 'intelligence', icon: 'defense', year: 2056, requires: ['cyber', 'agi'],
    effects: [add('security', 0.06), add('stability', -0.006)],
    description: 'Machine-speed defence systems under human rules of engagement.',
    discoveryText: 'Defence runs at machine speed. Attacks are parried before a human could notice them — a comfort and a worry.',
  },
  {
    id: 'lunar-base', name: 'Lunar Base', domain: 'space', era: 'intelligence', icon: 'planet', year: 2058, requires: ['reusable-rockets', 'agi'],
    settlement: 'sol:earth:moon',
    effects: [mul('research', 0.06), add('recycling', 0.02)],
    description: 'A permanent settlement that makes its own water, air and fuel. Its yield scales with how suitable the Moon is for your species: adaptation technologies raise it.',
    discoveryText: 'A town on the Moon mines ice for water and fuel. People are born who have never stood on Earth.',
  },
  {
    id: 'cultured-food', name: 'Cellular Agriculture', domain: 'advanced', era: 'intelligence', icon: 'biotech', year: 2062, requires: ['synbio', 'precision-ag'],
    effects: [mul('foodYield', 0.15), mul('landUse', -0.2), mul('emissions', -0.08)],
    description: 'Meat, milk and oils brewed in tanks instead of raised on land.',
    discoveryText: 'Protein is brewed like beer. Pastures the size of continents can be handed back to forest.',
  },
  {
    id: 'bci', name: 'Brain–Computer Interfaces', domain: 'advanced', era: 'intelligence', icon: 'ai', year: 2065, requires: ['agi', 'modern-medicine'],
    effects: [add('education', 0.016), mul('research', 0.15), add('stability', -0.004)],
    description: 'Direct links between minds and machines.',
    discoveryText: 'Thought reaches machines directly. Learning a skill becomes a matter of weeks.',
  },
  {
    id: 'asteroid-prospecting', name: 'Asteroid Prospecting', domain: 'space', era: 'intelligence', icon: 'mining', year: 2072, requires: ['lunar-base', 'quantum'],
    effects: [add('recycling', 0.03), mul('research', 0.04)],
    description: 'Robot scouts assay the metal-rich bodies of the inner system.',
    discoveryText: 'Probes return samples from metal asteroids: single rocks hold more platinum than was ever mined on Earth.',
  },
  {
    id: 'adaptive-coasts', name: 'Adaptive Coasts', domain: 'industry', era: 'intelligence', icon: 'water', year: 2075, requires: ['materials', 'carbon-capture'],
    effects: [mul('climateDamage', -0.2), mul('habitat', 0.02), mul('disasterLoss', -0.1)],
    description: 'Living sea walls, floating districts and managed retreat.',
    discoveryText: 'Cities learn to float, to retreat and to grow reefs as sea walls. The rising ocean stops being a rout.',
  },

  /* ------------------------------------------------------------ fusion */
  {
    id: 'superconducting-grid', name: 'Superconducting Grid', domain: 'industry', era: 'fusion', icon: 'energy', year: 2088, requires: ['materials', 'fusion'],
    effects: [mul('energyIntensity', -0.1), mul('energyOutput', 0.05)],
    description: 'Lossless power lines circle the planet.',
    discoveryText: 'Electricity crosses oceans without loss. Somewhere the sun is always shining on the grid.',
  },
  {
    id: 'desalination', name: 'Water Abundance', domain: 'industry', era: 'fusion', icon: 'water', year: 2092, requires: ['fusion'],
    effects: [mul('foodYield', 0.075), mul('habitat', 0.05), mul('landUse', -0.05)],
    description: 'Fusion-powered desalination greens the dry coasts.',
    discoveryText: 'With energy to spare, the sea is made drinkable by the cubic kilometre. Deserts bloom along every coast.',
  },
  {
    id: 'mars-outpost', name: 'Mars Outpost', domain: 'space', era: 'fusion', icon: 'planet', year: 2105, requires: ['lunar-base', 'fusion'],
    settlement: 'sol:mars',
    effects: [mul('research', 0.08), add('stability', 0.004)],
    reveals: { level: 3, bodies: ['sol:mars'] },
    description: 'A self-sustaining settlement on another planet. Its yield scales with how suitable Mars is for your species: adaptation technologies raise it.',
    discoveryText: 'A settlement on Mars survives its first decade without resupply. Humanity lives on two planets.',
  },
  {
    id: 'automated-economy', name: 'Fully Automated Production', domain: 'advanced', era: 'fusion', icon: 'automation', year: 2110, requires: ['autonomy', 'fusion'],
    effects: [mul('productivity', 0.075), mul('industry', 0.05), add('stability', -0.012)],
    description: 'Mines, farms and factories that run without people.',
    discoveryText: 'From ore to finished goods, no human hand is needed. What people are for becomes an open question.',
  },
  {
    id: 'ecosystem-engineering', name: 'Ecosystem Engineering', domain: 'advanced', era: 'fusion', icon: 'leaf', year: 2118, requires: ['synbio', 'carbon-capture'],
    effects: [mul('carbonSink', 0.5), mul('landUse', -0.1)],
    description: 'Designed organisms rebuild soils, reefs and forests.',
    discoveryText: 'Engineered microbes rebuild dead soils and corals that tolerate warm seas are planted by the hectare.',
  },
  {
    id: 'space-elevator', name: 'Space Elevator', domain: 'space', era: 'fusion', icon: 'infrastructure', year: 2135, requires: ['orbital-industry', 'superconducting-grid'],
    effects: [mul('services', 0.06), mul('industry', 0.04), mul('resourceUse', -0.1)],
    description: 'A cable from the equator to orbit carries cargo for the price of electricity.',
    discoveryText: 'A ribbon stronger than diamond hangs from orbit to the equator. Reaching space costs no more than a train ride.',
  },
  {
    id: 'asteroid-mining', name: 'Asteroid Mining', domain: 'space', era: 'fusion', icon: 'mining', year: 2145, requires: ['asteroid-prospecting', 'orbital-industry'],
    effects: [add('recycling', 0.25), mul('industry', 0.05)],
    description: 'Metals and volatiles in bulk from near-Earth asteroids.',
    discoveryText: 'The first asteroid is towed into a parking orbit and taken apart. Mines on Earth start to close.',
  },
  {
    id: 'planetary-defence', name: 'Planetary Defence', domain: 'military', era: 'fusion', icon: 'shield', year: 2150, requires: ['autonomous-defence', 'orbital-industry'],
    effects: [mul('disasterLoss', -0.15), add('security', 0.04)],
    description: 'Every hazardous asteroid tracked; any of them can be deflected.',
    discoveryText: 'An asteroid on a collision course is nudged aside decades ahead. One ancient danger is struck from the list.',
  },
  {
    id: 'post-work', name: 'Post-Work Society', domain: 'society', era: 'fusion', icon: 'quality', year: 2155, requires: ['basic-services', 'automated-economy'],
    effects: [add('quality', 0.02), add('stability', 0.02), add('education', 0.008)],
    description: 'Lives organised around learning, care and craft rather than employment.',
    discoveryText: 'Freed from necessary labour, people study, make, care and explore. Society finds its footing after the machines.',
  },

  /* ------------------------------------------------------------ interplanetary */
  {
    id: 'helium3', name: 'Helium-3 Mining', domain: 'space', era: 'interplanetary', icon: 'energy', year: 2180, requires: ['fusion-drive', 'lunar-base'],
    effects: [mul('energyOutput', 0.15), add('cleanEnergy', 0.05)],
    description: 'Clean fusion fuel skimmed from lunar soil and the giant planets.',
    discoveryText: 'Tankers bring helium-3 from the Moon and from the clouds of the giant planets. Fusion burns cleaner still.',
  },
  {
    id: 'orbital-habitats', name: 'Orbital Habitats', domain: 'space', era: 'interplanetary', icon: 'home', year: 2200, requires: ['fusion-drive', 'space-elevator'],
    effects: [mul('habitat', 0.15), add('urbanisation', 0.03), mul('landUse', -0.05)],
    description: 'Spinning cities in free space, each home to millions.',
    discoveryText: 'Rotating cylinders with fields, rivers and weather house millions in orbit. Living room is no longer limited to planets.',
  },
  {
    id: 'system-fleet', name: 'System Patrol Fleet', domain: 'military', era: 'interplanetary', icon: 'military', year: 2220, requires: ['fusion-drive', 'planetary-defence'],
    effects: [add('security', 0.06), mul('treasury', -0.04)],
    description: 'Fusion cutters keep the law between the worlds.',
    discoveryText: 'Patrol ships answer a distress call anywhere inside the orbit of Saturn within weeks.',
  },
  {
    id: 'weather-control', name: 'Weather Control', domain: 'advanced', era: 'interplanetary', icon: 'climate', year: 2280, requires: ['geoengineering'],
    effects: [mul('disasterLoss', -0.3), mul('foodYield', 0.05), mul('climateDamage', -0.2)],
    description: 'Storm tracks and rainfall steered region by region.',
    discoveryText: 'Hurricanes are bled of their strength at sea and rain is scheduled. Weather becomes a public utility.',
  },
  {
    id: 'terraforming', name: 'Terraforming Science', domain: 'space', era: 'interplanetary', icon: 'planet', year: 2300, requires: ['geoengineering', 'mars-outpost'],
    effects: [mul('research', 0.15), mul('habitat', 0.05)],
    description: 'The theory and first experiments of making dead worlds live.',
    discoveryText: 'Mirrors warm the Martian poles and the air thickens measurably. A second living world is a matter of centuries.',
  },
  {
    id: 'machine-governance', name: 'Coordinated Machine Governance', domain: 'society', era: 'interplanetary', icon: 'ai', year: 2320, requires: ['agi', 'post-work'],
    effects: [add('stability', 0.024), mul('treasury', 0.1), add('security', 0.03)],
    description: 'Human assemblies set the goals; machine administrators carry them out.',
    discoveryText: 'Elected assemblies decide what should be done; incorruptible machine administrators see that it is.',
  },
  {
    id: 'antimatter', name: 'Antimatter Catalysis', domain: 'science', era: 'interplanetary', icon: 'atom', year: 2380, requires: ['stellar-power', 'quantum'],
    effects: [mul('energyOutput', 0.25), mul('research', 0.2)],
    description: 'Antimatter made with sunlight and stored by the gram.',
    discoveryText: 'Solar-powered factories make antimatter by the gram. Energy can be stored at the density of the stars.',
  },
  {
    id: 'digital-minds', name: 'Digital Minds', domain: 'advanced', era: 'interplanetary', icon: 'ai', year: 2400, requires: ['bci', 'machine-governance'],
    effects: [mul('research', 0.5), add('education', 0.02), mul('fertility', -0.1), add('stability', -0.012)],
    description: 'Human minds that run on engineered substrates.',
    discoveryText: 'The first people choose to continue as software. Who counts as a citizen has to be decided again.',
  },
  {
    id: 'interstellar-probes', name: 'Interstellar Probes', domain: 'space', era: 'interplanetary', icon: 'galaxy', year: 2500, requires: ['antimatter', 'fusion-drive'],
    effects: [mul('research', 0.2)],
    description: 'Fast robotic scouts sent to the nearest stars.',
    discoveryText: 'Probes leave for the nearest stars at a tenth of the speed of light. Their first pictures will arrive within a lifetime.',
  },
  {
    id: 'total-recycling', name: 'Elemental Recycling', domain: 'advanced', era: 'interplanetary', icon: 'conservation', year: 2520, requires: ['molecular', 'asteroid-mining'],
    effects: [add('recycling', 0.3), mul('resourceUse', -0.3), mul('emissions', -0.3)],
    description: 'Anything can be taken apart into pure elements and rebuilt.',
    discoveryText: 'Waste of any kind is sorted atom by atom. Nothing that was ever mined needs to be mined again.',
  },
  {
    id: 'megastructures', name: 'Megastructure Engineering', domain: 'space', era: 'interplanetary', icon: 'infrastructure', year: 2700, requires: ['molecular', 'orbital-habitats'],
    effects: [mul('habitat', 0.5), mul('industry', 0.1)],
    description: 'Structures thousands of kilometres across, built by self-replicating machines.',
    discoveryText: 'Rings and shells thousands of kilometres across are grown rather than built. Space for a trillion people is on the drawing board.',
  },
  {
    id: 'stellar-shield', name: 'Stellar Shield', domain: 'military', era: 'interplanetary', icon: 'shield', year: 2750, requires: ['system-fleet', 'megastructures'],
    effects: [add('security', 0.05), mul('disasterLoss', -0.2)],
    description: 'A system-wide watch against flares, comets and anything that comes from outside.',
    discoveryText: 'Sentinels around the whole system watch for flares, comets and visitors. Home is guarded to its outer edge.',
  },
  {
    id: 'generation-ships', name: 'Generation Ships', domain: 'space', era: 'interplanetary', icon: 'rocket', year: 2900, requires: ['interstellar-probes', 'megastructures'],
    effects: [mul('research', 0.2), add('stability', 0.008)],
    description: 'Self-contained worlds able to carry a people between the stars.',
    discoveryText: 'A habitat with engines is a starship. The first crews volunteer for a voyage their grandchildren will finish.',
  },
];
