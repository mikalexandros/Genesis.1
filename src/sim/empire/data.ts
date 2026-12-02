/** Empire mode content: resources, upgrades, research, rockets, telescopes, Sol planets and factions. */
import type { BodyId } from '../types';
import type {
  EmpBuildingDef, EmpBuildingId, EmpResearchDef, EmpResourceDef, EmpResourceId, EmpResources, EmpRocketDef, EmpSuitDef, EmpTelescopeDef,
} from './types';

/** Game days per real second for speed levels 0 (pause) … 4. A year takes at least ~52 s. */
/**
 * Game days per real second for each speed. The slowest is 6 hours per second, so you can watch Earth turn
 * (one full turn per game day, see render/engine/clock.ts).
 */
export const EMPIRE_DAYS_PER_SECOND: readonly number[] = [0, 0.25, 1, 3, 7];
export const DAYS_PER_YEAR = 365.25;

export const RESOURCE_IDS: readonly EmpResourceId[] = ['metals', 'fuel', 'water', 'helium3', 'rare', 'exotics'];

export const EMP_RESOURCES: readonly EmpResourceDef[] = [
  { id: 'metals', name: 'Metals', use: 'Warships, colonies and early rockets.', icon: 'mining' },
  { id: 'fuel', name: 'Fuel', use: 'Rocket fuel for colony ships.', icon: 'fire' },
  { id: 'water', name: 'Water ice', use: 'Life support for distant colonies and fusion drives.', icon: 'water' },
  { id: 'helium3', name: 'Helium-3', use: 'Nuclear and antimatter rockets, fusion power.', icon: 'atom' },
  { id: 'rare', name: 'Rare elements', use: 'Advanced rockets, lasers and electronics.', icon: 'gear' },
  { id: 'exotics', name: 'Exotic matter', use: 'Warp drive and plasma weapons. Only found around other stars.', icon: 'star' },
];

export function emptyResources(): EmpResources {
  return { metals: 0, fuel: 0, water: 0, helium3: 0, rare: 0, exotics: 0 };
}

export function resourceName(id: EmpResourceId): string {
  return EMP_RESOURCES.find((r) => r.id === id)?.name ?? id;
}

/* ------------------------------------------------------------------ start */

/**
 * Money is kept in real US dollars, counted in billions (1 in the code = $1 billion).
 * You govern the whole Earth of 2026 (world GDP about $117 trillion a year). Governments take about $35 trillion a
 * year in taxes, but most of it already goes to schools, care, pensions and roads. What is left for big projects
 * (armies, space, science, new industry) is about $3.5 trillion a year, roughly $10 billion a day. You start with
 * a war chest of about one such year: $3 trillion.
 */
export const START = {
  money: 3000,
  xp: 40,
  population: 8100,
  soldiers: 5000,
  resources: { metals: 60, fuel: 40, water: 0, helium3: 0, rare: 0, exotics: 0 } as EmpResources,
};

/* ------------------------------------------------------------------ economy constants (per day) */

export const ECON = {
  /** Free tax money ($ billions) per million people per day: 8.1 billion people give about $10 billion a day. */
  taxPerMillion: 0.0012,
  /** Each factory level is a big industrial zone (a few chip fabs or car plants): +$2.5 billion a day. */
  factoryIncome: 2.5,
  colonyIncome: 1.5,
  /** Population capacity (millions) of the home world before houses. */
  baseCapacity: 8200,
  houseCapacity: 400,
  colonyCapacity: 0,
  /** Share of the gap to capacity the population grows per day. */
  growthPerDay: 0.004,
  baseXp: 3,
  labXp: 2,
  mineBonus: 0.15,
  soldiersPerBarracks: 250,
  /** Soldiers each barracks level can house (training stops at the cap). */
  soldierCapPerBarracks: 20000,
  /** Warships each shipyard level can maintain. */
  warshipCapPerShipyard: 8,
  warshipsPerShipyard: 0.1,
  warshipMetals: 30,
  /** Upkeep in $ billions per day. */
  soldierUpkeepPer1000: 0.06,
  warshipUpkeep: 0.25,
  /** Power of 1,000 soldiers and of one warship. */
  soldierPower: 1,
  warshipPower: 20,
  defensePerLevel: 40,
  /** Days of telescope work per discovery. */
  scanDays: 6,
  /** XP for each discovery / colony / repelled raid. */
  discoveryXp: 8,
  colonyXp: 25,
  raidXp: 20,
  /** Emigration: people per passenger ship (millions) and extra seats per Spaceport level. */
  shipSeats: 0.05,
  seatsPerSpaceport: 0.025,
  /** Ticket each emigrant pays, $ billions per million people per rocket tier ($150,000 a person to the Moon). */
  ticketPerMillion: 150,
  /** Flight cost per rocket tier: $ billions and fuel. */
  flightMoney: 4,
  flightFuel: 6,
  /** Room for people (millions) in the first base of a livable colony; Living domes add more (sites.ts). */
  colonyBaseRoom: 0.5,
  /** Colonies grow by themselves this share per day (slower than Earth). */
  colonyGrowth: 0.002,
  /** Enemy garrisons grow by this share per day. */
  enemyGrowth: 0.00015,
  /** Days between raids of one faction (random within the range). */
  raidEveryMin: 140,
  raidEveryMax: 260,
  /** Days before a newly discovered faction raids for the first time. */
  firstRaidMin: 120,
  /** Mining outposts produce this share of a planet's full yield (robots, no colony). */
  outpostYield: 1,
};

/**
 * Units of resources one cargo ship carries per trip, by our best rocket tier (index = tier). Bigger rockets carry
 * more and fly faster, so far-away mines only pay off once the rockets improve.
 */
export const CARGO_PER_TRIP: readonly number[] = [0, 25, 60, 150, 400, 1200, 3000];

/** A survey ship (a robot probe): money ($ billions) and fuel by rocket tier. NASA probes cost about $1-5 billion. */
export function surveyCost(rocketTier: number): { money: number; resources: Partial<EmpResources> } {
  const t = Math.max(1, rocketTier);
  return { money: [2, 2, 4, 8, 15, 60, 120][Math.min(t, 6)], resources: { fuel: 5 * t } };
}

/** A robot mining outpost plus its cargo ship: money ($ billions) and resources by rocket tier. */
export function miningCost(rocketTier: number): { money: number; resources: Partial<EmpResources> } {
  const t = Math.max(1, rocketTier);
  return { money: [30, 30, 60, 120, 200, 500, 900][Math.min(t, 6)], resources: { metals: 15 * t, fuel: 10 * t } };
}

/**
 * Resources an upgrade level needs on top of money: the first 8 levels only cost money, then metals, then rare
 * elements and Helium-3, and the top levels need exotic matter from other stars.
 */
export function buildingResources(nextLevel: number): Partial<EmpResources> {
  const L = nextLevel;
  if (L <= 8) return {};
  if (L <= 12) return { metals: 3 * L };
  if (L <= 16) return { metals: 3 * L, helium3: 4 * (L - 12), rare: 2 * (L - 12) };
  if (L <= 20) return { rare: 4 * L, helium3: 3 * L };
  return { rare: 5 * L, helium3: 4 * L, exotics: 3 * (L - 20) };
}

/* ------------------------------------------------------------------ upgrades (money, $ billions) */

/*
 * Real-world prices, 2026: a big chip fab costs about $20 billion, CERN's collider about $10 billion, a national
 * missile shield $100-175 billion. One level of an upgrade is a whole world-wide programme, so it costs a few
 * times that: houses (roads, water and power for 400 million people) $50B, factories $50B, labs $60B, mines $75B,
 * barracks $50B, a space shipyard $200B, planetary defence $100B.
 */

export const EMP_BUILDINGS: readonly EmpBuildingDef[] = [
  { id: 'houses', name: 'Houses', category: 'economy', icon: 'housing', effect: 'Room for 400 million more people. More people pay more taxes.', baseCost: 50, costGrowth: 1.35, maxLevel: 25 },
  { id: 'factory', name: 'Factories', category: 'economy', icon: 'industry', effect: '+$2.5B income per day.', baseCost: 50, costGrowth: 1.32, maxLevel: 25 },
  { id: 'lab', name: 'Research labs', category: 'economy', icon: 'science', effect: '+2 XP per day for research.', baseCost: 60, costGrowth: 1.4, maxLevel: 20 },
  { id: 'spaceport', name: 'Spaceport', category: 'economy', icon: 'rocket', effect: 'One more passenger ship can fly at the same time, and every ship carries more people.', baseCost: 80, costGrowth: 1.6, maxLevel: 9 },
  { id: 'mine', name: 'Mines', category: 'economy', icon: 'mining', effect: '+15 % resources from every colony and mining outpost.', baseCost: 75, costGrowth: 1.45, maxLevel: 12 },
  { id: 'barracks', name: 'Barracks', category: 'military', icon: 'military', effect: 'Trains 250 soldiers per day, up to 20,000 more soldiers.', baseCost: 50, costGrowth: 1.3, maxLevel: 25 },
  { id: 'shipyard', name: 'Shipyard', category: 'military', icon: 'rocket', effect: 'Builds one warship every 10 days (30 metals each), up to 8 more warships.', baseCost: 200, costGrowth: 1.4, maxLevel: 15, requires: 'm-warships' },
  { id: 'defense', name: 'Planetary defence', category: 'military', icon: 'shield', effect: '+40 defence against raids on Earth and your colonies.', baseCost: 100, costGrowth: 1.35, maxLevel: 20 },
];

export const BUILDING_IDS: readonly EmpBuildingId[] = EMP_BUILDINGS.map((b) => b.id);

/* ------------------------------------------------------------------ rockets and telescopes */

/**
 * `speed` divides the trip time of a destination's base days (the time its first rocket needs, see SOL_SPECS
 * and the star planets in model.ts). Real numbers: Apollo took 3 days to the Moon, chemical rockets take about
 * 7 months to Mars and years to the outer planets; nuclear, fusion and antimatter engines cut that down a lot.
 */
export const EMP_ROCKETS: readonly EmpRocketDef[] = [
  { tier: 1, name: 'Mk I chemical rocket', reach: 'the Moon', speed: 1 },
  { tier: 2, name: 'Mk II heavy rocket', reach: 'Mars and Venus', speed: 1.25 },
  { tier: 3, name: 'Mk III nuclear rocket', reach: 'Mercury and Jupiter with its moons', speed: 2 },
  { tier: 4, name: 'Mk IV fusion ship', reach: 'Saturn, Titan, Uranus and Neptune', speed: 5 },
  { tier: 5, name: 'Mk V antimatter starship', reach: 'the nearest stars (up to 6 light years)', speed: 20 },
  { tier: 6, name: 'Mk VI warp ship', reach: 'stars up to 12 light years', speed: 400 },
];

export const EMP_TELESCOPES: readonly EmpTelescopeDef[] = [
  { level: 0, name: 'Naked eye', sees: 'only the Moon' },
  { level: 1, name: 'Observatory telescope', sees: 'Mars and Venus' },
  { level: 2, name: 'Improved telescopes', sees: 'Mercury and Jupiter' },
  { level: 3, name: 'Radio telescope array', sees: "Jupiter's moons, Saturn and Titan" },
  { level: 4, name: 'Space telescope', sees: 'Uranus and Neptune' },
  { level: 5, name: 'Interstellar observatory', sees: 'planets of the nearest stars (up to 6 light years)' },
  { level: 6, name: 'Gravitational-lens telescope', sees: 'planets of stars up to 12 light years' },
];

/**
 * Survival gear: every world has an environment, and people (colonists and soldiers alike) can only go
 * where their suits and habitats protect them. Level 1 (simple space suits) is known at the start.
 */
export const EMP_SUITS: readonly EmpSuitDef[] = [
  { level: 0, name: 'No protection', protects: 'only Earth-like worlds' },
  { level: 1, name: 'Space suits', protects: 'airless worlds that are not too hot or cold, like the Moon' },
  { level: 2, name: 'Heated suits and habitats', protects: 'thin air and cold down to −170 °C, like Mars and Callisto' },
  { level: 3, name: 'Radiation shielding', protects: 'strong radiation and heat up to 250 °C, like Mercury, Ganymede and the outer giants' },
  { level: 4, name: 'Extreme-environment suits', protects: 'crushing pressure, acid air, deep cold, heat up to 600 °C and deadly radiation, like Venus, Io, Europa and Titan' },
  { level: 5, name: 'Exo-armour', protects: 'heavy gravity (over 1.5 g) and lava worlds' },
];

/** Thresholds that decide which survival gear a world needs (see planetEnvironment in model.ts). */
export const ENV = {
  /** Below this pressure (bar) there is no breathable air: suits needed. */
  thinAirBar: 0.3,
  coldC: -40,
  deepColdC: -170,
  hotC: 60,
  veryHotC: 250,
  extremeHotC: 600,
  /** Radiation in mSv/year: strong / deadly. */
  radStrong: 1000,
  radDeadly: 200000,
  /** Pressure (bar) that crushes ordinary suits. */
  crushBar: 5,
  heavyG: 1.5,
};

/* ------------------------------------------------------------------ research (XP) */

const RAW_RESEARCH: readonly EmpResearchDef[] = [
  // Space: telescopes find planets, rockets reach them.
  // At the start only Earth and the Moon are known: every other world has to be found with a telescope first.
  { id: 's-tel0', branch: 'space', name: 'Observatory telescope', icon: 'eye', xp: 40, days: 12, requires: [], effects: { telescope: 1 }, description: 'A big telescope on a mountain top: find Mars and Venus.' },
  { id: 's-tel1', branch: 'space', name: 'Improved telescopes', icon: 'eye', xp: 60, days: 15, requires: ['s-tel0'], effects: { telescope: 2 }, description: 'Look further: find Mercury and Jupiter.' },
  { id: 's-rkt2', branch: 'space', name: 'Mk II heavy rocket', icon: 'rocket', xp: 100, days: 25, requires: ['s-tel0'], resources: { metals: 80, fuel: 40 }, effects: { rocket: 2 }, description: 'A bigger rocket that can carry colonists to Mars and Venus.' },
  { id: 's-tel2', branch: 'space', name: 'Radio telescope array', icon: 'satellite', xp: 200, days: 30, requires: ['s-tel1'], effects: { telescope: 3 }, description: "Find Jupiter's moons, Saturn and Titan." },
  { id: 's-rkt3', branch: 'space', name: 'Mk III nuclear rocket', icon: 'rocket', xp: 320, days: 40, requires: ['s-rkt2'], resources: { helium3: 60, metals: 120 }, effects: { rocket: 3 }, description: 'Nuclear engines reach Mercury, Jupiter and its moons. Needs Helium-3 from the Moon.' },
  { id: 's-tel3', branch: 'space', name: 'Space telescope', icon: 'eye', xp: 450, days: 45, requires: ['s-tel2'], effects: { telescope: 4 }, description: 'A telescope in orbit finds Uranus and Neptune.' },
  { id: 's-rkt4', branch: 'space', name: 'Mk IV fusion ship', icon: 'rocket', xp: 800, days: 60, requires: ['s-rkt3'], resources: { rare: 120, water: 150 }, effects: { rocket: 4 }, description: 'Fusion drives reach the outer planets: Saturn, Titan, Uranus and Neptune.' },
  { id: 's-tel4', branch: 'space', name: 'Interstellar observatory', icon: 'star', xp: 1200, days: 70, requires: ['s-tel3'], effects: { telescope: 5 }, description: 'See planets around the nearest stars.' },
  { id: 's-rkt5', branch: 'space', name: 'Mk V antimatter starship', icon: 'rocket', xp: 2000, days: 90, requires: ['s-rkt4'], resources: { helium3: 300, rare: 250 }, effects: { rocket: 5 }, description: 'The first starship: reach the nearest stars (up to 6 light years).' },
  { id: 's-tel5', branch: 'space', name: 'Gravitational-lens telescope', icon: 'galaxy', xp: 2600, days: 90, requires: ['s-tel4'], effects: { telescope: 6 }, description: 'Use the Sun as a lens: see planets of stars up to 12 light years.' },
  { id: 's-rkt6', branch: 'space', name: 'Mk VI warp ship', icon: 'rocket', xp: 4500, days: 120, requires: ['s-rkt5'], resources: { exotics: 120 }, effects: { rocket: 6 }, description: 'Fold space: reach stars up to 12 light years. Needs exotic matter from another star.' },

  // Survival gear (also in Space): which worlds people can live on and fight on.
  { id: 'l-suit2', branch: 'space', name: 'Heated suits and habitats', icon: 'shield', xp: 80, days: 20, requires: [], resources: { metals: 40 }, effects: { suits: 2 }, description: 'Warm suits and sealed homes: survive thin air and cold down to −170 °C (Mars, Callisto).' },
  { id: 'l-suit3', branch: 'space', name: 'Radiation shielding', icon: 'shield', xp: 300, days: 35, requires: ['l-suit2'], resources: { metals: 120, water: 40 }, effects: { suits: 3 }, description: 'Shielded suits and bases: survive strong radiation and heat up to 250 °C (Mercury, Ganymede, the outer giants).' },
  { id: 'l-suit4', branch: 'space', name: 'Extreme-environment suits', icon: 'shield', xp: 900, days: 55, requires: ['l-suit3'], resources: { rare: 80, helium3: 40 }, effects: { suits: 4 }, description: 'Armoured suits and pressure domes: survive Venus, Io, Europa and Titan.' },
  { id: 'l-suit5', branch: 'space', name: 'Exo-armour', icon: 'shield', xp: 2500, days: 90, requires: ['l-suit4'], resources: { rare: 200, helium3: 120 }, effects: { suits: 5 }, description: 'Powered exoskeletons: live and fight on heavy worlds (over 1.5 g) and lava planets.' },

  // Military: stronger soldiers, warships, defence.
  { id: 'm-training', branch: 'military', name: 'Modern training', icon: 'military', xp: 60, days: 15, requires: [], effects: { soldierMult: 0.25 }, description: 'Soldiers fight 25 % better.' },
  { id: 'm-warships', branch: 'military', name: 'Space warships', icon: 'rocket', xp: 250, days: 35, requires: ['s-rkt2'], resources: { metals: 100 }, effects: { shipyard: 1 }, description: 'Unlocks the Shipyard: warships are much stronger than soldiers.' },
  { id: 'm-armor', branch: 'military', name: 'Powered armour', icon: 'shield', xp: 400, days: 40, requires: ['m-training'], resources: { metals: 150 }, effects: { soldierMult: 0.5 }, description: 'Soldiers fight 50 % better.' },
  { id: 'm-lasers', branch: 'military', name: 'Laser cannons', icon: 'energy', xp: 700, days: 50, requires: ['m-warships'], resources: { rare: 80 }, effects: { shipMult: 0.5 }, description: 'Warships fight 50 % better.' },
  { id: 'm-shields', branch: 'military', name: 'Planetary shields', icon: 'defense', xp: 900, days: 55, requires: ['m-armor'], resources: { rare: 60, helium3: 60 }, effects: { defenseMult: 1 }, description: 'Planetary defence is twice as strong.' },
  { id: 'm-drop', branch: 'military', name: 'Orbital drop troops', icon: 'satellite', xp: 1600, days: 70, requires: ['m-lasers', 'm-armor'], effects: { attackMult: 0.3 }, description: 'All attacks are 30 % stronger.' },
  { id: 'm-plasma', branch: 'military', name: 'Plasma weapons', icon: 'fire', xp: 3500, days: 100, requires: ['m-drop'], resources: { exotics: 60 }, effects: { soldierMult: 0.75, shipMult: 0.75 }, description: 'Soldiers and warships fight 75 % better.' },

  // Economy: more money, more XP, more resources.
  { id: 'e-automation', branch: 'economy', name: 'Automation', icon: 'automation', xp: 60, days: 15, requires: [], effects: { factoryMult: 0.5 }, description: 'Factories make 50 % more money.' },
  { id: 'e-urban', branch: 'economy', name: 'Urban planning', icon: 'housing', xp: 120, days: 20, requires: [], effects: { housingMult: 0.5 }, description: 'Every house holds 50 % more people.' },
  { id: 'e-mining', branch: 'economy', name: 'Deep mining', icon: 'mining', xp: 250, days: 30, requires: ['e-automation'], resources: { metals: 60 }, effects: { mineMult: 0.5 }, description: 'All planets give 50 % more resources.' },
  { id: 'e-science', branch: 'economy', name: 'Science academies', icon: 'education', xp: 350, days: 35, requires: ['e-urban'], effects: { xpMult: 0.5 }, description: '50 % more XP for research.' },
  { id: 'e-trade', branch: 'economy', name: 'Interplanetary trade', icon: 'trade', xp: 700, days: 45, requires: ['e-mining'], resources: { fuel: 100 }, effects: { colonyIncomeMult: 1 }, description: 'Colonies earn twice as much money.' },
  { id: 'e-fusion', branch: 'economy', name: 'Fusion power', icon: 'energy', xp: 1300, days: 60, requires: ['e-trade'], resources: { helium3: 120 }, effects: { incomeMult: 0.5 }, description: 'All income +50 %.' },
  { id: 'e-ai', branch: 'economy', name: 'AI economy', icon: 'ai', xp: 3000, days: 90, requires: ['e-science', 'e-fusion'], resources: { rare: 150 }, effects: { factoryMult: 1, xpMult: 0.5 }, description: 'Factories make twice as much and research goes 50 % faster.' },
];

/**
 * Pacing: later research costs disproportionately more XP and time, so the game slows down as it grows
 * (first projects take weeks, the last ones years). Resource costs are scaled the same way.
 */
export const EMP_RESEARCH: readonly EmpResearchDef[] = RAW_RESEARCH.map((r) => ({
  ...r,
  xp: Math.round((r.xp * (1 + Math.min(2, r.xp / 300))) / 10) * 10,
  days: Math.round(r.days * (1.2 + Math.min(1.3, r.days / 60))),
  resources: r.resources ? Object.fromEntries(Object.entries(r.resources).map(([k, v]) => [k, Math.round((v as number) * Math.min(6, 1.5 + r.xp / 400) / 10) * 10])) : undefined,
}));

export function findResearch(id: string): EmpResearchDef | undefined {
  return EMP_RESEARCH.find((r) => r.id === id);
}

/** The research that unlocks a rocket tier / telescope level. */
export function researchForRocket(tier: number): EmpResearchDef | undefined {
  return EMP_RESEARCH.find((r) => r.effects.rocket === tier);
}
export function researchForTelescope(level: number): EmpResearchDef | undefined {
  return EMP_RESEARCH.find((r) => r.effects.telescope === level);
}
export function researchForSuits(level: number): EmpResearchDef | undefined {
  return EMP_RESEARCH.find((r) => r.effects.suits === level);
}

/* ------------------------------------------------------------------ Sol */

export interface SolPlanetSpec {
  scan: number;
  rocket: number;
  /** Base travel time with the needed rocket, days. */
  days: number;
  yields: Partial<EmpResources>;
  faction?: string;
  defense?: number;
  note: string;
}

export const SOL_SPECS: Readonly<Record<BodyId, SolPlanetSpec>> = {
  'sol:earth': { scan: 0, rocket: 0, days: 0, yields: { metals: 3, fuel: 2 }, note: 'Our home world.' },
  'sol:earth:moon': { scan: 0, rocket: 1, days: 3, yields: { helium3: 1.5, metals: 1 }, note: 'Close and easy. Its dust holds Helium-3, the key to nuclear rockets.' },
  'sol:mars': { scan: 1, rocket: 2, days: 210, yields: { metals: 2, water: 1.5 }, note: 'Iron-rich red desert with frozen water under the surface.' },
  'sol:venus': { scan: 1, rocket: 2, days: 150, yields: { fuel: 1.5, rare: 0.6 }, note: 'Crushing, poisonous air, but its clouds hold chemicals for fuel.' },
  'sol:mercury': { scan: 2, rocket: 3, days: 110, yields: { metals: 3, rare: 1.2 }, note: 'A scorched metal world, rich in rare elements.' },
  'sol:jupiter': { scan: 2, rocket: 3, days: 500, yields: { helium3: 3, fuel: 1 }, note: 'A gas giant. An orbital station can scoop up Helium-3.' },
  'sol:jupiter:io': { scan: 3, rocket: 3, days: 520, yields: { rare: 1.5, fuel: 0.6 }, note: 'Volcanoes everywhere. Sulfur and rare elements.' },
  'sol:jupiter:europa': { scan: 3, rocket: 3, days: 520, yields: { water: 3 }, note: 'An ocean of water under a shell of ice.' },
  'sol:jupiter:ganymede': { scan: 3, rocket: 3, days: 520, yields: { water: 2, metals: 1.5 }, faction: 'outlaws', defense: 30, note: 'The largest moon. An outlaw mining colony has dug in here.' },
  'sol:jupiter:callisto': { scan: 3, rocket: 3, days: 520, yields: { water: 2, metals: 0.8 }, note: 'An old, cratered ice moon. Quiet and safe.' },
  'sol:saturn': { scan: 3, rocket: 4, days: 300, yields: { helium3: 4, fuel: 1 }, note: 'The ringed giant. Huge Helium-3 reserves.' },
  'sol:saturn:titan': { scan: 3, rocket: 4, days: 310, yields: { fuel: 4, water: 1.5 }, faction: 'syndicate', defense: 120, note: 'Lakes of methane: endless fuel. The Titan Syndicate controls it.' },
  'sol:uranus': { scan: 4, rocket: 4, days: 550, yields: { helium3: 3, water: 2 }, note: 'A cold ice giant tipped on its side.' },
  'sol:neptune': { scan: 4, rocket: 4, days: 750, yields: { helium3: 3.5, rare: 0.8 }, note: 'The windiest world, at the edge of the solar system.' },
};

/* ------------------------------------------------------------------ factions */

export interface FactionSpec {
  id: string;
  name: string;
  /** Raid strength as a share of its starting garrison. */
  raidShare: number;
}

export const SOL_FACTIONS: readonly (FactionSpec & { systemId: string })[] = [
  { id: 'outlaws', name: 'Outlaw Miners', raidShare: 0.5, systemId: 'sol' },
  { id: 'syndicate', name: 'Titan Syndicate', raidShare: 0.45, systemId: 'sol' },
];

/** Names of alien factions, handed out to star systems deterministically. */
export const ALIEN_FACTION_NAMES: readonly string[] = [
  'Vorr Hegemony', "Kel'tari Swarm", 'Ossian Collective', 'Drex Dominion', 'Ulun Remnant', 'Sapphire Choir',
  'Thrax Brood', 'Ixil Concord', 'Morrow Clans', 'Zentha Empire', 'Quill Syndics', 'Nebari Watch',
  'Oru Ascendancy', 'Vesh Covenant', 'Krall Horde', 'Lumen Accord', 'Sarrak Pact', 'Ythra Conclave',
  'Gorrim Throng', 'Pale Archive', 'Hask Marauders', 'Tiael Union',
];

/** Nearby stars used in Empire mode (ids from the catalogue) with their scan/rocket tier. */
export const EMP_STAR_LIMIT_LY = 12;
export function starTier(distanceLy: number): { scan: number; rocket: number } {
  return distanceLy <= 6 ? { scan: 5, rocket: 5 } : { scan: 6, rocket: 6 };
}
