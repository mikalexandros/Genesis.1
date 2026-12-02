/**
 * Empire mode — the simple game.
 *
 * One clear loop: money buys standard upgrades (houses, factories, labs, mines, military), XP buys research
 * (three branches: space, military, economy), telescopes reveal planets step by step, rockets decide which
 * of them you can reach, planets hold resources that unlock better research, and an army conquers the
 * planets other factions hold. Everything here is plain JSON stored in `GameState.empire`.
 */
import type { BodyId, IconId, SystemId } from '../types';
import type { EmpBodyUse, EmpSiteBuildingDef, EmpSiteBuildingId } from './sites';

export type EmpResourceId = 'metals' | 'water' | 'helium3' | 'fuel' | 'rare' | 'exotics';
export type EmpBuildingId = 'houses' | 'factory' | 'lab' | 'mine' | 'spaceport' | 'barracks' | 'shipyard' | 'defense';
export type EmpBranch = 'space' | 'military' | 'economy';
export type EmpResearchId = string;
export type EmpFactionId = string;

export type EmpResources = Record<EmpResourceId, number>;

export interface EmpResourceDef {
  id: EmpResourceId;
  name: string;
  /** What it is used for (shown in the UI). */
  use: string;
  icon: IconId;
}

/** A modifier a research project gives (all are simple multipliers / flat additions). */
export type EmpStat =
  | 'telescope' // telescope level (which planets can be found)
  | 'rocket' // rocket tier (which planets can be reached)
  | 'suits' // survival gear level (which environments people survive)
  | 'factoryMult' | 'housingMult' | 'mineMult' | 'xpMult' | 'colonyIncomeMult' | 'incomeMult'
  | 'soldierMult' | 'shipMult' | 'defenseMult' | 'attackMult'
  | 'shipyard'; // 1 = warships can be built

export interface EmpBuildingDef {
  id: EmpBuildingId;
  name: string;
  category: 'economy' | 'military';
  icon: IconId;
  /** Plain-language effect of ONE level. */
  effect: string;
  baseCost: number;
  /** Cost multiplier per level already built. */
  costGrowth: number;
  maxLevel: number;
  /** Research needed before the first level can be built. */
  requires?: EmpResearchId;
}

export interface EmpResearchDef {
  id: EmpResearchId;
  branch: EmpBranch;
  name: string;
  description: string;
  icon: IconId;
  xp: number;
  days: number;
  requires: EmpResearchId[];
  /** Resources spent when the research starts. */
  resources?: Partial<EmpResources>;
  effects: Partial<Record<EmpStat, number>>;
}

export interface EmpRocketDef {
  tier: number;
  name: string;
  /** What this rocket can reach, in words. */
  reach: string;
  /** Speed factor (travel days are divided by it). */
  speed: number;
}

export interface EmpTelescopeDef {
  level: number;
  name: string;
  /** What this level can find, in words. */
  sees: string;
}

export interface EmpSuitDef {
  level: number;
  name: string;
  /** What this gear protects against, in words. */
  protects: string;
}

/** A danger of a world's environment and the survival gear level it needs. */
export interface EmpHazard {
  id: 'noAir' | 'cold' | 'deepCold' | 'heat' | 'greatHeat' | 'lava' | 'radiation' | 'deadlyRadiation' | 'pressure' | 'toxicAir' | 'heavyGravity' | 'noSurface';
  text: string;
  level: number;
}

/** What a world is like for people. */
export interface EmpEnvironment {
  /** Mean surface temperature, °C (giants: at the cloud tops). */
  tempC: number;
  gravityG: number;
  /** Surface pressure in bar (0 = no air). */
  pressureBar: number;
  /** Main gases in words ("Nitrogen, oxygen"), or "None". */
  atmosphere: string;
  /** Surface radiation, mSv per year. */
  radiationMSvYr: number;
  radiationText: 'Low' | 'Moderate' | 'Strong' | 'Deadly';
  /** 0..100: how easy it is for people to live there (Earth = 100). */
  habitability: number;
  habitabilityText: 'Like Earth' | 'Livable with help' | 'Hostile' | 'Deadly';
  hazards: EmpHazard[];
  /** Survival gear level needed to settle or fight there (0 = none). */
  suitLevel: number;
}

export type EmpPlanetOwner = 'player' | 'none' | EmpFactionId;

/** Per discovered planet (stored). */
export interface EmpPlanetState {
  discoveredDay: number;
  owner: EmpPlanetOwner;
  /** Enemy garrison strength (when owned by a faction). */
  defense: number;
  /** Day it became the player's (colonized or conquered). */
  ownedDay?: number;
  /** A survey ship (or a colony) has been there: its resources are known. */
  surveyed?: boolean;
  /** A mining outpost with its cargo ship (only on planets we do not live on). */
  mining?: EmpMining;
}

/**
 * A mining outpost: robots dig the planet's resources into a stockpile, and one cargo ship flies back and forth,
 * bringing home at most `EmpMiningView.capacity` units per trip. Bigger rockets carry more and fly faster.
 */
export interface EmpMining {
  startedDay: number;
  /** Mined and waiting at the outpost. */
  stock: EmpResources;
  /** On board the cargo ship. */
  cargo: EmpResources;
  /** 'out' = flying empty to the outpost, 'back' = flying home loaded. */
  leg: 'out' | 'back';
  legStart: number;
  legEnd: number;
  /** Trips completed. */
  trips: number;
}

export interface EmpFactionState {
  id: EmpFactionId;
  name: string;
  /** Home system of the faction. */
  systemId: SystemId;
  /** Strength of the raids it sends (grows over time). */
  raidPower: number;
  /** Day of its next raid (only once the player has discovered it). */
  nextRaidDay: number;
  /** false once every planet it held is conquered. */
  alive: boolean;
}

export interface EmpMission {
  id: number;
  kind: 'colonize' | 'attack' | 'survey' | 'emigrate';
  target: BodyId;
  /** Emigrate: people on board (millions). */
  passengers?: number;
  departDay: number;
  arriveDay: number;
  /** Attack: soldiers and warships on board. */
  soldiers: number;
  warships: number;
}

export interface EmpActiveResearch {
  id: EmpResearchId;
  startDay: number;
  doneDay: number;
}

export interface EmpireState {
  version: 1;
  /** Universe age at the start of the empire (day 0). */
  startAge: number;
  /** Whole days simulated. */
  day: number;
  /** Game time elapsed in days, kept here (not derived from the huge universe age) so it stays exact. */
  elapsedDays: number;
  money: number;
  xp: number;
  /** Population of the home world (millions). */
  population: number;
  resources: EmpResources;
  buildings: Record<EmpBuildingId, number>;
  research: { done: EmpResearchId[]; active: EmpActiveResearch | null };
  /** Military at home. */
  soldiers: number;
  warships: number;
  /** Fractional production carried between days. */
  carry: { soldiers: number; warships: number };
  planets: Record<BodyId, EmpPlanetState>;
  /** Buildings on other worlds we hold (see sites.ts): body → building → level. Earth uses `buildings`. */
  sites: Record<BodyId, Partial<Record<EmpSiteBuildingId, number>>>;
  /** People living on each colony (millions; Earth is `population`). */
  colonists: Record<BodyId, number>;
  /** Telescope scanning: days of progress toward the next discovery. */
  scan: number;
  factions: Record<EmpFactionId, EmpFactionState>;
  missions: EmpMission[];
  nextMissionId: number;
  /** Totals for the overview. */
  stats: { conquered: number; colonized: number; raidsRepelled: number; raidsLost: number; battlesLost: number };
}

/* ------------------------------------------------------------------ static planet info */

export interface EmpPlanetInfo {
  id: BodyId;
  name: string;
  systemId: SystemId;
  systemName: string;
  kind: 'planet' | 'moon' | 'dwarf';
  /** e.g. "Desert world". */
  className: string;
  description: string;
  /** Telescope level needed to discover it. */
  scanTier: number;
  /** Rocket tier needed to reach it. */
  rocketTier: number;
  /** Distance from Earth, in words ("1.5 AU", "4.2 light years"). */
  distanceText: string;
  /** Base travel time in days with the minimum rocket. */
  baseTravelDays: number;
  /** Resources mined per day once it is ours (before mines). */
  yields: Partial<EmpResources>;
  /** Faction holding it at the start (null = free to colonize). */
  faction: EmpFactionId | null;
  /** Starting garrison of that faction. */
  startDefense: number;
  /** A gas or ice giant: settled as an orbital station. */
  giant: boolean;
  /** Can people live on it without help? (always false for now: terraforming comes later) */
  habitable: boolean;
  /** Temperature, air, gravity, radiation and the survival gear it needs. */
  env: EmpEnvironment;
}

/* ------------------------------------------------------------------ views (sim → UI) */

export type EmpPlanetStatus = 'home' | 'owned' | 'free' | 'enemy' | 'enroute';

export interface EmpPlanetView {
  info: EmpPlanetInfo;
  state: EmpPlanetState;
  status: EmpPlanetStatus;
  /** Who holds it, in words. */
  ownerName: string;
  reachable: boolean;
  /** Why it cannot be reached (names the rocket and research needed). */
  reachNote: string | null;
  /** Do our suits protect people there? */
  survivable: boolean;
  /** Why people cannot survive there yet (names the gear and research needed). */
  suitNote: string | null;
  travelDays: number;
  /** Colonize: cost and whether it is possible now. */
  colonize: { money: number; resources: Partial<EmpResources>; ok: boolean; reason: string | null } | null;
  /** Attack: our power vs theirs. */
  attack: { ourPower: number; theirPower: number; chance: number; ok: boolean; reason: string | null } | null;
  /** A mission already heading there. */
  mission: EmpMission | null;
  /** Are the planet's resources known? (a survey ship or a colony has been there) */
  surveyed: boolean;
  /** Send a survey ship: cost and whether it is possible now (null once surveyed). */
  survey: { money: number; resources: Partial<EmpResources>; ok: boolean; reason: string | null } | null;
  /** Start mining: cost and whether it is possible now (null when not possible at all, e.g. a colony or an enemy world). */
  startMining: { money: number; resources: Partial<EmpResources>; ok: boolean; reason: string | null } | null;
  /** The running mining outpost. */
  mining: EmpMiningView | null;
}

export interface EmpMiningView {
  /** Mined per day at the outpost. */
  perDay: Partial<EmpResources>;
  stock: EmpResources;
  cargo: EmpResources;
  /** Units the cargo ship carries per trip (all resources together). */
  capacity: number;
  leg: 'out' | 'back';
  /** 0..1 along the current leg. */
  progress: number;
  daysLeft: number;
  /** Days for one round trip. */
  roundTripDays: number;
  /** What actually reaches Earth per day on average (limited by the ship). */
  deliveredPerDay: number;
  trips: number;
}

export interface EmpBuildingView {
  def: EmpBuildingDef;
  level: number;
  cost: number;
  /** Resources the next level needs (higher levels need rarer ones). */
  resources: Partial<EmpResources>;
  affordable: boolean;
  /** Why it cannot be built (research missing, max level, no money). */
  blocked: string | null;
  /** What the current levels give, in words. */
  current: string;
}

/** One building on another world (sim → UI). */
export interface EmpSiteBuildingView {
  def: EmpSiteBuildingDef;
  level: number;
  money: number;
  resources: Partial<EmpResources>;
  /** Why it cannot be built now (null = it can). */
  blocked: string | null;
  /** What the current levels give, in words. */
  current: string;
}

/** Buildings of one world (sim → UI). */
export interface EmpSiteView {
  body: BodyId;
  use: EmpBodyUse;
  /** Why nothing can be built (gas giant, Earth, not ours yet), or null. */
  note: string | null;
  buildings: EmpSiteBuildingView[];
}

export interface EmpResearchView {
  def: EmpResearchDef;
  state: 'done' | 'active' | 'available' | 'locked';
  /** Missing prerequisites (names). */
  missing: string[];
  /** Resources still missing (names + amounts). */
  missingResources: string[];
  canStart: boolean;
  reason: string | null;
  progress: number;
  daysLeft: number;
}

export interface EmpEconomyView {
  incomePerDay: number;
  taxes: number;
  factories: number;
  colonies: number;
  upkeep: number;
  xpPerDay: number;
  populationCap: number;
  resourcesPerDay: EmpResources;
  /** Average resources per day brought home by the cargo ships of mining outposts. */
  miningPerDay: EmpResources;
  /** Running mining outposts. */
  mines: number;
  /** Units one cargo ship carries per trip with our best rocket. */
  cargoPerTrip: number;
  /** Effective production now (0 at the cap, without money, or for warships without metals). */
  soldiersPerDay: number;
  warshipsPerDay: number;
  soldierCap: number;
  warshipCap: number;
  /** Power of the army at home. */
  armyPower: number;
  /** Defence of home and colonies against raids (buildings + army at home). */
  defensePower: number;
  soldierPower: number;
  warshipPower: number;
  telescope: EmpTelescopeDef;
  nextTelescope: EmpTelescopeDef | null;
  rocket: EmpRocketDef;
  nextRocket: EmpRocketDef | null;
  suits: EmpSuitDef;
  nextSuits: EmpSuitDef | null;
  owned: number;
  discovered: number;
}

/** Where people live: Earth per country, colonies, passenger ships. */
export interface EmpPeopleView {
  /** Everyone: Earth + colonies + people on board. */
  total: number;
  earth: number;
  /** Earth's people per country (real 2026 shares of today's Earth population), biggest first. */
  countries: { iso3: string; name: string; people: number }[];
  /** Planets people can live on (discovered), ours first. */
  worlds: EmpWorldPeople[];
  /** Passenger ships under way. */
  flights: { mission: EmpMission; name: string; progress: number; daysLeft: number }[];
  /** Ships that can fly at the same time (more with Spaceports). */
  shipSlots: number;
  shipsBusy: number;
  /** People per ship (millions). */
  seats: number;
}

export interface EmpWorldPeople {
  info: EmpPlanetInfo;
  owned: boolean;
  people: number;
  /** Room for people (millions). */
  capacity: number;
  /** Emigration: ticket money we earn, flight costs, and whether it can go now. */
  trip: { passengers: number; tickets: number; money: number; fuel: number; days: number; ok: boolean; reason: string | null } | null;
  /** Why nobody can live there yet (not ours, gear missing). */
  note: string | null;
}

/** The next sensible step, so the player always knows what to do. */
export interface EmpGoal {
  title: string;
  text: string;
  panel: 'upgrades' | 'research' | 'planets' | 'military';
  /** The planet the step is about (opened in the Planets panel). */
  planet?: string;
}

export interface EmpCommandResult {
  ok: boolean;
  error?: string;
  message?: string;
}
