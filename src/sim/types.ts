/**
 * GENESIS — simulation contract.
 *
 * Everything in this file is plain serializable data (JSON-safe): no classes, Maps, Sets,
 * functions, NaN or Infinity inside GameState. The simulation never imports rendering or DOM code.
 *
 * Conventions
 *  - Time is measured in YEARS as a float64. `GameState.age` is the master clock: years since the Big Bang.
 *  - 1 CE calendar year = age - CE_EPOCH_AGE (see constants below).
 *  - Money is in abstract "credits" (¤). Energy is in watts. Population in individuals.
 *  - Indices (health, education, stability...) are 0..1 unless stated otherwise.
 */
import type { EmpireState } from './empire/types';

export type Years = number;

/** Universe age (years) that corresponds to calendar year 0 CE. Year 2026 CE ⇒ age 13_787_000_000. */
export const CE_EPOCH_AGE = 13_787_000_000 - 2026;
/** Current save / state schema version. Bump when GameState changes shape and add a migration. */
export const STATE_VERSION = 7;

/* ------------------------------------------------------------------ identifiers */

export type ScenarioId = string;
export type GalaxyId = string;
/** e.g. "sol" */
export type SystemId = string;
/** "<systemId>:<body>" e.g. "sol:earth"; moons append another segment: "sol:earth:moon". Stars: "sol:sun". */
export type BodyId = string;
/** e.g. "civ:humanity" */
export type CivId = string;
export type SpeciesId = string;
export type UpgradeId = string;
export type TechId = string;
export type EraId = string;
/** Budget lines the player divides public spending between (see `policy.set`). */
export type PolicyId = 'research' | 'development' | 'welfare' | 'environment';

/** 0 = paused, 1 = slow, 2 = normal, 3 = fast, 4 = extreme. */
export type SpeedLevel = 0 | 1 | 2 | 3 | 4;

/** Icon keys the UI guarantees to render. Data files must only use these. */
export type IconId =
  | 'population' | 'education' | 'health' | 'housing' | 'quality' | 'society'
  | 'agriculture' | 'mining' | 'energy' | 'industry' | 'trade' | 'research' | 'infrastructure'
  | 'science' | 'automation' | 'computing' | 'ai' | 'biotech' | 'energyTech' | 'space'
  | 'climate' | 'pollution' | 'conservation' | 'protection' | 'disaster'
  | 'military' | 'defense' | 'diplomacy' | 'exploration'
  | 'planet' | 'star' | 'galaxy' | 'rocket' | 'satellite' | 'atom' | 'dna' | 'gear' | 'globe'
  | 'shield' | 'leaf' | 'flask' | 'book' | 'heart' | 'home' | 'chart' | 'clock' | 'water' | 'fire' | 'wheel' | 'eye';

/* ------------------------------------------------------------------ static universe descriptors
 * Descriptors are immutable facts derived from the universe seed (or hand-authored for Sol).
 * They are NOT stored in GameState; the sim regenerates/caches them from `state.seed`.
 */

export type PlanetClass =
  | 'terran'    // temperate, mixed land & ocean, habitable
  | 'ocean'     // global ocean
  | 'forest'    // lush, high biomass
  | 'desert'    // arid rock/sand, thin or dry atmosphere (Mars-like)
  | 'ice'       // frozen surface
  | 'lava'      // volcanic / molten
  | 'toxic'     // dense hostile atmosphere (Venus-like)
  | 'barren'    // airless rock (Mercury / Moon-like)
  | 'gasGiant'
  | 'iceGiant'
  | 'volcanic'  // solid crust with intense eruptive volcanism, sulfur plains, lava lakes (Io-like); unlike 'lava' not globally molten
  | 'tundra';   // cold but not frozen solid: permafrost, sparse seasonal liquid water, thin/moderate air (cold terran)

/** Gases the sim tracks. Phase 4 added CO and H2S. */
export type Gas = 'N2' | 'O2' | 'CO2' | 'CH4' | 'H2' | 'He' | 'Ar' | 'H2O' | 'SO2' | 'NH3' | 'Ne' | 'CO' | 'H2S';

export type ResourceKind =
  | 'metals' | 'rareElements' | 'hydrocarbons' | 'fissiles' | 'water'
  | 'volatiles' | 'organics' | 'silicates' | 'helium3' | 'exotics';

export interface StarDescriptor {
  id: BodyId;
  name: string;
  spectralClass: string;        // e.g. "G2V"
  temperatureK: number;
  radiusKm: number;
  massSolar: number;
  luminositySolar: number;
  /** Linear RGB, 0..1, visual tint of the photosphere. */
  color: [number, number, number];
  formedAt: Years;
  lifetime: Years;
  /** Phase 4. Distance from Sol in light-years (0 for the Sun). Equals |positionLy − Sol.positionLy|. */
  distanceLy: number;
}

export interface OrbitElements {
  /** Semi-major axis in kilometres (around the parent). */
  semiMajorAxisKm: number;
  eccentricity: number;
  inclinationDeg: number;
  ascendingNodeDeg: number;
  argPeriapsisDeg: number;
  /** Mean anomaly at t = 0 of the *visual* clock (degrees). */
  meanAnomalyDeg: number;
  periodYears: number;
}

export interface RotationElements {
  /** Sidereal rotation period in hours. Negative = retrograde. */
  periodHours: number;
  /** Obliquity relative to the orbital plane normal. */
  axialTiltDeg: number;
  /** Ecliptic longitude toward which the north pole leans (see core/geo.ts axisDirection). */
  axisAzimuthDeg: number;
}

export interface AtmosphereDescriptor {
  pressureBar: number;
  /** Volume fractions, summing to ~1. */
  composition: Partial<Record<Gas, number>>;
  scaleHeightKm: number;
}

export interface RingDescriptor {
  innerRadiusKm: number;
  outerRadiusKm: number;
  /** 0..1 */
  opacity: number;
}

export interface BodyDescriptor {
  id: BodyId;
  name: string;
  kind: 'planet' | 'moon' | 'dwarf';
  /** Parent body id (the star for planets, a planet for moons). */
  parentId: BodyId;
  class: PlanetClass;
  radiusKm: number;
  massEarth: number;
  /** Surface gravity in g (Earth = 1). For giants: at the 1-bar level. */
  gravityG: number;
  orbit: OrbitElements;
  rotation: RotationElements;
  atmosphere: AtmosphereDescriptor | null;
  /** Baseline surface conditions (before any civilization-driven change). */
  surface: {
    meanTempC: number;
    /** 0..1 share of the surface covered by liquid water (or other oceans). */
    waterCoverage: number;
    /** 0..1 share covered by ice. */
    iceCoverage: number;
    /** 0..1 */
    volcanism: number;
    /** 0..1 strength of the magnetosphere (Earth = ~0.6+). */
    magneticField: number;
    /** Surface radiation dose in mSv/year. */
    radiationMSvYr: number;
  };
  /** 0..1 abundance per resource (see ResourceDef catalog; 0.5 ≈ Earth-typical, 1 = exceptional). */
  resources: Partial<Record<ResourceKind, number>>;
  /** Phase 4: climate inputs and interior (see BodyGeophysics). */
  geophysics: BodyGeophysics;
  /**
   * Phase 4: native life on the body at the PRESENT epoch (ground truth; the player sees it only through
   * knowledge). Kept for biomes and the recipe. Phase 5: the time-dependent truth is the body's
   * LifeHistory (stage at any age); this field must agree with it at the modern epoch.
   */
  life: LifeLevel;
  /** Phase 4: what the surface looks like, as physical inputs the renderer turns into a look (see SurfaceRecipe). */
  recipe: SurfaceRecipe;
  rings: RingDescriptor | null;
  /** 'earth' = real Earth map data; 'procedural' = generated from `seed` + physical properties. */
  surfaceSource: 'earth' | 'procedural';
  /** Stable integer seed for procedural generation of this body. */
  seed: number;
  formedAt: Years;
}

export interface SystemDescriptor {
  id: SystemId;
  name: string;
  galaxyId: GalaxyId;
  /** Position inside the galaxy, light-years, galactic centre at origin, disc in the XZ plane. */
  positionLy: [number, number, number];
  star: StarDescriptor;
  /** Planets first (ordered by orbit), each followed by its moons. */
  bodies: BodyDescriptor[];
  /**
   * Phase 4. Where the data comes from: the star from a real catalogue (name, spectral type,
   * distance) or generated; the bodies hand-authored (Sol) or procedural from the universe seed.
   * The UI must label procedural planets as such — they are not real known exoplanets.
   */
  origin: { star: 'catalog' | 'procedural'; bodies: 'authored' | 'procedural' };
}

/* ------------------------------------------------------------------ dynamic visual state (sim → renderer)
 * Derived every frame from simulation state. The renderer must react to all fields it supports.
 */
export interface BodyVisualState {
  /** 0..1 — how much of the planet's vegetation potential is realised (life stage, deforestation). */
  vegetation: number;
  /** Global mean temperature anomaly (°C) relative to the body's baseline — moves ice / snow lines. */
  tempAnomalyC: number;
  /** Sea-level offset in metres relative to baseline. */
  seaLevelM: number;
  /** 0..~1.5 multiplier on cloud cover (1 = baseline for this body). */
  cloudiness: number;
  /** 0..1 — brightness & extent of artificial night lights (electrification × urbanisation). */
  cityLights: number;
  /** 0..1 — pollution haze / smog in the atmosphere. */
  haze: number;
  /** 0..1 — molten / glowing surface (young or heavily bombarded worlds). */
  molten: number;
  /* Phase 5 (optional; absent = 0 / null). For bodies of other systems `sim.observedVisual` fills them as
   * the player observes them (light delay, detections); `cityLights` / `haze` / `vegetation` above then
   * carry the alien civilization's lights, smog and the native biosphere. */
  /** Linear RGB tint of the night lights (absent = the warm sodium/LED tint of human cities). */
  cityLightsTint?: [number, number, number];
  /** 0..1 — density of orbital traffic / stations (sparkle of satellites, orbital rings at 1). */
  orbitalActivity?: number;
  /** Megastructure around the body or its star seen by the player (null / absent = none). */
  megastructure?: 'orbital-ring' | 'statite-swarm' | 'dyson-swarm' | null;
  /** 0..1 — visible ruins of a dead / abandoned civilization (dark scarred patches, dead city grids, no lights). */
  ruins?: number;
  /* Phase 6 (optional; absent = 0): the PLAYER's own presence, from `space` state (sim.bodyVisual / observedVisual). */
  /** Active satellite units in orbit of the body (InfrastructureState count, not individual craft); draw a swarm ~ log scale. */
  satellites?: number;
  /** Active space stations in orbit of the body. */
  stations?: number;
  /** 0..1 — night lights of the player's settlements on the body (log of population; 1 ≈ a 10-million colony). */
  colonyLights?: number;
  /** 0..1 — visible sealed-habitat domes / pressurised structures (0 for open-air colonies). */
  colonyDomes?: number;
}

/* ------------------------------------------------------------------ catalog definitions (data-driven) */

export interface ScenarioDef {
  id: ScenarioId;
  /** Position on the cosmic timeline (ascending = later). */
  order: number;
  name: string;
  tagline: string;
  description: string;
  startAge: Years;
  /** e.g. "Year 2026", "Universe Age: 0 years". */
  startLabel: string;
  /** false ⇒ not playable in this build; the UI must not allow starting it. */
  available: boolean;
  unavailableNote?: string;
}

export interface EraDef {
  id: EraId;
  index: number;
  name: string;
  description: string;
  /** Natural timescale of the era in years. Durations, costs and time controls scale with it. */
  paceYears: number;
}

export type UpgradeCategory = 'population' | 'economy' | 'technology' | 'environment' | 'military' | 'space';

/** Base shape; the sim may extend it with private balancing fields. */
export interface UpgradeDef {
  id: UpgradeId;
  category: UpgradeCategory;
  name: string;
  description: string;
  icon: IconId;
  maxLevel: number;
}

/** A budget policy: a share of public spending whose effects scale with how far it is from its default. */
export interface PolicyDef {
  id: PolicyId;
  name: string;
  description: string;
  icon: IconId;
  /** Share (0..1) at which the policy changes nothing; the four defaults sum to 1. */
  defaultShare: number;
  minShare: number;
  maxShare: number;
}

export type TechDomain = 'science' | 'industry' | 'society' | 'military' | 'space' | 'advanced';

/** A numeric modifier on a simulation stat. `mul` values are fractional (0.1 = +10%). */
export interface EffectDef {
  stat: string;
  op: 'add' | 'mul';
  value: number;
}

export interface TechDef {
  id: TechId;
  name: string;
  description: string;
  domain: TechDomain;
  era: EraId;
  icon: IconId;
  /** Research points required. */
  cost: number;
  requires: TechId[];
  effects: EffectDef[];
  /** Completing this technology moves the civilization into this era. */
  advancesEra?: EraId;
  /** Major discoveries get a cinematic notification. */
  major?: boolean;
  /** One or two sentences shown when discovered. */
  discoveryText?: string;
}

/* ------------------------------------------------------------------ game state */

export interface UpgradeProgress {
  level: number;
  /** Present while the next level is being developed. */
  building: { startedAge: Years; completeAge: Years; cost: number } | null;
}

export interface ResearchState {
  completed: TechId[];
  activeId: TechId | null;
  /** Accumulated points on partially researched technologies. */
  progress: Record<TechId, number>;
  queue: TechId[];
}

/** Values recomputed by the sim every step and cached for the UI/history. Never a source of truth. */
export interface CivDerived {
  gdp: number;                 // ¤ per year
  gdpPerCapita: number;
  income: number;              // net treasury change per year
  upkeep: number;              // ¤ per year spent maintaining upgrades
  researchRate: number;        // research points per year
  energySupplyW: number;
  energyDemandW: number;
  foodSupply: number;          // people that can be fed
  carryingCapacity: number;    // people
  growthRate: number;          // fractional per year, may be negative
  emissions: number;           // pollution index added per year
  developmentIndex: number;    // 0..1 composite of health, education, income
  kardashev: number;           // civilization energy scale
  /** GDP by sector, ¤ per year; the three sum to `gdp`. */
  sectors: { agriculture: number; industry: number; services: number };
  /** 0..1 share of the population that cannot be fed once reserves are exhausted. */
  foodShortage: number;
  /** 0..1 pressure to move: crowding, hunger, climate displacement and the pull of cities. */
  migrationPressure: number;
}

/** A temporary state of a civilization (golden age, dark age…) that applies effects until `untilAge`. */
export interface TimedCondition {
  id: string;
  startedAge: Years;
  untilAge: Years;
}

/**
 * Simulation-private bookkeeping, serialised with the state so that nothing has to be re-derived
 * from the event log. Not part of the UI / renderer contract: read it through SimApi views only.
 */
export interface CivExt {
  /** One-off milestones that have already been announced. */
  marks: string[];
  /** Hysteresis flags of ongoing situations (e.g. "famine"). */
  flags: Record<string, boolean>;
  /** Active timed conditions. */
  conditions: TimedCondition[];
  /** Event id → age before which it cannot occur again. */
  cooldowns: Record<string, Years>;
  /**
   * What the state of the world's nations currently does to the civilization as a whole (trade
   * integration, scientific cooperation, wars) — ordinary effects in the modifier pipeline.
   * Absent while geopolitics changes nothing. Written by the geopolitics step only.
   */
  world?: EffectDef[];
  /**
   * Phase 6: what the civilization's orbital infrastructure and off-world settlements do to it — effects in the
   * modifier pipeline (per active unit / settlement yields), upkeep (¤/yr, part of the budget's upkeep) and income
   * from worked deposits (¤/yr, part of the gross income). Absent while there is none. Written by sim/space only.
   */
  /** upkeep = ¤ / year (infrastructure); upkeepShare = share of GDP / era pace (settlements, Phase 6 review); income = ¤ / year. */
  space?: { effects: EffectDef[]; upkeep: number; upkeepShare?: number; income: number };
  /**
   * Phase 7: what treaties with alien civilizations and active large-scale events do to the civilization (effects in the
   * modifier pipeline, applied like `space`). Absent while there is none. Written by sim/galaxy only.
   */
  galaxy?: EffectDef[];
  /**
   * Phase 8: player treaties and the catch-up bonus (effects in the modifier pipeline, applied like `galaxy`; the sim
   * builder wires it into stats/modifiers.ts). Absent in singleplayer and while there is none. Written by sim/multiplayer only.
   */
  multiplayer?: EffectDef[];
}

export interface CivState {
  id: CivId;
  name: string;
  speciesId: SpeciesId;
  homeBodyId: BodyId;
  foundedAge: Years;
  era: EraId;
  population: number;
  treasury: number;
  upgrades: Record<UpgradeId, UpgradeProgress>;
  research: ResearchState;
  indices: {
    health: number;
    education: number;
    stability: number;
    qualityOfLife: number;
  };
  /** Shares of public spending, 0..1 each, summing to 1. */
  policies: Record<PolicyId, number>;
  society: {
    /** 0..1 share of the population living in cities. */
    urbanisation: number;
    /** 0..1 accumulated grievance; decays slowly once its causes are gone. */
    unrest: number;
  };
  resources: {
    /** Stored food, in years of the population's consumption. */
    foodReserve: number;
    /** 0..1 share of fossil fuel reserves consumed. */
    fossilDepletion: number;
    /** 0..1 share of accessible mineral reserves consumed. */
    mineralDepletion: number;
  };
  environment: {
    /** 0..1+ planetary pollution load. */
    pollution: number;
    /** Atmospheric CO2 in ppm — the carbon stock that drives the climate. */
    co2ppm: number;
    /** °C relative to the pre-industrial baseline; follows the CO2 stock with a lag. */
    climateAnomalyC: number;
    /** Metres relative to the pre-industrial baseline; follows the temperature over centuries. */
    seaLevelM: number;
    /** 0..1 */
    biodiversity: number;
    /** 0..1 share of non-renewable resources consumed (mean of fossil fuels and minerals). */
    resourceDepletion: number;
  };
  ext: CivExt;
  derived: CivDerived;
}

export interface BodyState {
  /** 0 unknown · 1 detected · 2 surveyed · 3 explored. */
  knowledge: 0 | 1 | 2 | 3;
}

export type EventKind =
  | 'era' | 'tech' | 'upgrade' | 'milestone' | 'population' | 'economy'
  | 'environment' | 'disaster' | 'discovery' | 'society' | 'system'
  /** Phase 6: missions, settlements, anomalies, space stages, first contact. */
  | 'space'
  /** Phase 7: galaxy (accessibility, alien diplomacy, alien expansion, large-scale events, colony autonomy). */
  | 'galaxy';

export interface GameEvent {
  id: number;
  age: Years;
  kind: EventKind;
  severity: 'info' | 'notable' | 'major';
  title: string;
  text: string;
  icon: IconId;
  /** Human-readable consequences / unlocks, generated from actual game data. */
  consequences?: string[];
  ref?: {
    civId?: CivId; bodyId?: BodyId; techId?: TechId; upgradeId?: UpgradeId; nationIds?: NationId[]; warId?: number; blocId?: number;
    /** Phase 5 life discoveries. */
    speciesId?: SpeciesId; alienCivId?: AlienCivId; discoveryId?: number;
    /** Phase 6. */
    missionId?: number; settlementId?: number; anomalyId?: AnomalyId; systemId?: SystemId;
    /** Phase 7: a large-scale event (GalacticEventState.id), a diplomatic message (DiplomaticMessage.id), a treaty. */
    galacticEventId?: number; messageId?: number; treatyId?: TreatyId;
    /** Phase 8: a proposal between players (PlayerProposalState.id) and the other player civilization concerned. */
    proposalId?: number; otherCivId?: CivId;
  };
  /** Set on geopolitical events (their `kind` is 'society' or 'economy'); lets the UI filter and group them. See GeoState.news. */
  topic?: GeoTopic;
}

/** Column-oriented time series for statistics. All arrays share the same length. */
export interface HistoryState {
  ages: Years[];
  series: Record<string, number[]>;
}

export interface GameState {
  version: number;
  seed: string;
  scenarioId: ScenarioId;
  /** Master clock: years since the Big Bang. */
  age: Years;
  /** Age at which this game started. */
  startAge: Years;
  /** Deterministic PRNG state. All simulation randomness must go through it. */
  rng: [number, number, number, number];
  nextEventId: number;
  player: {
    civId: CivId | null;
    homeSystemId: SystemId;
    homeBodyId: BodyId | null;
  };
  civs: Record<CivId, CivState>;
  bodies: Record<BodyId, BodyState>;
  /** Chronological event log (bounded; major events are always kept). */
  log: GameEvent[];
  history: HistoryState;
  /** The nations of the home world. null until geopolitics exists (see GeoState / GeoStatusView). */
  geo: GeoState | null;
  /** Phase 5: alien civilizations, the player's life discoveries and the search programme (see "alien life"). */
  life: LifeState;
  /** Phase 6: missions, orbital infrastructure, settlements on other bodies, anomalies, contact (see "space exploration"). */
  space: SpaceState;
  /** Phase 7: galaxy knowledge, alien relations / territory, large-scale events (see "galactic civilizations"). */
  galaxy: GalaxyState;
  /** Phase 8: player slots, inter-player relations / proposals, rules, victory. null in singleplayer (see "multiplayer"). */
  multiplayer: MultiplayerState | null;
  /** Empire mode (the simple game): money, upgrades, XP research, discovered planets, army. Absent in classic games. */
  empire?: EmpireState;
}


/* ------------------------------------------------------------------ geopolitics (Phase 3)
 *
 * The home world is divided into TERRITORIES (fixed map cells: the countries of the Natural Earth
 * map, see sim/data/nations.ts) owned by NATIONS (polities). Nations are sub-polities of the
 * player's civilization: each holds a SHARE of the civilization's population and output, so the
 * nations always add up to the global model exactly, whatever the player's upgrades and policies
 * do to the totals. What a nation makes of its share — wealth, technology, stability, armed
 * strength, friends and enemies — it develops on its own from its geography, endowments and
 * neighbours.
 *
 * Phases
 *  - no GeoState (`state.geo === null`): prehistory. There are no states; geopolitics unlocks when
 *    the civilization founds its first cities.
 *  - 'cultures': games that begin before the modern era. Polities are the regional cultures of
 *    the first cities (one per world region, each owning that region's map cells). They trade,
 *    ally, fight and take territory from each other; modern countries never appear in such a game.
 *  - 'nations': the modern and future scenarios. Polities are the present-day countries from the
 *    catalog (the future scenario extrapolates them).
 *
 * Time. The geopolitics step runs on a fixed grid of ticks (`GeoState.nextTickAge`), so results do
 * not depend on how `advance` is called. Before the industrial era a tick is half an era pace and
 * every polity is stepped on it; from then on a tick is two era paces (four years in 2026) and
 * nations and relations are brought up to date IN ROTATION: pairs in crisis and nations at war,
 * under embargo or receiving investment on every tick, great powers and tense or disputed pairs
 * every few ticks, the quiet long tail rarely — each advanced by the time since it was last seen
 * (`seen`). So the stored state of a quiet nation or pair may be decades old; what the player
 * acts on is always current, and views compute targets and risks from the present state.
 * Wars are fought one campaign per tick.
 *
 * Nations and pairs are referred to by INDEX into `GeoState.nations` inside the state (indices
 * never change) and by NationId in commands, events and views.
 */

/** Catalog nations use their ISO 3166 alpha-3 code ("USA"); regional cultures "culture:<region>". */
export type NationId = string;
/** ISO alpha-3 code of a territory (map cell), e.g. "FRA"; see TerritoryView for the map feature keys. */
export type TerritoryId = string;

export type GovernmentType =
  | 'democracy' | 'hybrid' | 'authoritarian' | 'one-party' | 'monarchy' | 'military' | 'theocracy' | 'transitional'
  // pre-modern forms (cultures phase)
  | 'chiefdoms' | 'city-states' | 'kingdom' | 'empire';

export type GeoPhase = 'cultures' | 'nations';
export type GeoTopic = 'nation' | 'trade' | 'science' | 'alliance' | 'dispute' | 'diplomacy' | 'sanction' | 'war' | 'peace';

export interface NationState {
  id: NationId;
  name: string;
  /** Territories owned (map cells). The first is where the capital stands. */
  cells: TerritoryId[];
  government: GovernmentType;
  /** Share of the civilization's population; the shares of all nations sum to 1. */
  popShare: number;
  /** Share of the civilization's GDP; the shares of all nations sum to 1. */
  gdpShare: number;
  /** Land in km² (changes when territory changes hands). */
  landKm2: number;
  /**
   * How densely the nation was settled at its founding relative to what the quality of its land
   * alone would suggest (irrigation, history). Fixed; populations gravitate toward land quality × this.
   */
  settlement: number;
  /** 0..1 technology level relative to the world's frontier. */
  tech: number;
  /**
   * Accumulated human and physical capital: what the nation's output per person tends to, before its
   * current conditions. Stable, open nations close the gap to the frontier's capital; disorder erodes it.
   */
  capital: number;
  /** 0..1 */
  infrastructure: number;
  /** 0..1 */
  stability: number;
  /** Peacetime military spending as a fraction of GDP (the nation's own habit). */
  milBase: number;
  /** Current military spending as a fraction of GDP. */
  milShare: number;
  /** 0..1 training and readiness of the armed forces. */
  readiness: number;
  /** 0..1 war weariness. */
  exhaustion: number;
  /** 0..1 war damage to the country itself; heals over decades. */
  devastation: number;
  /** 0..1 strength of the sanctions in force against it. */
  sanctions: number;
  /** true while the player's embargo is in force (`geo.sanction`). */
  embargo: boolean;
  /** 0..1 development investment at work (`geo.invest`); fades over years. */
  aid: number;
  /** GeoState.clock when the nation was last brought up to date (nations are advanced in rotation, by the time since then). */
  seen: number;
}

/** Why a pair of nations is tracked. Bit flags. */
export const PAIR_NEIGHBOUR = 1;
export const PAIR_POWERS = 2;
export const PAIR_PARTNERS = 4;

export interface PairState {
  /** Indices into GeoState.nations, a < b. */
  a: number;
  b: number;
  /** PAIR_* flags. */
  kind: number;
  /** -1..1 */
  opinion: number;
  /** 0..1 */
  tension: number;
  trade: boolean;
  science: boolean;
  /** 0..1 severity of a territorial dispute between them; 0 = none. */
  dispute: number;
  /** What is disputed, when it has a name ('' otherwise). */
  disputeName: string;
  /** 0..1 memory of war between them; fades over a generation. */
  grievance: number;
  /** -1..1 standing sympathy or antipathy (history, ideology) — the part of opinion that is not explained by current facts. */
  affinity: number;
  /** 0..1 mediation at work between them; fades. */
  mediation: number;
  /** No new war between them before this age. */
  truceUntil: Years;
  /** GeoState.clock when the pair was last brought up to date (pairs are advanced in rotation, by the time since then). */
  seen: number;
}

export interface BlocState {
  id: number;
  name: string;
  /** 'military' = mutual defence (members join a defender's war); 'economic' = common market. */
  kind: 'military' | 'economic';
  /** Indices into GeoState.nations. */
  members: number[];
  foundedAge: Years;
}

export type WarCause = 'dispute' | 'rivalry' | 'resources' | 'instability';
export type WarOutcomeKind = 'stalemate' | 'concessions' | 'territory' | 'regime-change';
export type WarFactorId =
  | 'technology' | 'economy' | 'population' | 'infrastructure' | 'logistics'
  | 'training' | 'terrain' | 'morale' | 'supply' | 'allies';

export interface WarSideState {
  /** Index of the nation leading this side. */
  leader: number;
  /** Indices of nations fighting alongside it. */
  allies: number[];
  /** People lost so far (soldiers and civilians, all members of the side). */
  casualties: number;
  /** Economic cost so far, in years of the leader's GDP. */
  cost: number;
  /** 0..1 outside support bought by the player (`geo.support`); fades. */
  support: number;
}

/** One campaign (one geopolitics tick of a war). */
export interface BattleRecord {
  age: Years;
  years: number;
  frontBefore: number;
  frontAfter: number;
  /** Net advantage this campaign: > 0 favours the attackers. */
  advantage: number;
  /** The factors that decided it, strongest first, with the side they favoured. */
  decisive: { factor: WarFactorId; side: 'attacker' | 'defender' }[];
  attackerLosses: number;
  defenderLosses: number;
}

export interface WarState {
  id: number;
  name: string;
  cause: WarCause;
  attacker: WarSideState;
  defender: WarSideState;
  startedAge: Years;
  /** -1..1 — how the war stands: +1 = total attacker victory, -1 = total defender victory. */
  front: number;
  /** Campaigns fought. */
  ticks: number;
  /** 0..1 outside mediation at work; fades. */
  mediation: number;
  /** The most recent campaigns (bounded). */
  battles: BattleRecord[];
  /** Present once the war is over. */
  endedAge?: Years;
  outcome?: { kind: WarOutcomeKind; winner: 'attacker' | 'defender' | null; terms: string[] };
}

export interface GeoState {
  phase: GeoPhase;
  /** Geopolitics ticks taken. */
  tick: number;
  /** Equivalent years the tick now pending will cover (see data/geo.ts); campaigns are scaled by it. */
  tickEq: number;
  /** Equivalent years of geopolitics simulated so far. */
  clock: number;
  /** Age of the next tick. `advance` lands on it exactly. */
  nextTickAge: Years;
  foundedAge: Years;
  /** true once every power is in contact with every other (always in 'nations'; in 'cultures' from ocean navigation on). */
  global: boolean;
  /** The nation whose point of view the player has adopted, or null for humanity as a whole. */
  homeId: NationId | null;
  nations: NationState[];
  pairs: PairState[];
  /**
   * Indices (ascending) of the pairs in crisis — tension above the hot threshold or under
   * mediation — which are brought up to date on every tick; the others are visited in rotation.
   */
  hot: number[];
  blocs: BlocState[];
  /** Wars in progress. */
  wars: WarState[];
  /** Finished wars, most recent last (bounded). */
  pastWars: WarState[];
  /**
   * The world's news: the most recent geopolitical events, oldest first (bounded). Every
   * geopolitical event is returned by `advance` and recorded here; only the major ones (great
   * wars, the first states) also enter `GameState.log`, so that the news of two hundred nations
   * does not crowd out the civilization's own record.
   */
  news: GameEvent[];
  nextId: number;
  /** World aggregates as of the last tick. */
  world: {
    /** 0..1 share of the world's potential trade that is covered by agreements. */
    integration: number;
    /** 0..1 share of the world's potential scientific exchange covered by partnerships. */
    science: number;
    /** 0..1 share of world output belonging to nations at war. */
    warShare: number;
    /** Sum over all nations of land quality × settlement (see NationState.settlement), as of the last survey: the yardstick of crowding. */
    landQuality: number;
    /**
     * Output per person at the world's frontier relative to the world mean, as of the last survey:
     * that of the richest nations that together produce 15% of world output. Development and
     * technology levels are measured against it.
     */
    frontier: number;
    /** Capital (see NationState.capital) of those frontier nations, weighted by output: what stable, open nations catch up to. */
    frontierCapital: number;
    /**
     * The world's mean potential output per person (population-weighted capital × conditions), as
     * of the last survey. A nation's potential is measured against it, as its output is measured
     * against the world's mean output.
     */
    meanPotential: number;
    /** Total land of all nations, km². */
    land: number;
    /** The values of `integration` and `science` when geopolitics began: their effects on the civilization are measured from here. */
    baseIntegration: number;
    baseScience: number;
  };
}

/* ---- geopolitics commands. The player acts as the convening power of humanity: every action is
 * paid from the civilization's treasury, needs the nations concerned to be willing, and has a
 * price beyond its cost (see GeoActionView.effects / tradeOffs, generated from the same rules). */
export type GeoCommand =
  /** Adopt a nation's point of view (null = humanity as a whole). Free. Events about the home nation are raised in importance. */
  | { type: 'geo.home'; civId: CivId; nationId: NationId | null }
  /** Broker a trade agreement between two nations. */
  | { type: 'geo.trade'; civId: CivId; a: NationId; b: NationId }
  /** Broker a scientific partnership between two nations. */
  | { type: 'geo.science'; civId: CivId; a: NationId; b: NationId }
  /** End a trade agreement or scientific partnership. */
  | { type: 'geo.end'; civId: CivId; what: 'trade' | 'science'; a: NationId; b: NationId }
  /** Found a new mutual-defence alliance between two nations. */
  | { type: 'geo.alliance.form'; civId: CivId; a: NationId; b: NationId }
  /** Bring a nation into an existing bloc. */
  | { type: 'geo.alliance.join'; civId: CivId; nationId: NationId; blocId: number }
  /** Take a nation out of a bloc. */
  | { type: 'geo.alliance.leave'; civId: CivId; nationId: NationId; blocId: number }
  /** Mediate between two nations: lowers tension, or pushes a war between them toward a negotiated peace. */
  | { type: 'geo.mediate'; civId: CivId; a: NationId; b: NationId }
  /** Sponsor negotiations over a territorial dispute. */
  | { type: 'geo.negotiate'; civId: CivId; a: NationId; b: NationId }
  /** Impose (on = true) or lift a world embargo on a nation. */
  | { type: 'geo.sanction'; civId: CivId; nationId: NationId; on: boolean }
  /** Fund and supply one side of a war. */
  | { type: 'geo.support'; civId: CivId; warId: number; side: 'attacker' | 'defender' }
  /** Invest in a nation's development. */
  | { type: 'geo.invest'; civId: CivId; nationId: NationId };

/* ------------------------------------------------------------------ commands (the ONLY way to mutate state besides `advance`) */

export type Command =
  | { type: 'upgrade.start'; civId: CivId; upgradeId: UpgradeId }
  | { type: 'upgrade.cancel'; civId: CivId; upgradeId: UpgradeId }
  | { type: 'research.select'; civId: CivId; techId: TechId | null }
  /** Replace the research queue. Every entry must be researchable once the entries before it are done. */
  | { type: 'research.queue'; civId: CivId; queue: TechId[] }
  /** Set one budget share; the other policies are rescaled so that the shares still sum to 1. */
  | { type: 'policy.set'; civId: CivId; policy: PolicyId; share: number }
  /** Put every budget share back to its default. */
  | { type: 'policy.reset'; civId: CivId }
  /**
   * Phase 5: point the civilization's targeted search programme at one system (null = back to the
   * all-sky survey). Needs a researched technology that enables it (sim builder; error otherwise).
   * Real effect: technosignature reach toward the target ×LIFE_TARGET_REACH (data/life.ts) and decoding
   * of its signals progresses; other systems keep the plain reach.
   */
  | { type: 'life.observe'; civId: CivId; systemId: SystemId | null }
  | GeoCommand
  | SpaceCommand
  | GalaxyCommand
  | MultiplayerCommand;

export interface CommandResult {
  ok: boolean;
  /** Human-readable reason when ok = false. */
  error?: string;
  /** Phase 8: multiplayer client — sent to the server, the verdict arrives later (ack; applied in a tick). */
  pending?: boolean;
}

/* ------------------------------------------------------------------ view models (sim → UI) */

export interface NewGameOptions {
  scenarioId: ScenarioId;
  seed?: string;
  civName?: string;
  /** 'empire' (default in the menu) = the simple game; 'classic' = the full simulation. */
  mode?: 'empire' | 'classic';
}

export interface ClockView {
  /** Big label, e.g. "Year 2026", "3200 BCE", "Universe Age: 380,000 years". */
  primary: string;
  /** Small label, e.g. "Universe age 13.787 billion years". Empty when redundant. */
  secondary: string;
  eraName: string;
  /** e.g. "1 s = 2 years", "Paused". */
  rateText: string;
}

export interface EffectView {
  stat: string;
  /** e.g. "Research output" */
  label: string;
  /** e.g. "+12%" */
  valueText: string;
  /** true if this change is beneficial to the civilization. */
  good: boolean;
}

export interface UpgradeView {
  def: UpgradeDef;
  level: number;
  /** Highest level reachable right now (era / technology gated). */
  levelCap: number;
  building: { progress: number; remainingYears: number; completeAge: Years } | null;
  /** null when at max level. */
  nextCost: number | null;
  nextDurationYears: number | null;
  affordable: boolean;
  /** true when the next level can be started right now. */
  canStart: boolean;
  /** Why it cannot be started (e.g. "Requires the Industrial Era"), else null. */
  lockedReason: string | null;
  nextBenefits: EffectView[];
  nextConsequences: EffectView[];
  /** Total effect of all levels owned so far. */
  currentEffects: EffectView[];
  /** ¤ per year for the levels currently owned. */
  upkeep: number;
}

export interface TechView {
  def: TechDef;
  status: 'completed' | 'active' | 'available' | 'locked';
  /** 0..1 */
  progress: number;
  /** null when no research is flowing. */
  etaYears: number | null;
  /** Unmet prerequisite ids. */
  missing: TechId[];
  effects: EffectView[];
  /** What completing it unlocks — derived from real data dependencies. */
  unlocks: string[];
  /** 0-based position in the research queue, or null. */
  queuePosition: number | null;
}

/** One term of a sum, e.g. a contribution to the stability target in index points. */
export interface DriverView {
  id: string;
  label: string;
  /** Signed contribution, in the unit of the quantity it explains. */
  value: number;
  /** true when the contribution helps the civilization. */
  good: boolean;
}

export interface PolicyView {
  def: PolicyDef;
  share: number;
  /** What the current share changes relative to the default share (empty at the default). */
  effects: EffectView[];
  /** What `stepShare` more of the budget would change. */
  stepEffects: EffectView[];
  stepShare: number;
}

export interface EconomyView {
  gdp: number;
  gdpPerCapita: number;
  sectors: { id: 'agriculture' | 'industry' | 'services'; label: string; value: number; share: number }[];
  food: {
    /** People that can be fed / people to feed. */
    supply: number;
    demand: number;
    reserveYears: number;
    reserveCapacityYears: number;
    /** Change of the reserve in years of consumption per year. */
    reserveTrend: number;
    shortage: number;
    /** 0..1 harvest multiplier from climate, pollution and the state of the biosphere. */
    harvest: number;
  };
  energy: {
    supplyW: number;
    demandW: number;
    sources: { id: 'fossil' | 'clean' | 'traditional'; label: string; share: number; watts: number }[];
  };
  /** Share of a reserve that must be consumed before scarcity begins to bite. */
  scarcityOnset: number;
  fossil: { depletion: number; ratePerYear: number; scarcity: number; supplyPenalty: number };
  minerals: { depletion: number; ratePerYear: number; scarcity: number; recycling: number; industryPenalty: number };
  /** Treasury flows, ¤ per year. */
  budget: {
    grossIncome: number;
    upkeep: number;
    netIncome: number;
    treasury: number;
  };
  policies: PolicyView[];
}

export interface HazardView {
  id: string;
  name: string;
  icon: IconId;
  /** Expected events per year right now. */
  ratePerYear: number;
  /** Rate at the pre-industrial climate, for comparison. */
  baselineRatePerYear: number;
  /** Expected share of the population lost by a typical event (median magnitude). */
  typicalLoss: number;
}

export interface SocietyView {
  population: number;
  growthRate: number;
  carryingCapacity: number;
  /** People the settlements can house (after land lost to the sea). */
  habitat: number;
  urbanisation: number;
  urbanisationTarget: number;
  urbanPopulation: number;
  indices: CivState['indices'];
  targets: CivState['indices'];
  unrest: number;
  unrestTarget: number;
  /** Unrest from which a revolution becomes possible. */
  revolutionUnrest: number;
  migrationPressure: number;
  stabilityDrivers: DriverView[];
  migrationDrivers: DriverView[];
  unrestDrivers: DriverView[];
  healthDrivers: DriverView[];
  /** Temporary conditions in force, with their effects from data. */
  conditions: { id: string; name: string; description: string; icon: IconId; remainingYears: number; effects: EffectView[] }[];
  hazards: HazardView[];
  /** Chance per year of an epidemic outbreak right now. */
  plagueRatePerYear: number;
}

export interface BodyInfoView {
  descriptor: BodyDescriptor;
  /** Present-day values after simulation effects. */
  current: {
    meanTempC: number;
    seaLevelM: number;
    /** ppm, when the body has a CO2-bearing atmosphere tracked by the sim; else null. */
    co2ppm: number | null;
    population: number;
    civId: CivId | null;
  };
  knowledge: BodyState['knowledge'];
}

/* ------------------------------------------------------------------ geopolitics view models (sim → UI / renderer)
 * All of these are pure queries on GameState, computed on demand (a few tens of microseconds for
 * ~190 map cells) — call them when `app.tick` changes or the selection changes, not per frame.
 */

/** Whether geopolitics exists in this game, and why not when it does not. */
export interface GeoStatusView {
  /** 'locked' = prehistory: there are no states yet. */
  phase: 'locked' | GeoPhase;
  /** One sentence on what the phase means. */
  text: string;
  /** While locked: the technology that brings the first states. */
  unlockTech: { id: TechId; name: string } | null;
  homeId: NationId | null;
  nationCount: number;
  blocCount: number;
  warCount: number;
  agreements: { trade: number; science: number; disputes: number };
  /** See GeoState.world. */
  integration: number;
  science: number;
  warShare: number;
  /** Mean tension over all tracked pairs, 0..1. */
  meanTension: number;
  /** What the state of the world currently does to the civilization (same numbers the simulation applies). */
  worldEffects: EffectView[];
  /** Simulated years between geopolitics ticks right now. */
  tickYears: number;
}

/** A map cell. Match it to a TopoJSON feature by `featureId` (the feature's `id`, e.g. "840") or, when that is null, by `featureName` (the feature's `properties.name`). */
export interface TerritoryView {
  id: TerritoryId;
  featureId: string | null;
  featureName: string;
  name: string;
  /** null = unclaimed (Antarctica). */
  nationId: NationId | null;
  /** true when the 1:110m map has no polygon for it (use the 1:50m map). */
  smallOnly: boolean;
}

export type RelationStatus = 'war' | 'allied' | 'friendly' | 'neutral' | 'tense' | 'hostile';

/** One row of the nation list. */
export interface NationSummaryView {
  id: NationId;
  name: string;
  government: GovernmentType;
  governmentName: string;
  /** Capital city (cultures: the region's leading centre) and its position. */
  capital: { name: string; lat: number; lon: number };
  region: string;
  population: number;
  gdp: number;
  gdpPerCapita: number;
  /** 0..1 relative to the world frontier. */
  tech: number;
  stability: number;
  /** 0..1 share of the world's military capability (spending × technology × readiness). */
  militaryShare: number;
  /** Rank by GDP, 1 = largest. */
  rank: number;
  isMajor: boolean;
  isHome: boolean;
  atWar: boolean;
  blocIds: number[];
  /** Stable 0..1 hue for political maps. */
  hue: number;
}

export interface NationDetailView extends NationSummaryView {
  territories: TerritoryView[];
  landKm2: number;
  /** People per km². */
  density: number;
  populationShare: number;
  gdpShare: number;
  /** Population growth per year right now: the civilization's rate plus this nation's demographic differential. */
  populationGrowth: number;
  /** Fractional change per year of its output per person relative to the world's (convergence toward its potential). */
  outputTrend: number;
  infrastructure: number;
  /** Military spending as a share of GDP, and in ¤ per year. */
  militarySpendingShare: number;
  militarySpending: number;
  readiness: number;
  nuclear: boolean;
  landlocked: boolean;
  exhaustion: number;
  devastation: number;
  sanctions: number;
  embargo: boolean;
  aid: number;
  /** Endowments 0..1 and what is left of the exhaustible ones. */
  resources: { id: 'energy' | 'minerals' | 'arable' | 'water'; label: string; endowment: number; remaining: number }[];
  /** 0..1 terrain roughness (helps the defender). */
  terrain: number;
  environment: { quality: number; pollution: number; climateStress: number };
  /** What moves its output per person: each factor's contribution in percent relative to a neutral nation. */
  economyDrivers: DriverView[];
  /** The terms of its stability target, in index points. */
  stabilityDrivers: DriverView[];
  neighbours: NationId[];
  relations: RelationSummaryView[];
  wars: number[];
  /** Actions on this nation alone. */
  actions: GeoActionView[];
}

export interface RelationSummaryView {
  /** The other nation. */
  id: NationId;
  name: string;
  status: RelationStatus;
  opinion: number;
  tension: number;
  trade: boolean;
  science: boolean;
  allied: boolean;
  dispute: number;
  neighbour: boolean;
}

/** A player action as the UI should offer it. `command` can be passed to `applyCommand` unchanged. */
export interface GeoActionView {
  id: string;
  label: string;
  icon: IconId;
  command: GeoCommand;
  /** ¤ taken from the treasury. */
  cost: number;
  affordable: boolean;
  available: boolean;
  /** Why it is not available (same text `applyCommand` would return), else null. */
  reason: string | null;
  /** What it does, in words generated from the rules. */
  effects: string[];
  /** What it costs beyond money. */
  tradeOffs: string[];
}

export interface RelationView {
  a: NationId;
  b: NationId;
  aName: string;
  bName: string;
  /** false when the two nations have no direct dealings (the simulation does not track the pair); then only `status` and estimates are given and no actions are possible. */
  tracked: boolean;
  status: RelationStatus;
  opinion: number;
  tension: number;
  neighbour: boolean;
  trade: boolean;
  science: boolean;
  allied: boolean;
  sharedBlocs: number[];
  dispute: { severity: number; name: string } | null;
  /** Estimated yearly trade between them in ¤ (gravity model: outputs, distance, agreements, sanctions). */
  tradeVolume: number;
  /** Chance per year that war breaks out, as the simulation computes it now. */
  warRiskPerYear: number;
  truceYears: number;
  warId: number | null;
  /** Terms of the opinion and tension targets. */
  opinionDrivers: DriverView[];
  tensionDrivers: DriverView[];
  actions: GeoActionView[];
}

export interface BlocView {
  id: number;
  name: string;
  kind: 'military' | 'economic';
  members: { id: NationId; name: string }[];
  population: number;
  gdp: number;
  militaryShare: number;
  foundedAge: Years;
}

export interface WarFactorView {
  id: WarFactorId;
  label: string;
  /** What the factor measures on each side, in one phrase. */
  description: string;
  /** Each side's share of the factor, 0..1, summing to 1 (0.5 = even). */
  attacker: number;
  defender: number;
  /** Weight of the factor in the outcome. */
  weight: number;
  /** Signed contribution to the net advantage (> 0 favours the attackers). */
  contribution: number;
}

export interface WarSideView {
  leader: { id: NationId; name: string };
  allies: { id: NationId; name: string }[];
  casualties: number;
  /** Economic cost in ¤ (at today's output) and in years of the leader's GDP. */
  cost: number;
  costGdpYears: number;
  exhaustion: number;
  support: number;
}

export interface BattleView extends BattleRecord {
  /** e.g. "Campaign of Year 2031 to Year 2033". */
  title: string;
  /** A plain, non-graphic account of who gained ground and why. */
  text: string;
}

export interface WarView {
  id: number;
  name: string;
  cause: WarCause;
  causeText: string;
  active: boolean;
  startedAge: Years;
  endedAge: Years | null;
  years: number;
  attacker: WarSideView;
  defender: WarSideView;
  front: number;
  /** "Attackers advancing", "Deadlock"… */
  frontText: string;
  /** The current balance of every factor (for a finished war: at its end). */
  factors: WarFactorView[];
  /** Net advantage, > 0 favours the attackers. */
  advantage: number;
  /** Chance that the next campaign ends in a negotiated peace. */
  peaceChance: number;
  battles: BattleView[];
  outcome: { kind: WarOutcomeKind; label: string; winner: { id: NationId; name: string } | null; terms: string[] } | null;
  /** One paragraph summarising the war so far or as it ended. */
  summary: string;
  actions: GeoActionView[];
}

export type GeoMapMode =
  | 'political' | 'economic' | 'population' | 'resources' | 'technology' | 'military' | 'environment' | 'relations';

export interface GeoMapCell {
  territory: TerritoryView;
  nationName: string | null;
  /** The quantity of the mode for the owning nation; null where there is none (unclaimed land, or 'relations' for the selected nation itself). */
  value: number | null;
  /** `value` placed on the legend's scale, 0..1 (0.5 = neutral on a diverging scale). For 'political': the nation's hue. */
  t: number;
  /** Formatted value for tooltips. */
  text: string;
  /** 'political': bloc name or government; 'relations': RelationStatus. */
  category: string | null;
}

export interface GeoMapView {
  mode: GeoMapMode;
  label: string;
  unit: string;
  /** How `t` was derived from `value`. */
  scale: 'categorical' | 'linear' | 'log' | 'diverging';
  min: number;
  max: number;
  /** The nation relations are shown for (mode 'relations'), else null. */
  selectedId: NationId | null;
  cells: GeoMapCell[];
}

/* ------------------------------------------------------------------ planetary diversity (Phase 4)
 * Static inputs (descriptor parts) first, then catalogs, then knowledge, then views.
 *
 * KNOWLEDGE RULE. Everything the player is shown about a body goes through a view that is gated by
 * the player's KnowledgeLevel of that body. A value that is not known at that level is `null`
 * (type `Known<T>`) — never an estimate, never a default. Things that do not exist are NOT null:
 * an airless body has pressure 0 and an empty composition, a dry one has water 0, no rings = [].
 *
 * Levels (same 0..3 scale as BodyState.knowledge):
 *   0 unknown   — nothing; the body is absent from every list and is not drawn. (A system's star is
 *                 always known: real catalogue stars are visible / catalogued.)
 *   1 detected  — it exists: kind, orbit (semi-major axis, period, eccentricity), insolation, radius.
 *   2 surveyed  — remote characterisation (spectroscopy / space telescopes / flybys): class, mass,
 *                 gravity, atmosphere pressure + composition, albedo, mean / min / max temperature,
 *                 climate view, water & ice coverage, magnetic field, radiation, rotation & tilt.
 *   3 explored  — surface mapped: biomes, resources, hazards, tectonics, volcanism, life,
 *                 biosphere potential; the renderer draws the full surface (recipe).
 * Effective level = max(stored BodyState.knowledge, level derived from observation reach).
 * Observation reach is DERIVED from researched technologies (stats `observeDetectLy`,
 * `observeSurveyLy`, `observeExploreLy`, light-years, op 'add', see ObservationView): a body of
 * another system is at level L when its system lies within the reach for L (the sim builder may
 * also require a minimum size for detection at a distance). Nothing about this is stored, so
 * GameState does not change in Phase 4. Phase 6 (probes, travel) will store survey results in
 * `state.bodies` and they then win through the max().
 */

/** A value that may be unknown to the player: `null` = not known at the current knowledge level. */
export type Known<T> = T | null;

export type KnowledgeLevel = 0 | 1 | 2 | 3;

/** How the interior and surface move. */
export type TectonicRegime =
  | 'none'         // geologically dead (small, cold interior)
  | 'stagnantLid'  // one rigid shell, occasional hot-spot volcanism (Mars, Venus today)
  | 'plate'        // plate tectonics: continents, mountain belts, carbon cycle (Earth)
  | 'episodic'     // long quiet spells broken by global resurfacing
  | 'tidal';       // heat from tidal flexing drives eruptions / cryovolcanism (Io, Europa, Enceladus)

/** Native life (ground truth). Phase 5 adds species; Phase 4 only uses it for biomes and the look. */
export type LifeLevel = 'none' | 'microbial' | 'vegetation';
// Phase 5: LifeLevel stays the coarse present-day classification; the stage scale is LifeStage.

/**
 * Physical inputs of the climate and interior, all baseline (before any civilization).
 * The climate model computes temperatures from these plus the star and the orbit; the
 * hand-authored `surface.meanTempC` must agree with that model within a few kelvin for Sol.
 */
export interface BodyGeophysics {
  /** Bond albedo, 0..1 (Earth 0.31, Venus 0.76, Moon 0.11). */
  bondAlbedo: number;
  /** Mean surface temperature minus equilibrium temperature, K (Earth ≈ 33, Venus ≈ 500, airless 0). */
  greenhouseK: number;
  /**
   * 0..1 how evenly heat is spread from the day side / equator to the night side / poles
   * (thick atmosphere or global ocean ≈ 1, airless ≈ 0). Drives min / max temperatures and zone spread.
   */
  heatTransport: number;
  /** Rotation is synchronous with the orbit (permanent day side). */
  tidallyLocked: boolean;
  tectonics: TectonicRegime;
  /**
   * Total surface water (liquid + ice) as a global equivalent layer, km (Earth ≈ 2.7, Mars ≈ 0.03,
   * ocean worlds 10..500, Europa ≈ 100). 0 = bone dry.
   */
  waterInventoryKm: number;
  /** Seismic activity, 0..1 (Earth ≈ 0.4). Separate from `surface.volcanism`. */
  seismicity: number;
}

/** Visible cloud behaviour. */
export type CloudRegime =
  | 'none'       // no condensate clouds
  | 'sparse'     // occasional thin clouds (Mars)
  | 'cells'      // Earth-like: convective cells, fronts, cyclones
  | 'overcast'   // permanent global deck, surface hidden (Venus)
  | 'banded';    // zonal belts and zones (giants)

/** What the clouds condense from — decides their colour and brightness. */
export type CloudMaterial = 'water' | 'ammonia' | 'methane' | 'sulfuricAcid' | 'silicate' | 'dust';

/** Banding look of giant planets. */
export type BandStyle = 'jovian' | 'saturnine' | 'uranian' | 'neptunian' | 'hot' | 'muted';

/** Surface mineralogy weights (0..1, normalised by the consumer) — the renderer derives rock colours from them. */
export type Mineral =
  | 'basalt'      // dark grey (lunar maria, ocean floors)
  | 'anorthosite' // pale grey (lunar highlands)
  | 'ironOxide'   // rust red / ochre (Mars)
  | 'silicate'    // light tan / granite / sand
  | 'sulfur'      // yellow / orange / white (Io)
  | 'carbon'      // near-black, carbonaceous
  | 'tholin'      // red-brown organics (Titan, Pluto)
  | 'salt'        // white evaporites
  | 'waterIce';   // white / blue-white

/**
 * Procedural surface recipe — physically motivated, serialisable, regenerated from the seed with
 * the descriptor. The renderer (render/planet/look.ts) maps it to bake + shading parameters; the
 * sim never chooses colours. Everything is baseline; BodyVisualState moves ice / vegetation /
 * sea level / haze / molten at runtime.
 */
export interface SurfaceRecipe {
  /** Seed for all noise of this body (normally equal to BodyDescriptor.seed). */
  seed: number;
  /** 'solid' = a solid/liquid surface is visible; 'deck' = only a cloud deck is seen (giants, Venus-like). */
  form: 'solid' | 'deck';
  terrain: {
    /** Continent noise frequency on the unit sphere, ≈1 (one supercontinent) .. 8 (many islands). */
    continentFrequency: number;
    /** Typical continent height above the mean, km (Earth ≈ 4). */
    continentReliefKm: number;
    /** Typical mountain-range height, km (Earth ≈ 5, Mars ≈ 12 incl. volcanoes). */
    mountainReliefKm: number;
    /** 0..1 domain-warp strength: 0 = blobby, 1 = highly irregular coastlines and ranges. */
    roughness: number;
    /** 0..1 impact-crater density (Moon / Mercury ≈ 1, Mars ≈ 0.4, Earth ≈ 0.02). */
    craterDensity: number;
    /** 0..1 how much wind / water / ice has smoothed the relief. */
    erosion: number;
    /** 0..1 share of the surface covered by dark basaltic flood plains (lunar maria). */
    maria: number;
  };
  /**
   * Visible baseline cover, each a 0..1 share of the whole surface; their sum ≤ 1 and the rest
   * is bare ground coloured by `mineralogy`. `ocean` matches `surface.waterCoverage` for water
   * oceans; `ice` matches `surface.iceCoverage`.
   */
  cover: { ocean: number; ice: number; vegetation: number; desert: number; lava: number };
  /** What fills the oceans ('none' when cover.ocean = 0). */
  oceanLiquid: 'none' | 'water' | 'hydrocarbon';
  mineralogy: Partial<Record<Mineral, number>>;
  /**
   * Dominant photosynthetic pigment, 0..1: 0 = green chlorophyll (Sun-like star), 0.5 = yellow-red,
   * 1 = near-black (dim red-dwarf light). Only meaningful when cover.vegetation > 0.
   */
  vegetationPigment: number;
  clouds: { regime: CloudRegime; material: CloudMaterial; /** 0..1 mean cover */ cover: number };
  /** 0..1 photochemical / dust haze optical thickness above the clouds (Titan ≈ 1, Mars dust ≈ 0.3). */
  haze: number;
  /** Giants only (form 'deck' and class gas / ice giant), else null. */
  bands: {
    style: BandStyle;
    /** Number of visible belt/zone pairs per hemisphere (≈2..10). */
    count: number;
    /** 0..1 */ contrast: number;
    /** 0..1 eddies and festoons. */ turbulence: number;
    /** 0..1 frequency of storms / ovals. */ storms: number;
    /** A long-lived giant anticyclone (Great Red Spot / Great Dark Spot). */ greatSpot: boolean;
  } | null;
  /** 0..1 thermal glow of the surface on the night side (molten / > ~700 °C surfaces). */
  glow: number;
}

/* ---- Phase 4 catalogs (data-driven; served by SimApi) ---- */

export interface PlanetClassDef {
  id: PlanetClass;
  /** e.g. "Ocean world". */
  name: string;
  /** One sentence. */
  description: string;
}

export interface ResourceDef {
  id: ResourceKind;
  name: string;
  description: string;
  category: 'mineral' | 'volatile' | 'energy' | 'biological' | 'exotic';
  icon: IconId;
}

export type BiomeId =
  | 'ocean' | 'shallowSea' | 'iceSheet' | 'tundra' | 'borealForest' | 'temperateForest' | 'grassland'
  | 'savanna' | 'rainforest' | 'wetland' | 'hotDesert' | 'coldDesert' | 'alpine' | 'barrenRock'
  | 'regolith' | 'lavaField' | 'sulfurPlains' | 'saltFlat' | 'hydrocarbonSea' | 'cloudDeck' | 'microbialMats';

export interface BiomeDef {
  id: BiomeId;
  name: string;
  description: string;
  /** Requires native life (`life !== 'none'`) — never present on lifeless worlds. */
  living: boolean;
}

/** Environmental (planetary) hazards — not the civilization disasters of HazardView. */
export type EnvHazardId =
  | 'vacuum' | 'crushingPressure' | 'toxicAir' | 'extremeHeat' | 'extremeCold' | 'radiation'
  | 'stellarFlares' | 'volcanism' | 'quakes' | 'storms' | 'dustStorms' | 'acidRain' | 'impacts' | 'tidalStress';

export interface EnvHazardDef {
  id: EnvHazardId;
  name: string;
  description: string;
  icon: IconId;
}

/* ---- species environmental profile (Phase 5 species reuse it) ---- */

/** Comfortable band (no penalty) and survivable limits (full penalty at or beyond). lo ≤ ideal ≤ hi. */
export interface Tolerance {
  ideal: [number, number];
  limit: [number, number];
}

/**
 * What a species' biology needs. Humans are derived from Earth (`sim.speciesProfile`).
 * Ranges are for a body's present conditions, not for sealed habitats.
 */
export interface SpeciesProfile {
  id: SpeciesId;
  name: string;
  /** Home body the profile was derived from (null for synthetic profiles). */
  homeBodyId: BodyId | null;
  /** Mean surface temperature, °C. */
  temperatureC: Tolerance;
  /** Surface gravity, g. */
  gravityG: Tolerance;
  /** Total surface pressure, bar. */
  pressureBar: Tolerance;
  /** Gas the species breathes (null = needs none), with its partial-pressure tolerance in bar. */
  breathes: { gas: Gas; partialPressureBar: Tolerance } | null;
  /** Maximum tolerable partial pressure per harmful gas, bar (e.g. humans: CO2 0.005, SO2 1e-6). */
  toxicGases: Partial<Record<Gas, number>>;
  /** Annual surface dose, mSv/yr. */
  radiationMSvYr: Tolerance;
  /** Liquid-water surface coverage 0..1 needed for an open-air population. */
  waterCoverage: Tolerance;
  /** Resource kinds the species' economy depends on (feeds the resources factor). */
  needs: ResourceKind[];
  /** Biochemistry family; biological compatibility compares it with the native life. */
  biochemistry: 'carbon-water' | 'carbon-ammonia' | 'silicon' | 'other';
}

/* ---- knowledge & observation views ---- */

export interface KnowledgeView {
  level: KnowledgeLevel;
  /** "Unknown" | "Detected" | "Surveyed" | "Explored". */
  label: string;
  /** Where the level comes from. */
  source: 'home' | 'stored' | 'observation' | 'none';
  /** What is known at this level, one short phrase each (from the knowledge table, not hand-written per body). */
  known: string[];
  /** The next level and the technologies that would reach it for this body; null at 3 or when nothing can. */
  next: { level: KnowledgeLevel; label: string; techIds: TechId[]; text: string } | null;
}

/** The player's observation reach, from researched technologies (effects on the observe* stats). */
export interface ObservationView {
  /** Light-years within which other systems' bodies are detected / surveyed / explored (0 = none). */
  detectLy: number;
  surveyLy: number;
  exploreLy: number;
  /** Researched technologies that contribute, with what each adds. */
  sources: { techId: TechId; name: string; detectLy: number; surveyLy: number; exploreLy: number }[];
}

/* ---- system views ---- */

/** One body in a system list — only bodies with knowledge ≥ 1 appear. */
export interface SystemBodySummary {
  id: BodyId;
  name: string;
  kind: BodyDescriptor['kind'];
  parentId: BodyId;
  knowledge: KnowledgeLevel;
  class: Known<PlanetClass>;
  radiusKm: Known<number>;
  /** Semi-major axis around the star (for moons: of the parent planet), AU. */
  orbitAu: Known<number>;
  /** Suitability score for the player's species, 0..100 (null when not enough is known); the best case while partly known. */
  suitability: Known<number>;
  /** Worst case of the score (equal to `suitability` when every factor is known). */
  suitabilityMin: Known<number>;
}

export interface StarSystemView {
  id: SystemId;
  name: string;
  isHome: boolean;
  origin: SystemDescriptor['origin'];
  /** Star facts are always known (catalogue values or generated for procedural stars). */
  star: {
    id: BodyId;
    name: string;
    spectralClass: string;
    temperatureK: number;
    luminositySolar: number;
    massSolar: number;
    radiusKm: number;
    /** Linear RGB 0..1. */
    color: [number, number, number];
    ageYears: Years;
  };
  distanceLy: number;
  /** Conservative liquid-water habitable zone, AU [inner, outer] (from luminosity). */
  habitableZoneAu: [number, number];
  /** Best knowledge of any body in the system (0 = only the star is known). */
  knowledge: KnowledgeView;
  /** Known bodies in descriptor order (planets by orbit, each followed by its moons). */
  bodies: SystemBodySummary[];
}

/* ---- body condition views (all gated by knowledge; see KNOWLEDGE RULE) ---- */

export interface BodyConditionsView {
  bodyId: BodyId;
  systemId: SystemId;
  name: string;
  kind: BodyDescriptor['kind'];
  knowledge: KnowledgeView;
  /** Level 2+. */
  class: Known<PlanetClass>;
  /** Display name of the class, or "Unclassified world" while unknown. */
  classLabel: string;
  /* level 1 */
  radiusKm: Known<number>;
  orbitAu: Known<number>;
  orbitalPeriodDays: Known<number>;
  eccentricity: Known<number>;
  /** Stellar flux at the body relative to Earth's (1 = 1361 W/m²). */
  insolation: Known<number>;
  /* level 2 */
  massEarth: Known<number>;
  gravityG: Known<number>;
  /** Solar day (noon to noon), hours; negative = retrograde; equals the orbital period × 24 when tidally locked. */
  dayLengthHours: Known<number>;
  axialTiltDeg: Known<number>;
  tidallyLocked: Known<boolean>;
  /** Total surface pressure, bar (0 for airless). Giants have no surface: the descriptor's deep value (1000) is reported. */
  surfacePressureBar: Known<number>;
  /** Volume fractions, largest first ([] for airless). */
  atmosphere: Known<{ gas: Gas; fraction: number; partialPressureBar: number }[]>;
  bondAlbedo: Known<number>;
  /** Present mean surface temperature, °C (home world: includes the simulated climate anomaly). */
  meanTempC: Known<number>;
  waterCoverage: Known<number>;
  iceCoverage: Known<number>;
  /** 0..1 */
  magneticField: Known<number>;
  radiationMSvYr: Known<number>;
  /* level 3 */
  tectonics: Known<TectonicRegime>;
  /** 0..1 */
  volcanism: Known<number>;
  waterInventoryKm: Known<number>;
  life: Known<LifeLevel>;
  /**
   * 0..1 how favourable the conditions are for ANY carbon-water biosphere (liquid water, energy,
   * temperature, shielding, chemistry) — independent of any species. Phase 5 hook.
   */
  biospherePotential: Known<number>;
}

export interface ClimateZoneView {
  /** e.g. "North polar", "Tropical", or for tidally locked worlds "Day side", "Terminator", "Night side". */
  name: string;
  /**
   * 'latitude': fromDeg/toDeg are latitudes (north positive), listed north → south.
   * 'stellar': angular distance from the substellar point, 0 → 180 (tidally locked bodies).
   */
  axis: 'latitude' | 'stellar';
  fromDeg: number;
  toDeg: number;
  /** Share of the surface, 0..1 (zones sum to 1). */
  share: number;
  meanTempC: number;
  minTempC: number;
  maxTempC: number;
  /** 0..1 (0 = no precipitation, 1 = very wet). 0 for airless bodies. */
  moisture: number;
  /** Liquid water is stable at the surface for part of the year. */
  liquidWater: boolean;
}

/** Climate of a body. Requires knowledge ≥ 2 (sim returns null otherwise). */
export interface ClimateView {
  bodyId: BodyId;
  /** Blackbody equilibrium temperature from insolation and Bond albedo, K. */
  equilibriumTempK: number;
  greenhouseK: number;
  /** Present global mean / coldest / hottest surface temperatures, °C (home world: with the simulated anomaly). */
  meanTempC: number;
  minTempC: number;
  maxTempC: number;
  /** Typical day-night swing / summer-winter swing at mid-latitudes, K. */
  diurnalRangeK: number;
  seasonalRangeK: number;
  /** One phrase, generated from the numbers, e.g. "Temperate, wet" / "Runaway greenhouse" / "Frozen". */
  regime: string;
  zones: ClimateZoneView[];
  weather: {
    /** 0..1 mean cloud cover. */
    cloudCover: number;
    /** Global mean precipitation, mm per year (0 when no volatile cycle). */
    precipitationMmYr: number;
    /** Typical surface wind, m/s. */
    windMs: number;
    /** 0..1 frequency / violence of storms. */
    storminess: number;
    /** One sentence generated from the numbers. */
    summary: string;
  };
}

/** Biome breakdown. Requires knowledge 3 (sim returns null otherwise). Fractions sum to 1. */
export interface BiomeView {
  bodyId: BodyId;
  biomes: { id: BiomeId; name: string; fraction: number; living: boolean }[];
}

/** One resource deposit of a body. The list requires knowledge 3 (null otherwise). */
export interface ResourceAbundanceView {
  id: ResourceKind;
  name: string;
  category: ResourceDef['category'];
  /** 0..1 as in BodyDescriptor.resources. */
  abundance: number;
  /** 'trace' < 0.15 ≤ 'poor' < 0.35 ≤ 'moderate' < 0.6 ≤ 'rich' < 0.85 ≤ 'exceptional'. */
  grade: 'trace' | 'poor' | 'moderate' | 'rich' | 'exceptional';
}

/** One environmental hazard of a body. The list requires knowledge ≥ 2 (only hazards detectable remotely at 2; all at 3). */
export interface EnvHazardView {
  id: EnvHazardId;
  name: string;
  icon: IconId;
  /** 0..1 */
  severity: number;
  /** Generated from the numbers, e.g. "Surface dose 240 mSv/yr — 100× Earth". */
  text: string;
}

/* ---- suitability ---- */

export type SuitabilityFactorId =
  | 'temperature' | 'atmosphere' | 'pressure' | 'gravity' | 'radiation' | 'water' | 'resources' | 'hazards' | 'biology';

/**
 * Adaptation stats (EffectDef `stat`, op 'add'): the fraction (0..1, summed, capped at 1) of a
 * factor's penalty that the civilization's researched technologies remove. The sim builder adds
 * them to the stat registry and the adaptation technologies to the tech catalog.
 */
export type AdaptationStat =
  | 'adaptCold' | 'adaptHeat' | 'adaptAtmosphere' | 'adaptPressure' | 'adaptHighGravity' | 'adaptLowGravity'
  | 'adaptRadiation' | 'adaptWater' | 'adaptResources' | 'adaptHazards' | 'adaptBiology';

export interface SuitabilityFactorView {
  id: SuitabilityFactorId;
  name: string;
  /** The body's value in the factor's unit (null = not known: the factor then has penalty 0 and known = false). */
  value: Known<number>;
  unit: string;
  /** Formatted value, or "Unknown". */
  valueText: string;
  /** The species' comfortable band, formatted, e.g. "5 – 25 °C". */
  idealText: string;
  known: boolean;
  /** Points lost before adaptation, 0..maxPenalty. */
  rawPenalty: number;
  /** Points lost after the civilization's adaptations, 0..rawPenalty. */
  penalty: number;
  /** Largest penalty this factor can impose (100 = can make the world uninhabitable alone). */
  maxPenalty: number;
  severity: 'none' | 'minor' | 'major' | 'severe' | 'lethal';
  /** Generated from the numbers, e.g. "−63 °C mean; humans are comfortable at 5 – 25 °C". */
  explanation: string;
  /** Technologies whose AdaptationStat effects reduce this factor; `reduction` = penalty points removed (or that would be). */
  mitigatedBy: { techId: TechId; name: string; researched: boolean; reduction: number }[];
}

/**
 * How well a body suits a species. score = clamp(100 − Σ factor.penalty, 0, 100);
 * baseScore is the same without adaptations. Unknown factors contribute 0 and lower `confidence`.
 */
export interface SuitabilityView {
  bodyId: BodyId;
  speciesId: SpeciesId;
  speciesName: string;
  /** null while knowledge < 2 (nothing meaningful is known). */
  score: Known<number>;
  baseScore: Known<number>;
  /**
   * Worst case: `score` with every unknown factor at its maximum penalty. Equals `score` when the
   * confidence is 'full'; with 'partial' the true score lies in [minScore, score].
   */
  minScore: Known<number>;
  /** Grade from the score, capped by the settlement (sealed habitats ≤ Marginal; impossible = Uninhabitable). 'Ideal' ≥ 85 > 'Good' ≥ 65 > 'Marginal' ≥ 40 > 'Hostile' ≥ 15 > 'Uninhabitable'; 'Unknown' when score is null. */
  grade: 'Ideal' | 'Good' | 'Marginal' | 'Hostile' | 'Uninhabitable' | 'Unknown';
  /** One sentence generated from the factors, e.g. "Too cold and the air is unbreathable; sealed habitats needed." */
  summary: string;
  /** How people could live there now. null when unknown. */
  settlement: Known<'open-air' | 'protective-gear' | 'sealed-habitats' | 'impossible'>;
  /** 'full' = every factor known; 'partial' = some unknown; 'none' = score is null. */
  confidence: 'full' | 'partial' | 'none';
  factors: SuitabilityFactorView[];
  /** Unresearched technologies that would raise the score, largest gain first. */
  improvements: { techId: TechId; name: string; gain: number; factorIds: SuitabilityFactorId[] }[];
}

/** Options of `sim.suitabilityView`. */
export interface SuitabilityOptions {
  /** Species profile to rate for (default: the player civilization's species, i.e. humans from Earth). */
  profile?: SpeciesProfile;
  /** Civilization whose adaptations and knowledge apply (default: the player civ; null = none, knowledge of the player). */
  civId?: CivId | null;
}

/* ------------------------------------------------------------------ alien life (Phase 5)
 *
 * GROUND TRUTH vs OBSERVATION. Every body with biosphere potential has a deterministic LIFE HISTORY,
 * a pure function of (universe seed, body) and the universe age: when life arose (or never), when each
 * later stage is reached, when the biosphere ends. Nothing about pre-intelligent evolution is stored.
 * Once a body reaches stage 5 ('intelligent') its species becomes an ALIEN CIVILIZATION simulated by a
 * light aggregate model; that state changes over time and is stored (`GameState.life.civs`).
 * Earth is not part of this: humanity is the player civilization (`state.civs`), unchanged.
 *
 * The player never reads ground truth. Every Phase 5 view is OBSERVED:
 *  - light delay: a body `d` light-years away is seen as it was `d` years ago (observed age =
 *    state.age − d). A civilization that became industrial 3 years ago at 4.4 ly still looks pre-industrial;
 *  - detection: biosignatures need knowledge ≥ `SignatureDef.minKnowledge` of the body (spectroscopy);
 *    technosignatures need the observing reach stat (`SignatureDef.reachStat`, from researched technologies);
 *  - unknown ⇒ `null` (Known<T>), never invented. Absent life on an explored body is 'none', not null.
 * Discoveries are recorded once (`LifeState.discoveries`) and announced with one 'major' GameEvent
 * (kind 'discovery', ref.bodyId / ref.speciesId / ref.alienCivId).
 *
 * Scope. Simulated alien civilizations exist only in the systems the game offers (`sim.systemViews`:
 * home + nearby catalogue systems). The thousands of further generated systems (`gx-<n>`) are used only
 * statistically (`sim.lifeStats`). Phase 6 (probes, travel, contact in person) and Phase 7 (diplomacy,
 * trade, war between civilizations) build on `AlienCivState` / `SpeciesView.insight`; none of it exists now.
 */

/** Alien civilization id: `alien:<homeBodyId>`. */
export type AlienCivId = string;

/**
 * Stage of life on a body. The progression stages carry their index on the 1..9 scale of the design
 * (LifeStageDef.index); 'none' is 0. The post-civilization states follow stage ≥ 6:
 *   collapsed — the civilization fell apart; survivors live on at a lower level and may recover;
 *   extinct   — the intelligent species died out; the biosphere may continue; ruins remain;
 *   abandoned — the species left its home world (emigrated); ruins remain, the species lives elsewhere.
 */
export type LifeStage =
  | 'none'
  | 'primitive'      // 1 primitive organic organisms (prebiotic chemistry → first cells)
  | 'aquatic'        // 2 simple aquatic life (microbial mats, single cells in oceans / ice / crust)
  | 'complex'        // 3 complex (multicellular) organisms
  | 'land'           // 4 land-based life (or the equivalent colonisation of a new domain)
  | 'intelligent'    // 5 an intelligent species (tool users, no settled civilization yet)
  | 'early-civ'      // 6 primitive civilizations (settlements, agriculture, writing)
  | 'industrial'     // 7 industrial civilization (fossil / chemical energy, radio)
  | 'advanced'       // 8 advanced (post-industrial, orbital industry)
  | 'spacefaring'    // 9 spacefaring (settles its own system, megastructures possible)
  | 'collapsed' | 'extinct' | 'abandoned';

/** The stages a living civilization can be in (5..9). */
export type CivStage = 'intelligent' | 'early-civ' | 'industrial' | 'advanced' | 'spacefaring';

/** Catalog entry of a stage (`sim.lifeStages`, data/life.ts). */
export interface LifeStageDef {
  id: LifeStage;
  /** 0..9 for 'none' and the progression stages; null for the post-civilization states. */
  index: number | null;
  name: string;
  /** One sentence, player-facing. */
  description: string;
  icon: IconId;
}

/** Where life lives. */
export type BiosphereDomain = 'aquatic' | 'land' | 'subsurface' | 'ice-shell' | 'aerial';

/** Chemistry of a biosphere (the same family as SpeciesProfile.biochemistry). */
export type Biochemistry = SpeciesProfile['biochemistry'];

/**
 * Ground-truth life history of one body (pure function of seed, body and age; NOT stored; internal
 * to src/sim — views expose only what is observed). Ages are years since the Big Bang.
 */
export interface LifeHistory {
  bodyId: BodyId;
  /** When life arose; null = never (the body stays lifeless forever). */
  abiogenesisAt: Years | null;
  /** First age each progression stage 1..9 is (or would be) reached; a stage never reached is absent. Stages ≥ 6 come from the civ model once it exists. */
  stageAt: Partial<Record<LifeStage, Years>>;
  /** When the biosphere ends (star evolution, runaway greenhouse, sterilisation); null = not within the simulated future. */
  endsAt: Years | null;
  /** Stage at the queried age (for ≥ 5 the stored AlienCivState wins when one exists). */
  stage: LifeStage;
}

/**
 * Ecosystem summary of a body at a given age (pure: seed + body + age). Quantities describe the
 * biosphere as it is at that age (they grow with the stage).
 */
export interface BiosphereDescriptor {
  bodyId: BodyId;
  biochemistry: Biochemistry;
  /** Share of the biomass per domain (sums to 1), largest first. Empty when there is no life. */
  domains: { domain: BiosphereDomain; share: number }[];
  /** Total biomass relative to Earth's present biosphere (Earth today = 1). */
  biomassEarth: number;
  /** 0..1: 0 = microbial films only … 1 = Earth-like complex food webs. */
  complexity: number;
  /** 0..1 species richness relative to present Earth. */
  diversity: number;
  /** Life harvests starlight (drives O2 and the red edge). */
  photosynthesis: boolean;
  /** Life has changed the atmosphere (O2/CH4 disequilibrium, or another chemical imbalance). */
  atmosphereModified: boolean;
  /** One sentence generated from the fields above. */
  summary: string;
}

export type BodyPlan =
  | 'bilateral-biped' | 'bilateral-quadruped' | 'hexapod' | 'radial' | 'cephalopod'
  | 'serpentine' | 'colonial' | 'floater' | 'sessile-network';
/** Where the species lives on its home world. */
export type SpeciesHabitat = 'land' | 'amphibious' | 'underwater' | 'ice-shell' | 'subsurface' | 'aerial';
/** Environmental extremes the species is adapted to (derived from its home world). */
export type SpeciesExtreme = 'cold' | 'heat' | 'high-gravity' | 'low-gravity' | 'high-pressure' | 'radiation' | 'exotic-atmosphere' | 'darkness';
export type Reproduction = 'live-birth' | 'eggs' | 'budding' | 'spores' | 'hive-brood';
export type SocialStructure = 'solitary' | 'family-bands' | 'tribal' | 'hierarchical' | 'egalitarian' | 'hive' | 'collective-mind';
export type CommunicationMode = 'sound' | 'light' | 'colour' | 'chemical' | 'electric' | 'gesture' | 'vibration';

/**
 * Parameters a UI can turn into a procedural portrait (all deterministic from the species seed).
 * No colours other than `hue`/`saturation`/`lightness` (HSL, the skin / shell base colour).
 */
export interface SpeciesPortrait {
  seed: number;
  symmetry: 'bilateral' | 'radial' | 'none';
  /** Body segments along the main axis, 1..8. */
  segments: number;
  /** Locomotion limbs (0 = none: fins, jets, floating). */
  limbs: number;
  /** Manipulators (hands, tentacles, mandibles). */
  manipulators: number;
  /** Eyes / light organs (0 = none: blind species in darkness). */
  eyes: number;
  covering: 'skin' | 'scales' | 'fur' | 'feathers' | 'shell' | 'gel' | 'crystal';
  pattern: 'plain' | 'striped' | 'spotted' | 'mottled' | 'bioluminescent';
  /** 0..360 degrees, 0..1, 0..1. */
  hue: number;
  saturation: number;
  lightness: number;
  /** 0..1 squat … elongated. */
  elongation: number;
  /** 0..1 relative head / sensory cluster size. */
  headSize: number;
}

/**
 * An intelligent species (ground truth; pure from seed + home body, not stored). Id `species:<homeBodyId>`.
 * Scales marked "human = 1" compare with Homo sapiens.
 */
export interface SpeciesDescriptor {
  id: SpeciesId;
  /** The species' own name, procedural (players learn it only by decoding signals: SpeciesView.name). */
  name: string;
  homeBodyId: BodyId;
  homeSystemId: SystemId;
  biochemistry: Biochemistry;
  habitat: SpeciesHabitat;
  extremes: SpeciesExtreme[];
  bodyPlan: BodyPlan;
  /** Typical adult mass, kg, and height / length, m. */
  massKg: number;
  sizeM: number;
  /** Problem-solving capacity, human = 1. */
  intelligence: number;
  /** Natural lifespan and generation time, years. */
  lifespanYears: number;
  generationYears: number;
  reproduction: Reproduction;
  /** Offspring per breeding adult per generation. */
  offspring: number;
  social: SocialStructure;
  communication: CommunicationMode;
  /** 0..1 tolerance of environmental change (feeds collapse / recovery risks). */
  adaptability: number;
  /** 0..1 aptitude for technology (feeds the civ model's progress rate; humans ≈ 0.7). */
  techPotential: number;
  /** 0..1 behavioural traits the civ model reads. */
  temperament: { aggression: number; curiosity: number; cooperation: number };
  /** Environmental needs derived from the home world: `sim.suitabilityView(state, body, { profile })` works for them. */
  profile: SpeciesProfile;
  portrait: SpeciesPortrait;
}

/** What an alien civilization is doing (the model's present condition). */
export type AlienCivStatus = 'rising' | 'stable' | 'declining' | 'collapsed' | 'recovering' | 'extinct' | 'emigrated';

export type AlienMilestoneKind =
  | 'stage'          // reached a new stage (`stage` set)
  | 'settlement'     // settled another body of its system (`bodyId` set)
  | 'megastructure'  // began an orbital megastructure
  | 'beacon'         // began transmitting a deliberate beacon
  | 'collapse' | 'recovery' | 'extinction' | 'emigration';

export interface AlienMilestone {
  /** When it happened at the civilization (years since the Big Bang) — NOT when the player could see it. */
  age: Years;
  kind: AlienMilestoneKind;
  stage?: LifeStage;
  bodyId?: BodyId;
}

/** Past sample of a civilization, kept so light-delayed observation can show it as it was. */
export interface AlienCivSample {
  age: Years;
  population: number;
  stage: LifeStage;
  progress: number;
  energyW: number;
  stability: number;
  /** Condition at that age (views read it, never the present `AlienCivState.status`). */
  status: AlienCivStatus;
  /** Bodies settled then: the first `settled` of the civilization's settlement order (always a prefix). */
  settled: number;
}

/**
 * Stored state of an alien civilization (serialisable). Created when its species reaches stage 5
 * (or at game start for civilizations older than the start, including dead ones that left ruins).
 * Advanced by the aggregate model inside `sim.advance` at every era pace (dt-robust, cheap).
 */
export interface AlienCivState {
  id: AlienCivId;
  speciesId: SpeciesId;
  homeBodyId: BodyId;
  systemId: SystemId;
  /** Age the species became intelligent (stage 5). */
  emergedAt: Years;
  /** Present stage: a CivStage while alive, else 'collapsed' | 'extinct' | 'abandoned'. */
  stage: LifeStage;
  /** 0..1 progress toward the next stage. */
  progress: number;
  /** Individuals (all bodies). 0 once extinct / emigrated. */
  population: number;
  /** Power harnessed, watts. */
  energyW: number;
  /** 0..1 cohesion; low values raise collapse risk. */
  stability: number;
  status: AlienCivStatus;
  /** Bodies of its own system it lives on, home first. */
  settledBodyIds: BodyId[];
  milestones: AlienMilestone[];
  /**
   * Samples of the recent past, oldest first, at least far enough back to cover the light-travel time
   * to the player's home system (plus margin); thinned beyond that. Bounded.
   */
  trail: AlienCivSample[];
  /** Model bookkeeping: age up to which this civilization has been stepped. */
  steppedTo: Years;
}

/* ---- detection ---- */

export type BiosignatureKind = 'disequilibrium' | 'red-edge';
export type TechnosignatureKind = 'radio-leakage' | 'city-lights' | 'industrial-pollutants' | 'megastructure' | 'beacon' | 'settlements' | 'ruins';
export type SignatureKind = BiosignatureKind | TechnosignatureKind;

/**
 * Reach stats for technosignatures (light-years, op 'add'), from researched technologies. The sim builder
 * adds them to the stat registry (StatId) and the detection technologies (SETI, radio astronomy,
 * interferometry …) to the tech catalog, as with AdaptationStat.
 *   detectRadioLy   radio leakage and beacons     detectOpticalLy  city lights (direct imaging)
 *   detectSpectraLy industrial pollutants (transit / emission spectroscopy)
 *   detectInfraredLy megastructures (waste heat, stellar dimming)
 */
export type SignatureStat = 'detectRadioLy' | 'detectOpticalLy' | 'detectSpectraLy' | 'detectInfraredLy';

/** Catalog entry of a signature (`sim.signatureDefs`, data/life.ts). */
export interface SignatureDef {
  id: SignatureKind;
  category: 'biosignature' | 'technosignature';
  name: string;
  description: string;
  /** Least knowledge of the body needed (biosignatures: 2 = spectroscopy; ruins: 3 = mapped surface). null = none. */
  minKnowledge: KnowledgeLevel | null;
  /** Reach stat that must cover the distance (null = only the knowledge requirement). */
  reachStat: SignatureStat | null;
  /** Multiplier on the reach (a deliberate beacon is far brighter than leakage). */
  reachScale: number;
}

/** A detection the player has made (stored; never removed). */
export interface LifeDiscovery {
  id: number;
  category: 'biosignature' | 'technosignature';
  kind: SignatureKind;
  bodyId: BodyId;
  systemId: SystemId;
  /** Set for technosignatures (and biosignatures of a body with a known civilization). */
  civId: AlienCivId | null;
  speciesId: SpeciesId | null;
  /** Game age at which the player detected it. */
  age: Years;
  /** Age at which the detected light / signal left the body (age − light delay). */
  emittedAge: Years;
  /** Technology that gave the decisive reach (null: knowledge level alone). */
  techId: TechId | null;
}

/** Phase 5 stored state (`GameState.life`). */
export interface LifeState {
  /** Every alien civilization that exists or has existed in the offered systems, by id. */
  civs: Record<AlienCivId, AlienCivState>;
  /** Oldest first. */
  discoveries: LifeDiscovery[];
  nextDiscoveryId: number;
  /** Fixed tick grid of the civ model / detection checks (results independent of how advance is called). */
  nextTickAge: Years;
  /** The player's targeted search programme (command 'life.observe'); null = all-sky survey only. */
  programme: { systemId: SystemId; since: Years } | null;
  /** Civilizations whose signals the player has decoded, with the age of decoding (SpeciesView.insight 'decoded'). */
  decoded: Record<AlienCivId, Years>;
  /** Random stream of the alien civilizations (seeded from the game; independent of state.rng so ticks never reorder other systems' draws). */
  rng: [number, number, number, number];
}

/* ---- Phase 5 views (observed; see the block comment above) ---- */

/** A signature as the player has detected it. */
export interface SignatureView {
  kind: SignatureKind;
  category: 'biosignature' | 'technosignature';
  name: string;
  /** Game age of the detection, and of the emission seen. */
  detectedAt: Years;
  emittedAge: Years;
}

/** Life on one body, as the player can know it. */
export interface LifeView {
  bodyId: BodyId;
  knowledge: KnowledgeLevel;
  distanceLy: number;
  /** Years the light takes to reach the home system (= distanceLy; 0 at home). */
  lightDelayYears: number;
  /** The epoch the player sees: state.age − lightDelayYears. */
  observedAge: Years;
  /**
   * Stage as observed. null = unknown (not enough knowledge / no detection). 'none' only when the
   * player can tell there is no life (e.g. explored and sterile). A biosignature alone reveals at least
   * stage 2; technosignatures reveal the civilization's stage.
   */
  stage: Known<LifeStage>;
  stageIndex: Known<number>;
  stageName: Known<string>;
  /** True when `stage` is only a lower bound (inferred from biosignatures): the life there is at least that far along. */
  stageIsMinimum: boolean;
  /** Ecosystem summary as observed; null until the biosphere is characterised (sim builder decides the level, ≥ 2). */
  biosphere: Known<BiosphereDescriptor>;
  /** Detected signatures (empty = none detected; not proof of absence). */
  signatures: SignatureView[];
  /** Discovered intelligent species of this body and its discovered civilization. */
  speciesIds: SpeciesId[];
  civId: AlienCivId | null;
  /** Ruins seen (abandoned / extinct civilization). false = none seen. */
  ruins: boolean;
  /** What would reveal more: technologies and a sentence (empty when nothing more can be learnt in Phase 5). */
  next: { techIds: TechId[]; text: string }[];
}

/**
 * How much the player knows about a species: 'detected' = it exists (from a technosignature or ruins),
 * home world and inferred environmental profile; 'decoded' = its signals are understood (body plan,
 * name, communication, portrait); 'contacted' (Phase 6) = an interstellar probe reached their world (implies
 * everything 'decoded' shows; see SpaceState.contacted). Phase 7 diplomacy builds on 'contacted'.
 */
export type SpeciesInsight = 'detected' | 'decoded' | 'contacted';

export interface SpeciesView {
  id: SpeciesId;
  /** Player-side catalogue designation, e.g. "Tau Ceti e species" (always known). */
  designation: string;
  insight: SpeciesInsight;
  homeBodyId: BodyId;
  homeSystemId: SystemId;
  /** Their own name; null until decoded. */
  name: Known<string>;
  /** Environmental profile inferred from the home world; null while the home world is not surveyed (knowledge < 2). */
  profile: Known<SpeciesProfile>;
  habitat: Known<SpeciesHabitat>;
  extremes: Known<SpeciesExtreme[]>;
  bodyPlan: Known<BodyPlan>;
  massKg: Known<number>;
  sizeM: Known<number>;
  intelligence: Known<number>;
  lifespanYears: Known<number>;
  reproduction: Known<Reproduction>;
  social: Known<SocialStructure>;
  communication: Known<CommunicationMode>;
  adaptability: Known<number>;
  techPotential: Known<number>;
  /** Generation time (years), offspring per breeding adult per generation, 0..1 behavioural traits (decoded only). */
  generationYears: Known<number>;
  offspring: Known<number>;
  temperament: Known<{ aggression: number; curiosity: number; cooperation: number }>;
  portrait: Known<SpeciesPortrait>;
  civId: AlienCivId | null;
}

export interface AlienMilestoneView {
  /** When it happened there, and when its light reached (or reaches) the player. */
  age: Years;
  observedAt: Years;
  kind: AlienMilestoneKind;
  /** Set for kind 'stage': the stage reached. */
  stage?: LifeStage;
  title: string;
}

/** An alien civilization as the player observes it (light-delayed, detection-gated). Only discovered ones exist. */
export interface AlienCivView {
  id: AlienCivId;
  speciesId: SpeciesId;
  /** Player-side designation, e.g. "Tau Ceti e civilization". */
  designation: string;
  /** Their own name for themselves; null until decoded. */
  name: Known<string>;
  homeBodyId: BodyId;
  systemId: SystemId;
  distanceLy: number;
  lightDelayYears: number;
  /** The epoch seen (state.age − lightDelayYears). Every value below is as of that epoch. */
  observedAge: Years;
  stage: LifeStage;
  stageIndex: number | null;
  stageName: string;
  /** 0..1 toward the next stage; null when the signatures do not tell. */
  progress: Known<number>;
  status: Known<AlienCivStatus>;
  population: Known<number>;
  energyW: Known<number>;
  stability: Known<number>;
  settledBodyIds: BodyId[];
  /** Years since the species became intelligent, at the observed epoch; null when unknown. */
  ageYears: Known<number>;
  /** Stage index difference to the player civilization (+ = ahead of humanity); null when unknown. */
  comparedToPlayer: Known<number>;
  /** Milestones whose light has reached the player and that the detections reveal, oldest first. */
  milestones: AlienMilestoneView[];
  signatures: SignatureView[];
  firstDetectedAt: Years;
  /**
   * Phase 6: first contact by an interstellar probe (absent / null = never). While a probe of the player is on
   * station there (product decision: its report is the PRESENT state, the return light delay is ignored),
   * the view's values are those of `state.age`, `observedAge` = state.age and `lightDelayYears` stays the distance.
   */
  contact?: { age: Years; missionId: number; probeOnStation: boolean } | null;
}

/** One discovery for the discovery list. */
export interface DiscoveryView {
  id: number;
  category: 'biosignature' | 'technosignature';
  kind: SignatureKind;
  name: string;
  bodyId: BodyId;
  bodyName: string;
  systemId: SystemId;
  systemName: string;
  distanceLy: number;
  civId: AlienCivId | null;
  speciesId: SpeciesId | null;
  detectedAt: Years;
  emittedAge: Years;
  techId: TechId | null;
  /** One sentence generated from the record. */
  text: string;
}

/**
 * Galaxy-wide life statistics over a SAMPLE of generated systems at the present age — the model's
 * prediction, not observations. The UI must label it as such (`note`).
 */
export interface LifeStatsView {
  age: Years;
  sampleSystems: number;
  sampleBodies: number;
  /** Bodies per stage in the sample (every LifeStage, in catalog order). */
  byStage: { stage: LifeStage; count: number; share: number }[];
  /** Systems of the sample with any life / complex life (≥ 3) / intelligence (≥ 5, alive) / a dead civilization. */
  systemsWithLife: number;
  systemsWithComplexLife: number;
  systemsWithIntelligence: number;
  systemsWithRuins: number;
  /** "Model prediction from N generated systems — a sample, not a census." */
  note: string;
}

/** Options of `sim.lifeStats`. */
export interface LifeStatsOptions {
  /** Generated systems to sample (default chosen by the sim; results cached per seed, size and age bucket). */
  sampleSize?: number;
}

/* ------------------------------------------------------------------ space exploration (Phase 6)
 *
 * MISSIONS are stored sim entities (`SpaceState.missions`), started only by the command
 * 'mission.launch' (the player; nothing launches by itself — the only automatic presence is what the
 * researched 'lunar-base' / 'mars-outpost' technologies imply, see SettlementState.origin). Lifecycle:
 *   planned     cost paid; being built (`buildYears`), then waits for the launch window (`launchAge`)
 *   launched    ascent / departure (the launch risk is rolled here)
 *   in-transit  travelling (`arriveAge`; Hohmann-like for the home system, a fraction of c between stars)
 *   arrived     at the target, operating for `MissionTypeDef.operationsYears` (orbiters, stations, outposts …)
 *   completed   outcome applied (MissionState.outcome) — also the end state of instant-effect missions
 *   failed      any phase may fail; MissionState.failure explains why (risk from MissionPlanView.factors)
 * Every random draw uses `SpaceState.rng` (own stream, like LifeState.rng). The step runs on the fixed
 * grid `SpaceState.nextTickAge` (dt-robust; due dates are compared with ages, never counted in ticks).
 *
 * TARGETS. `MissionTarget.systemId` is always set; `bodyId` null = the system as a whole (interstellar
 * probe flyby). A target belongs to one MissionRange: 'orbit' (the home body itself: suborbital / orbital
 * missions), 'moon' (moons of the home body), 'planets' (any other body of the home system), 'interstellar'
 * (any body / system of `systemViews` other than home). A mission type can go only to the ranges listed in
 * `requiresByRange`, and only to bodies with knowledge ≥ 1 (you cannot aim at what you have not detected).
 *
 * ORBITAL MECHANICS (sim time): home-system transfers use core/orbits.ts `hohmannYears` between the two
 * bodies' orbits around their common parent (a moon of another planet: the planet's heliocentric orbit),
 * windows from `synodicYears` / `hohmannPhaseRad` with positions from `orbitPosition(orbit, t)` where
 * t = calendar year − 2000 (sim convention; the renderer's orbit clock is visual and unrelated).
 *
 * KNOWLEDGE. Mission outcomes raise STORED `state.bodies[id].knowledge` (any system: knowledge.ts already
 * takes max(stored, reach)). Typical: flyby → 2, orbiter → 3, lander / sample return / crewed → 3 + assay.
 * POPULATION. `CivState.population` stays the HOME-WORLD population (all Phase 1-3 models are home-world
 * models); settlements hold the off-world population; `populationSplit` gives home / off-world / total.
 */

/** Mission type ids (catalog: `SimApi.missionTypes`, data/space.ts). */
export type MissionTypeId =
  | 'sounding-rocket' | 'satellite' | 'space-station'
  | 'probe-flyby' | 'probe-orbiter' | 'probe-lander' | 'sample-return'
  | 'crewed' | 'survey-ship' | 'outpost-ship' | 'colony-ship' | 'interstellar-probe';

/** Where a target lies relative to the home body (see the block comment). */
export type MissionRange = 'orbit' | 'moon' | 'planets' | 'interstellar';

export interface MissionTarget {
  systemId: SystemId;
  /** null = the whole system (only types with `systemTarget`). */
  bodyId: BodyId | null;
}

export type MissionStatus = 'planned' | 'launched' | 'in-transit' | 'arrived' | 'failed' | 'completed';

/** One mission type. Numbers are base values the sim builder calibrates (data/space.ts). */
export interface MissionTypeDef {
  id: MissionTypeId;
  name: string;
  icon: IconId;
  description: string;
  /** Space stage (1..9) this type belongs to (SpaceStageDef.stage). */
  stage: SpaceStage;
  /** Technologies required for any target. */
  requires: TechId[];
  /** Reachable ranges, each with the extra technologies it needs (absent range = never). */
  requiresByRange: Partial<Record<MissionRange, TechId[]>>;
  /** Infrastructure that must be active first (e.g. a station for deep crewed missions), per range. */
  infrastructureByRange?: Partial<Record<MissionRange, InfrastructureId[]>>;
  /** Accepts `MissionTarget.bodyId === null` (a whole system). */
  systemTarget?: boolean;
  /** Needs a solid surface at the target (landers, outposts, colonies). */
  needsSurface?: boolean;
  /** Base cost, ¤ (× launch cost stat × distance factor; see MissionPlanView.cost). */
  baseCost: number;
  /** Years of preparation before the earliest launch. */
  buildYears: number;
  /** Years of operation at the target before 'completed' (0 = completes on arrival). */
  operationsYears: number;
  /** Base failure probability (0..1) at the type's entry technology, before the factors. */
  baseRisk: number;
  /** Crew carried (0 = robotic). Colony / outpost ships also carry `settlers` (command field). */
  crew: number;
  /** What it can build in orbit of its target (payload choice in 'mission.launch'). */
  builds?: InfrastructureId[];
  /** Knowledge level the target body reaches on success (null = none). */
  knowledgeTo: KnowledgeLevel | null;
  /** Assays resources in situ (BodyId recorded in SpaceState.prospected). */
  prospects?: boolean;
  /** Can investigate anomalies at the target (AnomalyDef.investigateBy lists the types too). */
  investigates?: boolean;
  /** Founds / reinforces a settlement on the target. */
  founds?: SettlementKind;
  /** Reaching an alien civilization's world sets SpeciesInsight 'contacted'. */
  contacts?: boolean;
}

/** Stored mission (SpaceState.missions). */
export interface MissionState {
  id: number;
  civId: CivId;
  type: MissionTypeId;
  target: MissionTarget;
  status: MissionStatus;
  /** Age of the 'mission.launch' command. */
  createdAge: Years;
  /** Planned launch (end of preparation, at a window). */
  launchAge: Years;
  /** Planned arrival at the target. */
  arriveAge: Years;
  /** When it completed or failed; null while running. */
  endAge: Years | null;
  /** ¤ paid at the command (the cancel refund is a share of it). */
  costPaid: number;
  crew: number;
  /** Payload: infrastructure to deploy and / or settlers to land. */
  payload: { infrastructure: InfrastructureId | null; settlers: number };
  /** Success probability 0..1 computed at the command (MissionPlanView.successChance) — the rolls use it. */
  successChance: number;
  outcome: MissionOutcome | null;
  failure: MissionFailure | null;
  /** Phase 7: the base an interstellar ship left from (a colony's system; absent = the home system). */
  fromSystemId?: SystemId;
}

export interface MissionOutcome {
  knowledge: { bodyId: BodyId; from: KnowledgeLevel; to: KnowledgeLevel }[];
  /** Resources assayed (ids of the body's resources with abundance ≥ 'poor'). */
  resources: ResourceKind[];
  /** LifeDiscovery ids made or confirmed by the mission. */
  lifeDiscoveryIds: number[];
  anomaliesFound: AnomalyId[];
  anomaliesInvestigated: AnomalyId[];
  settlementId: number | null;
  /** InfrastructureState ids deployed. */
  infrastructureIds: number[];
  contactedCivId: AlienCivId | null;
  /** One sentence each, generated from the above when the outcome was applied. */
  text: string[];
}

export interface MissionFailure {
  phase: 'launch' | 'transit' | 'arrival' | 'operations';
  /** Player-facing cause, e.g. "Upper-stage engine failure". */
  cause: string;
  crewLost: number;
}

/* ---- orbital infrastructure ---- */

export type InfrastructureId =
  | 'comms-constellation' | 'earth-observation' | 'navigation-constellation'
  | 'space-station' | 'orbital-shipyard' | 'deep-space-network';

/** Catalog entry (SimApi.infrastructureDefs). Built ONLY by a mission whose type `builds` it (no build command). */
export interface InfrastructureDef {
  id: InfrastructureId;
  name: string;
  icon: IconId;
  description: string;
  requires: TechId[];
  /** Mission type that deploys one unit. */
  builtBy: MissionTypeId;
  /** Effects on the owning civilization PER ACTIVE UNIT (modifier pipeline, like upgrade levels). */
  effects: EffectDef[];
  /** Units that count (more may not be built). */
  maxUnits: number;
  /** ¤ per year per unit. */
  upkeep: number;
  /** Service life, years (null = until abandoned); retired units stop counting. */
  lifetimeYears: number | null;
  /** Capabilities other rules read: 'assembly' (bigger missions), 'shipyard' (outpost / colony ships), 'relay' (deep missions' risk ↓). */
  provides: ('assembly' | 'shipyard' | 'relay')[];
}

/** One deployed unit (SpaceState.infrastructure). */
export interface InfrastructureState {
  id: number;
  defId: InfrastructureId;
  civId: CivId;
  /** Body it orbits (home body for everything in the catalog so far). */
  bodyId: BodyId;
  builtAge: Years;
  missionId: number;
  /** builtAge + lifetime; null = no planned end. */
  retiresAge: Years | null;
}

export interface InfrastructureView {
  def: InfrastructureDef;
  /** Active units. */
  units: number;
  /** Total current effect of the active units (EffectView texts from the stat registry). */
  effects: EffectView[];
  /** Effect of one unit (what deploying the next one adds; same registry texts). */
  perUnit: EffectView[];
  /** ¤ per year for the active units. */
  upkeep: number;
  /** Earliest retirement of an active unit. */
  nextRetireAge: Years | null;
  /** Whether a mission deploying one more could be planned now (tech, maxUnits, launch capacity). */
  canBuild: boolean;
  lockedReason: string | null;
}

/* ---- settlements (outposts & colonies on other bodies) ---- */

export type SettlementKind = 'outpost' | 'colony';
/** 'minimal' = less upkeep, slower growth, more incidents; 'high' the reverse (real effects; sim builder). */
export type SupplyPriority = 'minimal' | 'normal' | 'high';

/**
 * Stored settlement (SpaceState.settlements). Suitability with the civilization's adaptations (Phase 4
 * `settlementEfficiency`, suitability factors) drives capacity, growth, self-sufficiency, upkeep and risk.
 * LUNAR BASE / MARS OUTPOST: completing the technology founds an outpost on its body (`origin.techId`),
 * also at game creation (scenarios that start with it) and in the v4 → v5 migration; its yield is the
 * settlement's (the technology's scaled non-adaptation effects leave the modifier pipeline). See ARCHITECTURE.md Phase 6.
 */
export interface SettlementState {
  id: number;
  civId: CivId;
  bodyId: BodyId;
  kind: SettlementKind;
  /** e.g. "Moon Outpost", "Mars Colony". */
  name: string;
  foundedAge: Years;
  /** A technology outpost re-founded by an outpost ship after it was lost or abandoned has both. */
  origin: { missionId: number; techId?: undefined } | { techId: TechId; missionId?: number };
  population: number;
  /** 0..1 share of its needs it makes itself; relaxes toward its target (SettlementView.selfSufficiencyTarget). */
  selfSufficiency: number;
  supply: SupplyPriority;
  /** Phase 7: 'independent' = a remote colony that declared independence (no longer the player's: no upkeep, no yields). */
  status: 'active' | 'abandoned' | 'lost' | 'independent';
  endAge: Years | null;
  /** Newest last, bounded (sim builder: ≤ 12). */
  incidents: SettlementIncident[];
  /**
   * Phase 7 (optional: absent on v5 saves and in the home system = 'directed', loyalty 1, no orders). Colonies in other
   * systems are governed across the light delay: orders (`colony.charter`, `settlement.supply`) take effect at their
   * `arriveAge`; loyalty 0..1 drifts with delay, charter, supply and self-sufficiency (sim builder; a colony at loyalty 0
   * past COLONY_INDEPENDENCE rules may declare independence → status 'independent').
   */
  charter?: ColonyCharter;
  loyalty?: number;
  pendingOrders?: ColonyOrder[];
  /**
   * Phase 7: reports of a colony in another system, one per year, oldest first, kept for the light delay (+ 2 years): the
   * player sees the colony as the newest report that has reached home shows it (WorldEntryView.reportAge).
   */
  reports?: ColonyReport[];
}

/** One report of a remote colony (as it was at `age`, at the colony). */
export interface ColonyReport {
  age: Years;
  population: number;
  capacity: number;
  growthRate: number;
  selfSufficiency: number;
  loyalty: number;
  research: number;
  treasury: number;
  upkeep: number;
  incidentChancePerYear: number;
  lossChancePerYear: number;
}

export interface SettlementIncident {
  age: Years;
  kind: 'accident' | 'life-support' | 'supply-shortfall' | 'hazard';
  deaths: number;
  text: string;
}

export interface SettlementView {
  id: number;
  bodyId: BodyId;
  bodyName: string;
  systemId: SystemId;
  name: string;
  kind: SettlementKind;
  status: SettlementState['status'];
  foundedAge: Years;
  /** "Founded by <mission>" / "Founded with <technology>". */
  originText: string;
  population: number;
  /** People the habitat can hold now. */
  capacity: number;
  /** Fractional per year (may be negative). */
  growthRate: number;
  habitat: 'open-air' | 'protective-gear' | 'sealed-habitats';
  /** Suitability score 0..100 for the civ's species with its adaptations; null when unknown. */
  suitability: Known<number>;
  /** settlementEfficiency 0..1 (yield scale). */
  efficiency: number;
  selfSufficiency: number;
  selfSufficiencyTarget: number;
  /** ¤ per year paid by the home treasury (supply flights, spares). */
  upkeep: number;
  supply: SupplyPriority;
  /** What each priority would do (same formulas). */
  supplyOptions: { priority: SupplyPriority; upkeep: number; growthRate: number; incidentChancePerYear: number }[];
  yields: {
    /** Research points per year. */
    research: number;
    /** ¤ per year (positive = income). */
    treasury: number;
    /** Resources being worked (assayed deposits on the body). */
    resources: { id: ResourceKind; name: string }[];
    /** Effects on the civilization (EffectView texts). */
    effects: EffectView[];
  };
  risk: {
    /** Probability per year of an incident. */
    incidentChancePerYear: number;
    /** Probability per year of losing the settlement. */
    lossChancePerYear: number;
    causes: DriverView[];
  };
  drivers: { growth: DriverView[]; upkeep: DriverView[]; selfSufficiency: DriverView[] };
  incidents: SettlementIncident[];
  canAbandon: boolean;
  /** Outpost → colony: the mission that would do it (colony ship to this body), or null when not possible yet. */
  upgrade: { missionType: MissionTypeId; feasible: boolean; reason: string | null } | null;
}

export interface PopulationSplitView {
  /** = CivState.population. */
  home: number;
  /** Sum of active settlements. */
  offWorld: number;
  total: number;
  settlements: number;
}

/* ---- anomalies ---- */

/** "anom:<bodyId>:<n>" or "anom:<systemId>:<n>". */
export type AnomalyId = string;
export type AnomalyKind = 'signal' | 'ruins' | 'exotic-geology' | 'derelict-probe' | 'volatile-reservoir' | 'microfossils';

/** Catalog per kind (SimApi.anomalyDefs). */
export interface AnomalyDef {
  kind: AnomalyKind;
  name: string;
  icon: IconId;
  /** General description of the kind. */
  description: string;
  /** Knowledge of the body at which an anomaly of this kind is noticed (scans: observation or missions). */
  noticeLevel: KnowledgeLevel;
  /** Mission types that can investigate it (claiming the reward). */
  investigateBy: MissionTypeId[];
}

/** Seeded, NOT stored (regenerated from the seed, like descriptors). Rare: most bodies have none. */
export interface AnomalyDescriptor {
  id: AnomalyId;
  kind: AnomalyKind;
  systemId: SystemId;
  /** null = system-level anomaly. */
  bodyId: BodyId | null;
  /** e.g. "Repeating narrow-band pulse near Europa". */
  title: string;
  /** Short hint shown on discovery. */
  hint: string;
  /** Full explanation shown after investigation. */
  explanation: string;
  reward: AnomalyReward;
  /** Ruins / derelict probes: the (Phase 5) civilization they came from. */
  alienCivId?: AlienCivId;
}

/** Concrete reward applied once on investigation. Every field is a real change. */
export interface AnomalyReward {
  /** Research points granted. */
  research?: number;
  /** Progress granted on one technology, as a share 0..1 of its cost. */
  tech?: { techId: TechId; share: number };
  /** ¤ granted. */
  treasury?: number;
  /** Stored knowledge raised. */
  knowledge?: { bodyId: BodyId; level: KnowledgeLevel }[];
  /** A deposit settlements on the body work (yield bonus); richness 0..1. */
  deposit?: { resource: ResourceKind; richness: number };
}

/** Stored per discovered anomaly (SpaceState.anomalies). */
export interface AnomalyState {
  id: AnomalyId;
  discoveredAge: Years;
  discoveredBy: 'observation' | 'mission';
  /** Mission that found it (null = observation). */
  missionId: number | null;
  investigatedAge: Years | null;
  investigatedBy: number | null;
}

export interface AnomalyView {
  id: AnomalyId;
  kind: AnomalyKind;
  name: string;
  icon: IconId;
  title: string;
  systemId: SystemId;
  bodyId: BodyId | null;
  /** Body or system name. */
  placeName: string;
  status: 'discovered' | 'investigated';
  discoveredAge: Years;
  hint: string;
  /** Known after investigation. */
  explanation: Known<string>;
  /** What was granted, as sentences generated from AnomalyReward; null until investigated. */
  reward: Known<string[]>;
  /** How to investigate (types that can, one sentence); null once investigated. */
  investigate: { missionTypes: MissionTypeId[]; text: string } | null;
}

/* ---- space progression ---- */

export type SpaceStage = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** 1 early rockets · 2 orbital satellites · 3 space stations · 4 crewed missions · 5 lunar exploration · 6 Mars exploration · 7 interplanetary travel · 8 advanced spacecraft · 9 interstellar exploration · 10 galactic expansion (Phase 7). */
export interface SpaceStageDef {
  stage: SpaceStage;
  name: string;
  description: string;
  /** All required. */
  techIds: TechId[];
  /** Additionally a completed mission of one of these types (absent = technologies only). */
  missionTypes?: MissionTypeId[];
}

export interface SpaceStageView {
  def: SpaceStageDef;
  reached: boolean;
  /** SpaceState.stageAges; null when not reached (or reached before Phase 6 saves recorded it: the load age). */
  reachedAge: Years | null;
  missingTechIds: TechId[];
  /** True while `def.missionTypes` is set and none of them has completed. */
  missingMission: boolean;
  /** Generated from data: mission types and infrastructure whose stage is this one. */
  unlockMissionTypes: MissionTypeId[];
  unlockInfrastructure: InfrastructureId[];
  unlocks: string[];
}

export interface LaunchView {
  /** Multiplier on mission costs (stat 'launchCost'; 1 = the first rockets). */
  costFactor: number;
  /** Multiplier on failure risk (stat 'missionRisk'). */
  riskFactor: number;
  /** Missions that may be planned / in flight at once (from technologies and infrastructure). */
  capacity: number;
  /** Missions now planned, launched or in transit. */
  active: number;
  /** Interstellar cruise speed, fraction of c (stat 'probeSpeedC'; 0 = none). */
  probeSpeedC: number;
  drivers: DriverView[];
}

export interface SpaceProgressView {
  civId: CivId;
  /** Highest stage with every lower stage reached; 0 = none. */
  stage: 0 | SpaceStage;
  stageName: string;
  stages: SpaceStageView[];
  next: SpaceStageView | null;
  launch: LaunchView;
  population: PopulationSplitView;
  missions: { active: number; completed: number; failed: number };
  /** Phase 7: the interstellar drive the civilization has (tier 'none' before any) and what it reaches. */
  drive: DriveView;
  /** Phase 7: galactic footprint of the player (counts from GalaxyState / settlements). */
  galaxy: { accessibleSystems: number; colonisedSystems: number; contactedCivs: number; treaties: number };
}

/* ---- mission planning (query; 'mission.launch' re-checks the same rules) ---- */

export interface MissionTargetOption {
  target: MissionTarget;
  name: string;
  range: MissionRange;
  knowledge: KnowledgeLevel;
  feasible: boolean;
  /** First blocking reason, or null. */
  reason: string | null;
  travelYears: number;
}

export interface MissionPlanOptions {
  payload?: InfrastructureId | null;
  settlers?: number;
}

export interface MissionPlanView {
  type: MissionTypeId;
  target: MissionTarget;
  targetName: string;
  range: MissionRange | null;
  /** True when 'mission.launch' with the same arguments would be accepted now. */
  feasible: boolean;
  /** Every blocking reason (empty when feasible). */
  reasons: string[];
  cost: { treasury: number; affordable: boolean; drivers: DriverView[] };
  buildYears: number;
  /** Next window after preparation (synodic period null for orbit / interstellar = any time). */
  launchWindow: { launchAge: Years; waitYears: number; synodicYears: number | null };
  travelYears: number;
  arriveAge: Years;
  operationsYears: number;
  /** 0..1 */
  successChance: number;
  /**
   * Phase 7: interstellar legs of ships (survey / colony / outpost ships) use the drive tier: travel = cruise + 2 × accel
   * phase (MissionPlanView.travelYears already includes it); null for in-system legs and probes (probeSpeedC).
   */
  drive?: { tierId: DriveTierId; speedC: number; accelYears: number; cruiseYears: number } | null;
  /** Terms of the failure probability, in probability points (good = lowers risk). */
  factors: DriverView[];
  crew: number;
  settlers: number;
  payload: InfrastructureId | null;
  /** What success would bring (never reveals undiscovered anomalies or life). */
  expected: {
    knowledge: { bodyId: BodyId; from: KnowledgeLevel; to: KnowledgeLevel } | null;
    prospects: boolean;
    searchesLife: boolean;
    canInvestigate: AnomalyId[];
    settlement: SettlementKind | null;
    infrastructure: InfrastructureId | null;
    contact: boolean;
    text: string[];
  };
}

export interface MissionView {
  id: number;
  type: MissionTypeId;
  typeName: string;
  icon: IconId;
  target: MissionTarget;
  targetName: string;
  status: MissionStatus;
  /** e.g. "In transit — arrives 2061". */
  statusText: string;
  createdAge: Years;
  launchAge: Years;
  arriveAge: Years;
  endAge: Years | null;
  /** 0..1 through the current phase (preparation, transit or operations). */
  progress: number;
  costPaid: number;
  crew: number;
  settlers: number;
  payload: InfrastructureId | null;
  successChance: number;
  outcome: MissionOutcome | null;
  failure: MissionFailure | null;
  canCancel: boolean;
  /** ¤ returned by 'mission.cancel' now (0 when it cannot be cancelled). */
  cancelRefund: number;
}

/* ---- exploration interface (aggregate) ---- */

export interface ExplorationBodyEntry {
  bodyId: BodyId;
  systemId: SystemId;
  name: string;
  knowledge: KnowledgeLevel;
  className: Known<string>;
  suitability: Known<number>;
  distanceLy: number;
  settlementIds: number[];
  lifeSignatures: number;
  anomalies: number;
  /** Missions (any status but failed) that targeted it. */
  missions: number;
  /** Cheapest feasible mission type that would raise its knowledge, or null. */
  nextMission: MissionTypeId | null;
}

export interface MissionSuggestionView {
  type: MissionTypeId;
  target: MissionTarget;
  targetName: string;
  /** Why the advisor suggests it, e.g. "Mars is surveyed but its surface is unmapped". */
  reason: string;
  cost: number;
  successChance: number;
  travelYears: number;
}

export interface ExplorationView {
  stage: 0 | SpaceStage;
  stageName: string;
  population: PopulationSplitView;
  /** Bodies with knowledge ≥ 2 (home body excluded), nearest system first. */
  discovered: ExplorationBodyEntry[];
  /** Bodies with knowledge 1 (detected, not characterised). */
  unknown: ExplorationBodyEntry[];
  /** Systems with a known body (home first). */
  systems: { systemId: SystemId; name: string; distanceLy: number; knownBodies: number; lifeSignatures: number; anomalies: number; activeMissions: number }[];
  lifeSignatures: { bodyId: BodyId; systemId: SystemId; name: string; kinds: SignatureKind[]; alienCivId: AlienCivId | null }[];
  anomalies: AnomalyView[];
  missions: { active: MissionView[]; recent: MissionView[] };
  /** Advisor (never acts): up to 5 feasible missions worth launching, best first. */
  suggestions: MissionSuggestionView[];
}

/* ---- renderer input ---- */

/** A transfer ellipse around `centralId` (star or planet), km; geometry via core/orbits.ts `transferArcPosition`. */
export interface TransferArc {
  centralId: BodyId;
  r1Km: number;
  r2Km: number;
  /** Angle swept from departure to arrival, radians (π for a Hohmann transfer). */
  sweepRad: number;
}

export interface CraftVisual {
  missionId: number;
  type: MissionTypeId;
  kind: 'rocket' | 'probe' | 'crewed' | 'ship' | 'interstellar';
  status: 'launched' | 'in-transit' | 'arrived';
  fromBodyId: BodyId;
  /** null = a whole system (interstellar) . */
  toBodyId: BodyId | null;
  /** 0..1 along the current leg (state.age based). */
  progress: number;
  /** Home-system transfers; null for ascent / orbit / interstellar legs. */
  arc: TransferArc | null;
  /** Interstellar: unit ecliptic-frame vector toward the target system (leaving) or from home (arriving). */
  direction: [number, number, number] | null;
}

/** What the renderer draws of the player's traffic in one system (cheap; per frame). */
export interface SpaceVisualState {
  crafts: CraftVisual[];
}

/* ---- stored state ---- */

export interface SpaceState {
  /** Running missions + finished ones (finished bounded: sim builder keeps the newest ~60). Oldest first. */
  missions: MissionState[];
  nextMissionId: number;
  infrastructure: InfrastructureState[];
  nextInfrastructureId: number;
  settlements: SettlementState[];
  nextSettlementId: number;
  /** Discovered anomalies only. */
  anomalies: Record<AnomalyId, AnomalyState>;
  /** Bodies whose resources were assayed in situ (outcome.prospects), with the age. Settlements work only assayed deposits. */
  prospected: Record<BodyId, Years>;
  /** First contact by probe (SpeciesInsight 'contacted'); Phase 7 diplomacy hooks start here. */
  contacted: Record<AlienCivId, { age: Years; missionId: number }>;
  /** Age each space stage (1..9, as string keys) was first reached by the player civilization. */
  stageAges: Record<string, Years>;
  /**
   * Per mission type: missions that got past their launch, and missions completed — lifetime counters (the finished missions
   * themselves are trimmed). Experience and the 'first launch' event read these. Saves without it rebuild it from the missions.
   */
  experience: Partial<Record<MissionTypeId, { launched: number; completed: number }>>;
  nextTickAge: Years;
  rng: [number, number, number, number];
}

export type SpaceCommand =
  /** Plan + pay + start a mission (same rules as SimApi.missionPlan; error with its first reason otherwise). */
  | { type: 'mission.launch'; civId: CivId; mission: MissionTypeId; target: MissionTarget; payload?: InfrastructureId | null; settlers?: number }
  /** Only while 'planned' (not yet launched): refunds CANCEL_REFUND of the cost. */
  | { type: 'mission.cancel'; civId: CivId; missionId: number }
  /** Real effect: upkeep, growth, self-sufficiency gain and incident rate (SettlementView.supplyOptions). */
  | { type: 'settlement.supply'; civId: CivId; settlementId: number; priority: SupplyPriority }
  /** Evacuates (population returns home), stops upkeep and yields. */
  | { type: 'settlement.abandon'; civId: CivId; settlementId: number };

/**
 * Phase 6 stats (part of data/stats.ts StatId; registry entries + the technologies that use them: sim builder).
 * 'launchCost' factor (lower better) × mission costs · 'missionRisk' factor (lower better) × failure probabilities ·
 * 'probeSpeedC' points: interstellar cruise speed, fraction of c (0 = none) · 'lifeSupport' points 0..1: settlement
 * self-sufficiency ceiling and incident-rate reduction · 'launchCapacity' points: concurrent missions.
 */
export type SpaceStat = 'launchCost' | 'missionRisk' | 'probeSpeedC' | 'lifeSupport' | 'launchCapacity';

/* ------------------------------------------------------------------ galactic civilizations (Phase 7)
 *
 * GALAXY. Beyond Sol and the catalogue stars the game offers a seeded procedural stellar NEIGHBOURHOOD
 * (`gx-<index>`, index 0 .. GalaxyInfo.systemCount − 1; stable ids) inside a procedural Milky Way (Sol in the Orion
 * Spur, ~26,000 ly from the core; galactic frame of SystemDescriptor.positionLy: centre at the origin, disc in XZ,
 * Sol at [26000, 55, 0], so the core lies toward −X). `GalaxySystemDescriptor`s are regenerated from the seed and
 * NEVER stored; full `SystemDescriptor`s (planets) are generated lazily through the existing generator
 * (`sim.system(state, id)`). The neighbourhood is a SAMPLE of the real stellar density when it is too dense to list:
 * `GalaxyInfo.starsPerSystem` says how many real stars one listed system stands for (1 = complete).
 * Stored per system only what the player changed (GalaxyState.systems: knowledge, visits, accessibility).
 *
 * KNOWLEDGE of a system (GalaxyKnowledge): 0 star only (position, spectral class: always known within the
 * neighbourhood — astrometric catalogues), 1 planets detected (observation reach), 2 surveyed (survey ship / probe /
 * contact / exchanged star maps), 3 explored (a player mission or settlement there). Body-level knowledge stays
 * `state.bodies` (Phase 4); a system's level is never below the best of its bodies.
 *
 * TRAVEL. Interstellar ships use drive tiers (DriveTierDef, data/galaxy.ts): travel years = distance / speedC + 2 ×
 * accelYears (no relativity, never FTL unless a tier is explicitly `speculative`). A system is ACCESSIBLE when it is
 * within the drive tier's `rangeLy` of Sol or of a player colony (accessibility radius, GalaxyMapView.playerRange);
 * becoming accessible records `GalaxySystemRecord.accessibleAge` and emits one 'galaxy' event.
 *
 * ALIEN DIPLOMACY. After contact (SpeciesInsight 'contacted', or a signal received and answered) an alien
 * civilization becomes a diplomatic actor with a stored `AlienRelationState`. Every exchange is a MESSAGE travelling at
 * light speed: sent at `sentAge`, arriving at `arriveAge = sentAge + distanceLy`; the reply leaves after the aliens'
 * deliberation and arrives one more light delay later. Consequences apply when the message that carries them arrives
 * (theirs at the player, the player's at theirs). Behaviour is driven by species traits (temperament, social
 * structure, communication) and the relative stage (AlienDiplomacyView.attitudeDrivers). The player's civilization
 * NEVER sends, signs or answers anything by itself; aliens act on their own.
 *
 * EXPANSION. Spacefaring alien civilizations settle nearby systems over time (AlienTerritoryState: the ordered list of
 * systems + the sphere radius, stepped on the galaxy grid, dt-robust). Territory spheres that overlap the player's
 * colonies or other civilizations raise tension: border incidents (abstracted: pressure, blockade, loss of a colony),
 * contact between civilizations. Treaties lower tension. Alien civilizations can collapse (Phase 5 model).
 *
 * LARGE-SCALE EVENTS. Rare, seeded and state-driven (GalacticEventDef catalog); each is stored once it is observed
 * (GalacticEventState) and announced with one 'galaxy' GameEvent with consequences and a link.
 */

/** Knowledge of a whole system on the galaxy map (see the block comment). */
export type GalaxyKnowledge = 0 | 1 | 2 | 3;

/** The galaxy context (static per seed). */
export interface GalaxyInfo {
  /** e.g. "Milky Way". */
  name: string;
  /** Sol's distance from the galactic centre, ly (~26,000). */
  solRadiusLy: number;
  /** e.g. "Orion Spur". */
  armName: string;
  /** Unit vector from Sol toward the galactic centre (galactic frame). */
  coreDirection: [number, number, number];
  /** Radius of the listed neighbourhood around Sol, ly. */
  radiusLy: number;
  /** Systems listed (Sol + catalogue + procedural). */
  systemCount: number;
  /** Real stars one listed system represents (≥ 1; 1 = complete census within radiusLy). */
  starsPerSystem: number;
}

/**
 * One system of the neighbourhood, regenerated from the seed (never stored). Cheap: no planets — those come from
 * `sim.system(state, id)` on demand. Ids: 'sol', catalogue ids, `gx-<index>`.
 */
export interface GalaxySystemDescriptor {
  id: SystemId;
  name: string;
  /** Galactic frame (as SystemDescriptor.positionLy). */
  positionLy: [number, number, number];
  /** positionLy − Sol's, ly. */
  offsetLy: [number, number, number];
  distanceLy: number;
  spectralClass: string;
  temperatureK: number;
  luminositySolar: number;
  massSolar: number;
  /** Linear RGB 0..1 (as StarDescriptor.color). */
  color: [number, number, number];
  /** Absolute visual magnitude (renderer brightness). */
  absMag: number;
  origin: 'home' | 'catalog' | 'procedural';
}

/** Stored per system the player has changed something about (GalaxyState.systems). Absent = derived defaults. */
export interface GalaxySystemRecord {
  /** Highest knowledge reached by direct means (missions, contact, exchanged maps); observation reach adds on top in views. */
  knowledge: GalaxyKnowledge;
  /** Player missions that arrived there (any type). */
  visits: number;
  firstVisitAge: Years | null;
  /** When it first became accessible (drive range); null = not yet. Never reset (range does not shrink). */
  accessibleAge: Years | null;
}

/* ---- interstellar drives ---- */

export type DriveTierId = 'none' | 'fusion-pulse' | 'antimatter' | 'beamed-sail' | 'relativistic';

/** Catalog (data/galaxy.ts DRIVE_TIERS; ids fixed, numbers / technologies calibrated by the sim builder). */
export interface DriveTierDef {
  id: DriveTierId;
  name: string;
  description: string;
  /** All required. */
  requires: TechId[];
  /** Cruise speed of ships, fraction of c (probes keep the stat 'probeSpeedC'). */
  speedC: number;
  /** Years of each acceleration / deceleration phase (travel = d / speedC + 2 × accelYears). */
  accelYears: number;
  /** Ships of this tier reach systems up to this distance from a player base (Sol or a colony), ly. */
  rangeLy: number;
  /** Faster-than-light or otherwise speculative physics; must say so in `description`. */
  speculative: boolean;
}

export interface DriveView {
  tier: DriveTierDef;
  /** Next tier and its missing technologies (null at the top). */
  next: { tier: DriveTierDef; missingTechIds: TechId[] } | null;
  /** Systems accessible now (GalaxySystemRecord.accessibleAge set). */
  accessibleSystems: number;
  drivers: DriverView[];
}

/* ---- galaxy map (renderer + UI) ---- */

/** Bits of GalaxyMapView.flags (per system). */
export const GALAXY_FLAG_HOME = 1;
export const GALAXY_FLAG_CATALOG = 2;
export const GALAXY_FLAG_PLANETS_KNOWN = 4;
export const GALAXY_FLAG_LIFE = 8;
export const GALAXY_FLAG_CIV = 16;
export const GALAXY_FLAG_RUINS = 32;
export const GALAXY_FLAG_PLAYER_COLONY = 64;
export const GALAXY_FLAG_VISITED = 128;
export const GALAXY_FLAG_ACCESSIBLE = 256;
export const GALAXY_FLAG_ALIEN_TERRITORY = 512;
export const GALAXY_FLAG_EVENT = 1024;
export const GALAXY_FLAG_MISSION_TARGET = 2048;

export interface GalaxyQuery {
  /** Only systems within this distance of Sol (default: the whole neighbourhood). */
  radiusLy?: number;
  /** Only systems with at least this knowledge (default 0 = all). */
  minKnowledge?: GalaxyKnowledge;
}

/** A sphere of influence: an alien civilization's territory or the player's settled space. */
export interface TerritorySphereView {
  owner: 'player' | 'alien';
  /** null for the player. */
  alienCivId: AlienCivId | null;
  /** Player-facing name (designation until decoded). */
  name: string;
  /** Centre relative to Sol, ly (galactic frame, as GalaxyMapView.positions). */
  centerLy: [number, number, number];
  radiusLy: number;
  /** Systems inside it that the owner has settled. */
  systemIds: SystemId[];
  /** Linear RGB 0..1. */
  color: [number, number, number];
  /** 0..1 tension with the player (alien spheres; 0 for the player's own). */
  tension: number;
  /** Known to the player only as far as detected: true when the extent is an estimate (not contacted). */
  estimated: boolean;
}

/** An interstellar craft in flight (player missions; alien colony fleets the player has detected). */
export interface GalaxyRouteView {
  missionId: number | null;
  owner: 'player' | 'alien';
  alienCivId: AlienCivId | null;
  fromSystemId: SystemId;
  toSystemId: SystemId;
  /** 0..1 along the route (state.age based). */
  progress: number;
  kind: 'probe' | 'survey' | 'colony' | 'other';
  arriveAge: Years;
}

/**
 * The galaxy map (QUERY, LOD-friendly: parallel typed arrays over `count` systems, nearest first). Not per frame:
 * rebuild when `revision` would change (the app caches it and refreshes at UI rate). Arrays are fresh per call;
 * the renderer may keep them until the next revision.
 */
export interface GalaxyMapView {
  info: GalaxyInfo;
  /** Changes whenever any array content changes (knowledge, flags, territories, routes, events). */
  revision: number;
  count: number;
  ids: readonly SystemId[];
  names: readonly string[];
  /** xyz per system, ly relative to Sol, galactic frame (length 3 × count). */
  positions: Float32Array;
  /** Linear RGB per system (length 3 × count). */
  colors: Float32Array;
  /** Absolute visual magnitude per system. */
  absMag: Float32Array;
  /** GalaxyKnowledge per system (views include observation reach). */
  knowledge: Uint8Array;
  /** GALAXY_FLAG_* bits per system. */
  flags: Uint16Array;
  territories: TerritorySphereView[];
  /** Accessibility: drive tier, its range and the bases it is measured from (Sol + colonies). */
  playerRange: { tierId: DriveTierId; speedC: number; rangeLy: number; bases: { systemId: SystemId; centerLy: [number, number, number] }[]; accessibleCount: number };
  routes: GalaxyRouteView[];
  /** Active / recent large-scale events with a place (supernova, rogue planet…). */
  events: { eventId: number; kind: GalacticEventKind; centerLy: [number, number, number]; radiusLy: number; status: GalacticEventView['status'] }[];
}

/** One system in detail (galaxy panel). */
export interface GalaxySystemView {
  descriptor: GalaxySystemDescriptor;
  knowledge: GalaxyKnowledge;
  record: GalaxySystemRecord | null;
  /** Phase 4 system view (planets as far as known); null while knowledge < 1 (planets not generated for the view). */
  system: StarSystemView | null;
  accessible: boolean;
  /** Travel with the current drive from the nearest player base; null without a drive. */
  travel: { fromSystemId: SystemId; distanceLy: number; years: number } | null;
  /** Why it is not accessible / what would make it so (null when accessible). */
  accessReason: string | null;
  /** One-way light delay to Sol, years (= distance). */
  lightDelayYears: number;
  /** Discovered alien civilizations whose home is there. */
  alienCivIds: AlienCivId[];
  /** Alien civilization whose territory includes it (as known), or null. */
  territoryOf: AlienCivId | null;
  settlementIds: number[];
  galacticEventIds: number[];
  /** Mission types that can target it now (whole-system or a known body), feasible first. */
  missionTypes: MissionTypeId[];
}

/* ---- the player's worlds (multiple planets) ---- */

/** How a colony in another system is governed (catalog COLONY_CHARTERS, data/galaxy.ts; real effects, sim builder). */
export type ColonyCharter = 'directed' | 'chartered' | 'self-governing';

export interface ColonyCharterDef {
  id: ColonyCharter;
  name: string;
  description: string;
  /** Share 0..1 of the colony's research / treasury yields that reaches the home civilization. */
  yieldShare: number;
  /** Loyalty drift per year at a 1-year delay (+ = toward 1); the sim builder scales it with the delay. */
  loyaltyDrift: number;
  /** Multiplier on the colony's growth rate. */
  growthFactor: number;
  /** Multiplier on its upkeep paid by the home treasury. */
  upkeepFactor: number;
}

/** An order on its way to a remote colony (light-delayed). */
export interface ColonyOrder {
  kind: 'charter' | 'supply';
  value: ColonyCharter | SupplyPriority;
  sentAge: Years;
  /** sentAge + one-way delay; takes effect then. */
  arriveAge: Years;
}

export interface WorldEntryView {
  /** null = the home world. */
  settlementId: number | null;
  bodyId: BodyId;
  bodyName: string;
  systemId: SystemId;
  systemName: string;
  kind: 'home' | SettlementKind;
  status: 'home' | SettlementState['status'];
  population: number;
  capacity: Known<number>;
  /** Fractional per year. */
  growthRate: number;
  /** 0..1 (home = 1). */
  selfSufficiency: number;
  /** Yields reaching the home civilization (after charter share): research points / yr, ¤ / yr. */
  yields: { research: number; treasury: number };
  /** ¤ / yr paid by the home treasury. */
  upkeep: number;
  risk: { incidentChancePerYear: number; lossChancePerYear: number; top: string | null };
  distanceLy: number;
  /** One-way delay of reports and orders, years (0 inside the home system). */
  commsDelayYears: number;
  /** Epoch of the newest report the player holds (state.age − commsDelayYears); the view's numbers are of then. */
  reportAge: Years;
  charter: ColonyCharter;
  /** 0..1; null at home. */
  loyalty: number | null;
  /** Probability per year of a declaration of independence now, with its drivers; null when none is possible. */
  independence: { chancePerYear: number; drivers: DriverView[] } | null;
  pendingOrders: ColonyOrder[];
}

export interface WorldsView {
  /** Home world first, then active colonies / outposts by population, then independent / lost. */
  worlds: WorldEntryView[];
  totals: { worlds: number; systems: number; population: number; offWorld: number; research: number; treasury: number; upkeep: number };
}

/* ---- alien diplomacy ---- */

export type TreatyId = 'non-aggression' | 'research-pact' | 'trade-accord' | 'alliance';

/** Catalog (data/galaxy.ts TREATY_DEFS; numbers calibrated by the sim builder). */
export interface TreatyDef {
  id: TreatyId;
  name: string;
  icon: IconId;
  description: string;
  /** Least attitude (−1..1) and trust (0..1) at which the aliens accept (their traits shift it; see the view's acceptChance). */
  minAttitude: number;
  minTrust: number;
  /** Treaties that must be in force first. */
  requires: TreatyId[];
  /** Effects on the player civilization while in force (modifier pipeline). */
  effects: EffectDef[];
  /** Multiplier on border tension / incident risk with them while in force. */
  tensionFactor: number;
}

export type AlienDisposition = 'benevolent' | 'curious' | 'indifferent' | 'wary' | 'hostile';
export type ExchangeKind = 'science' | 'culture' | 'star-maps';
export type TradeGood = 'research' | 'treasury' | 'materials';
export type AlienDemand = 'tribute' | 'withdraw' | 'knowledge';

export type DiplomaticMessageKind =
  | 'greeting' | 'proposal' | 'exchange' | 'trade' | 'demand' | 'close' | 'revoke'
  /** A reply to an earlier message (`replyTo`). */
  | 'reply'
  /** The aliens' own initiative: greeting, warning, demand, offer (text says which). */
  | 'initiative';

/** Stored, light-delayed message (AlienRelationState.messages; bounded, newest last). */
export interface DiplomaticMessage {
  id: number;
  from: 'player' | 'alien';
  kind: DiplomaticMessageKind;
  /** Exactly the fields its kind uses. */
  payload: { treaty?: TreatyId; exchange?: ExchangeKind; trade?: { give: TradeGood; get: TradeGood; amount: number; points?: number }; demand?: AlienDemand; threaten?: boolean };
  sentAge: Years;
  /** sentAge + light delay (+ nothing else). */
  arriveAge: Years;
  status: 'in-transit' | 'delivered' | 'answered' | 'expired';
  /** For replies: the message answered. */
  replyTo: number | null;
  /** For replies: what they decided. */
  response: 'accepted' | 'rejected' | 'ignored' | 'countered' | null;
  /** One sentence, generated when sent / decided. */
  text: string;
}

/** Stored per alien civilization in diplomatic contact (GalaxyState.relations). */
export interface AlienRelationState {
  civId: AlienCivId;
  /** When contact (diplomatic standing) began. */
  since: Years;
  /** How it began. */
  via: 'probe' | 'signal' | 'their-initiative' | 'border';
  /** −1 (hostile) .. 1 (warm), relaxes toward a trait-driven baseline (dt-robust). */
  attitude: number;
  /** 0..1, earned by kept treaties and honest exchanges, lost by threats and broken treaties. */
  trust: number;
  /** 0..1 border / conflict pressure (overlapping territory, demands, incidents). */
  tension: number;
  treaties: { id: TreatyId; signedAge: Years }[];
  messages: DiplomaticMessage[];
  /** Lifetime counts per exchange kind (diminishing returns). */
  exchanges: Partial<Record<ExchangeKind, number>>;
  /** Player closed contact (no further messages either way until reopened by a greeting); null = open. */
  closedAge: Years | null;
  lastIncidentAge: Years | null;
  /** 0.. accumulated resentment of our demands and threats (decays, τ = 50 y); lowers their concessions. Optional (Phase 7 review). */
  resentment?: number;
  /** Greetings they have received (each warms them less). Optional (Phase 7 review). */
  greetings?: number;
}

export interface DiplomaticMessageView extends DiplomaticMessage {
  /** Years until arrival (0 when arrived). */
  etaYears: number;
  /** For player messages awaiting a reply: earliest age the reply can arrive (round trip + deliberation). */
  replyEtaAge: Years | null;
}

export type AlienActionKind = 'message' | 'propose' | 'exchange' | 'trade' | 'demand' | 'close' | 'revoke';

/** One available diplomatic action (no fake buttons: feasible ⇔ the command would be accepted now). */
export interface AlienActionView {
  kind: AlienActionKind;
  label: string;
  /** The exact command the UI dispatches. */
  command: GalaxyCommand;
  feasible: boolean;
  /** Every blocking reason (empty when feasible). */
  reasons: string[];
  /** ¤ paid at sending. */
  cost: number;
  /** Earliest age their answer can arrive. */
  replyEtaAge: Years;
  /** 0..1 estimated chance they accept (null for actions that need no answer). */
  acceptChance: number | null;
  /** Generated from the rules: what happens on acceptance / delivery. */
  expected: string[];
  /** What can go wrong (cultural shock, tension, …), generated from the same rules. */
  risks: string[];
}

export interface AlienDiplomacyView {
  civId: AlienCivId;
  designation: string;
  name: Known<string>;
  systemId: SystemId;
  distanceLy: number;
  lightDelayYears: number;
  roundTripYears: number;
  /** 'none' = discovered but no diplomatic standing yet (needs contact); 'gone' = collapsed / extinct / emigrated. */
  standing: 'none' | 'open' | 'closed' | 'gone';
  /** Requirement text while standing is 'none'. */
  contactRequirement: string | null;
  relation: AlienRelationState | null;
  disposition: Known<AlienDisposition>;
  /** What drives their attitude (traits, relative tech, treaties, demands, incidents, exchanges). */
  attitudeDrivers: DriverView[];
  /** Stage index difference (+ = ahead of the player); null when unknown. */
  techLead: Known<number>;
  treaties: { def: TreatyDef; signedAge: Years; effects: EffectView[] }[];
  /** Newest first. */
  messages: DiplomaticMessageView[];
  actions: AlienActionView[];
  territory: { systems: number; radiusLy: number; expanding: boolean } | null;
  /** Conflict risk with the player now. */
  conflict: { incidentChancePerYear: number; drivers: DriverView[] } | null;
}

/* ---- alien expansion ---- */

/** Stored per expanding alien civilization (GalaxyState.territories). Compact: systems in settlement order. */
export interface AlienTerritoryState {
  civId: AlienCivId;
  /** Settled systems beyond the home system, in order (home not listed). */
  systems: SystemId[];
  /** Sphere radius around the home system, ly. */
  radiusLy: number;
  /** Earliest age of the next settlement attempt (galaxy grid). */
  nextExpansionAge: Years;
  /** Systems lost / given up (bounded). */
  lost: SystemId[];
}

/* ---- large-scale events ---- */

export type GalacticEventKind =
  | 'supernova' | 'gamma-ray-burst' | 'rogue-planet' | 'interstellar-object' | 'signal-wave'
  | 'civ-collapse' | 'new-intelligence' | 'civs-contact';

/** Catalog (data/galaxy.ts GALACTIC_EVENT_DEFS; rates and effects calibrated by the sim builder). */
export interface GalacticEventDef {
  kind: GalacticEventKind;
  name: string;
  icon: IconId;
  description: string;
  /** Natural events: base probability per 1,000 years in the neighbourhood (state-driven kinds: 0). */
  ratePerKyr: number;
  /** Effects on the player civilization while active, at magnitude 1 (scaled by GalacticEventState.magnitude). */
  effects: EffectDef[];
  /** How long the effects last, years (0 = instant consequences only). */
  durationYears: number;
}

/** Stored once observed (GalaxyState.events; bounded, newest last). */
export interface GalacticEventState {
  id: number;
  kind: GalacticEventKind;
  /** When it happened at its source. */
  age: Years;
  /** When its light / news reached Sol (age + distance for distant ones). */
  observedAge: Years;
  /** Effects active from / until (null = no lasting effects). */
  effectFrom: Years | null;
  effectUntil: Years | null;
  systemId: SystemId | null;
  /** Place relative to Sol, ly (events without a system: rogue planet path, object). */
  centerLy: [number, number, number];
  distanceLy: number;
  /** ≥ 0 scale of the effects (distance-based for supernova / GRB). */
  magnitude: number;
  civIds: AlienCivId[];
  /** Instant consequences applied (once). */
  applied: boolean;
}

export interface GalacticEventView {
  id: number;
  kind: GalacticEventKind;
  name: string;
  icon: IconId;
  title: string;
  /** Short explanation: what happened, why it matters (generated). */
  explanation: string;
  status: 'incoming' | 'active' | 'past';
  age: Years;
  observedAge: Years;
  distanceLy: number;
  effects: EffectView[];
  effectUntil: Years | null;
  /** Generated from the applied changes. */
  consequences: string[];
  link: { systemId?: SystemId; alienCivId?: AlienCivId; bodyId?: BodyId };
}

/* ---- stored state ---- */

/** Phase 7 stored state (`GameState.galaxy`). */
export interface GalaxyState {
  systems: Record<SystemId, GalaxySystemRecord>;
  relations: Record<AlienCivId, AlienRelationState>;
  nextMessageId: number;
  territories: Record<AlienCivId, AlienTerritoryState>;
  events: GalacticEventState[];
  nextEventId: number;
  /** Fixed tick grid of the galaxy step (expansion, diplomacy, events; results independent of how advance is called). */
  nextTickAge: Years;
  /** Own random stream (seeded from the game). */
  rng: [number, number, number, number];
  /**
   * Phase 7 (optional; absent until it happens): age of the player's first interstellar launch — the drive flare that
   * nearby civilizations can notice (they may answer on their own initiative once its light reached them).
   */
  beaconAge?: Years;
}

export type GalaxyCommand =
  /** A greeting / peaceful message (opens or reopens contact; arrives after the light delay). */
  | { type: 'alien.message'; civId: CivId; alienCivId: AlienCivId }
  | { type: 'alien.propose'; civId: CivId; alienCivId: AlienCivId; treaty: TreatyId }
  /** Withdraw from a treaty in force (trust ↓). */
  | { type: 'alien.revoke'; civId: CivId; alienCivId: AlienCivId; treaty: TreatyId }
  /** Knowledge exchange: real progress both ways on acceptance; culture risks a stability shock. */
  | { type: 'alien.exchange'; civId: CivId; alienCivId: AlienCivId; kind: ExchangeKind }
  /** Offer `amount` (¤ value) of `give` for `get` (paid at sending, refunded if rejected). */
  | { type: 'alien.trade'; civId: CivId; alienCivId: AlienCivId; give: TradeGood; get: TradeGood; amount: number }
  | { type: 'alien.demand'; civId: CivId; alienCivId: AlienCivId; demand: AlienDemand; threaten: boolean }
  /** Stop all transmissions to them (real: no messages either way, tension relaxes slower, attitude frozen). */
  | { type: 'alien.close'; civId: CivId; alienCivId: AlienCivId }
  /** Change how a remote colony is governed; light-delayed (ColonyOrder). */
  | { type: 'colony.charter'; civId: CivId; settlementId: number; charter: ColonyCharter };


/* ------------------------------------------------------------------ multiplayer (Phase 8)
 *
 * One GameState holds every player's civilization; the server (server/) owns it and is the only one that calls
 * advance / applyCommand on the authoritative copy. Clients replay the same ordered stream (see src/net/protocol.ts).
 *
 * Player civilizations. Each SLOT is one CivState in `state.civs` (stepped by `advance` exactly like the singleplayer
 * civ: own population, treasury, research, upgrades, policies, environment). Slot 'p1' is the Earth civilization
 * (`state.player.civId`, PLAYER_CIV_ID): it keeps the systems that are about the home world and are global in the sim
 * today (Earth's nations / geo, the alien-life search programme, alien diplomacy). Other slots found a civilization on
 * a distinct habitable world of a nearby system (chosen deterministically from the seed with the existing generator and
 * suitability model; no native civilization there), era-appropriate for a late joiner (see MultiplayerRules.lateJoin).
 * Space missions / infrastructure / settlements already carry `civId`; their stepping must use the owner civ.
 * Knowledge (bodies, galaxy records, life discoveries) is ONE shared pool in this design (observations are published
 * science — documented trade-off; `rules.sharedKnowledge` states it). Views are computed from a viewer's perspective
 * with `sim.viewerState(state, civId)` (same objects, `player` replaced), so existing views work for any slot.
 *
 * Controllers. 'human' = a connected player commands it; 'caretaker' = claimed but offline (or idle): the server applies
 * `sim.caretakerCommands` (research continues, maintenance only, never war / proposals / aggressive spending);
 * 'ai' = unclaimed slot, same caretaker policy plus answering proposals by the AI rule. Changing controller is a
 * server-only command, so the stream (and replays) stay deterministic.
 *
 * Interaction between players (all real transfers through applyCommand, never client state):
 *  - proposals: trade (credits / research points / technologies both ways), treaty, peace. Created by `mp.propose`,
 *    answered by the recipient with `mp.respond`; they expire after `rules.proposalTtlYears` game years. Goods are
 *    checked at acceptance (not escrowed); an accepted trade that can no longer be paid becomes 'invalid'.
 *  - treaties (PLAYER_TREATY_DEFS): effects through the modifier pipeline (CivExt.multiplayer).
 *  - conflict: abstract, reusing the geo war pattern (tension, war score per tick, war weariness, peace by proposal);
 *    no tactical combat; impossible in cooperative mode or with a non-aggression pact / alliance in force.
 *  - score / leaderboard: from sim stats only (MultiplayerScoreView); competitive victory from VICTORY_CONDITION_DEFS.
 *
 * Fairness. Offline civs keep growing (caretaker); trailing civs get a bounded, explained catch-up modifier
 * (rules.catchUp; effects through CivExt.multiplayer, shown in the view); action budgets are enforced by the server per
 * player (real time) and by the sim per civ (open proposals); speed is a server rule (no client can run time faster).
 * Time. `stepMultiplayer` runs on its own fixed grid (`MultiplayerState.nextTickAge`, MP_TICK_YEARS), no rng draws
 * from state.rng (own stream), so a singleplayer game (multiplayer === null) is bit-for-bit unchanged.
 */

/** 'p1'..'p8'. 'p1' is always the Earth civilization (state.player.civId). */
export type PlayerSlotId = string;
export type PlayerController = 'human' | 'caretaker' | 'ai';
/** 'persistent' = shared rules + the server keeps running and saving while nobody is online. */
export type MultiplayerMode = 'shared' | 'competitive' | 'cooperative' | 'persistent';
export type PlayerTreatyId = 'non-aggression' | 'trade-pact' | 'research-pact' | 'alliance';
export type VictoryConditionId = 'score-at-year' | 'first-interstellar-colony' | 'kardashev' | 'cooperative-goals';

export interface SpeedPolicy {
  /** 'fixed' = always `level`; 'host' = the host (slot p1) sets it; 'vote' = median of the online players' votes. */
  policy: 'fixed' | 'host' | 'vote';
  level: SpeedLevel;
  /** Highest level anyone may set or vote for. */
  maxLevel: SpeedLevel;
  /** Pause while no human player is online (false in 'persistent' mode: the world goes on). */
  pauseWhenEmpty: boolean;
}

export interface CaretakerPolicy {
  /** Keep researching (picks the cheapest available technology when idle). */
  research: boolean;
  /** Most of the treasury the caretaker may commit to civil upgrades per game year (0 = none). Never war, proposals or launches. */
  maxSpendShare: number;
  /** Minutes without a message after which a connected player counts as idle (caretaker takes over). 0 = never. */
  idleMinutes: number;
  /**
   * Server: real hours a claimed slot's player may stay away before the slot is released (the civ stays, run by the
   * AI, and anyone may claim it). 0 = never. Absent in worlds saved before it existed → 72 (persistent) / 168.
   */
  releaseAfterHours?: number;
}

export interface CatchUpRules {
  enabled: boolean;
  /** Largest bonus, e.g. 0.25 = +25 % research rate and income. */
  maxBonus: number;
  /** Score share of the leader (0..1) at or below which the bonus is full; linear to 0 at share 1. */
  fullBelowShare: number;
}

export interface ActionBudgetRules {
  /** Server: commands per real minute per player (token bucket) and burst size. */
  commandsPerMinute: number;
  burst: number;
  /** Server: chat lines per real minute per player. */
  chatPerMinute: number;
  /** Sim: open proposals a civ may have outstanding at once. */
  maxOpenProposals: number;
}

/** Stored with the state (a world remembers its rules). Chosen at world creation; `defaultRules(mode)` gives the presets. */
export interface MultiplayerRules {
  mode: MultiplayerMode;
  maxPlayers: number;
  speed: SpeedPolicy;
  caretaker: CaretakerPolicy;
  catchUp: CatchUpRules;
  budget: ActionBudgetRules;
  /** Player-vs-player war possible (false in cooperative). */
  pvpConflict: boolean;
  /** Knowledge is always one pool in this design (state.bodies is global; stated in the lobby as a fact). Fixed true. */
  sharedKnowledge: true;
  /** Late joiners: their civ starts at the era of the weakest active player civ (never above the leader's). */
  lateJoin: 'weakest-era';
  /** Game years until an unanswered proposal expires (at least `proposalMinRealSeconds` of real time, see below). */
  proposalTtlYears: number;
  /**
   * Real seconds a proposal stays open at least, even at the fastest speed the rules allow: the lifetime in game years is
   * max(proposalTtlYears, this × the years per real second at rules.speed.maxLevel in the era of slot p1), fixed when
   * the proposal is made (deterministic: the sim never reads a clock). Absent in worlds saved before it existed → 180.
   */
  proposalMinRealSeconds?: number;
  /**
   * Most a civilization may RECEIVE net through accepted trades per game year, as a share of its own yearly output:
   * credits against its GDP, research points and technologies (at their cost) against its research rate (the two
   * shares add up). Bounds what extra slots run by one person can feed a main civ. null = no cap. Absent in worlds
   * saved before it existed → 0.1 in 'competitive', null otherwise (`transferCapOf`).
   */
  transferCap?: number | null;
  /** Competitive / cooperative victory; empty = open-ended. */
  victory: { id: VictoryConditionId; target: number }[];
  /** Server: save interval (real seconds) for persistent worlds; 0 = only on shutdown / empty. */
  saveIntervalSec: number;
}

export interface PlayerSlotState {
  id: PlayerSlotId;
  /** null until the slot's civilization is founded (only 'p1' exists from game creation). */
  civId: CivId | null;
  /** Display name of the player who claimed it (sanitised by the server); null = unclaimed. */
  playerName: string | null;
  controller: PlayerController;
  /** Game age the slot was first claimed / its civ founded / last commanded by a human. */
  claimedAge: Years | null;
  foundedAge: Years | null;
  lastHumanAge: Years | null;
  homeSystemId: SystemId | null;
  homeBodyId: BodyId | null;
  /**
   * Space stages this slot's civilization has reached, by age (stage number as key, like SpaceState.stageAges, which
   * stays the record of the home civilization p1). Absent until the first stage; never set on p1.
   */
  stageAges?: Record<string, Years>;
  /** Net trade inflow of this slot's civ in the current one-year window (share of its yearly output; rules.transferCap). */
  tradeInflow?: { since: Years; share: number };
}

export interface PlayerTradeBundle {
  /** ¤ from the giver's treasury. */
  credits: number;
  /** Research points into the receiver's active technology (taken from the giver's active technology progress). */
  research: number;
  /** Technologies the giver has and the receiver lacks (granted if their prerequisites are met at acceptance). */
  techs: TechId[];
}

export type PlayerProposalTerms =
  | { kind: 'trade'; give: PlayerTradeBundle; get: PlayerTradeBundle }
  | { kind: 'treaty'; treaty: PlayerTreatyId }
  | { kind: 'peace' };

export type PlayerProposalStatus = 'open' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'invalid';

export interface PlayerProposalState {
  id: number;
  from: CivId;
  to: CivId;
  terms: PlayerProposalTerms;
  createdAge: Years;
  expiresAge: Years;
  status: PlayerProposalStatus;
  resolvedAge: Years | null;
  /** Why it became 'invalid' (e.g. "Not enough credits"). */
  note?: string;
}

export interface PlayerWarState {
  /** Who declared it. */
  aggressor: CivId;
  since: Years;
  /** −1..1 from the aggressor's side; drives the outcome like geo wars (war score per tick). */
  score: number;
}

/** Between two player civilizations; key `playerPairKey(a, b)` (ids sorted, joined by '|'). */
export interface PlayerRelationState {
  a: CivId;
  b: CivId;
  /** 0..1 */
  tension: number;
  /** 0..1, raised by honoured treaties / trades, lowered by revocations and wars. */
  trust: number;
  treaties: { id: PlayerTreatyId; since: Years }[];
  war: PlayerWarState | null;
  /** Lifetime totals of goods that changed hands (for the players panel). */
  traded: { credits: number; research: number; techs: number };
}

export interface PlayerTreatyDef {
  id: PlayerTreatyId;
  name: string;
  icon: IconId;
  description: string;
  requires: PlayerTreatyId[];
  /** Effects on BOTH civilizations while in force (modifier pipeline via CivExt.multiplayer). */
  effects: EffectDef[];
  /** Multiplier on tension growth between them while in force. */
  tensionFactor: number;
  /** Modes in which it can be proposed. */
  modes: MultiplayerMode[];
}

export interface VictoryConditionDef {
  id: VictoryConditionId;
  name: string;
  description: string;
  /** What `target` means (e.g. "calendar year", "Kardashev level"). */
  targetLabel: string;
  modes: MultiplayerMode[];
}

export interface MultiplayerVictoryState {
  conditionId: VictoryConditionId;
  age: Years;
  /** Winning civ; null with 'cooperative-goals' (everyone wins). */
  winner: CivId | null;
}

export interface MultiplayerState {
  rules: MultiplayerRules;
  slots: PlayerSlotState[];
  relations: Record<string, PlayerRelationState>;
  /** Open and recently resolved proposals (sim builder bounds the resolved ones, newest ~40 kept). Oldest first. */
  proposals: PlayerProposalState[];
  nextProposalId: number;
  victory: MultiplayerVictoryState | null;
  /** Fixed grid of `stepMultiplayer`. */
  nextTickAge: Years;
  /** Own random stream (seeded from the game). */
  rng: [number, number, number, number];
}

export type MultiplayerCommand =
  /* ---- issued by players (the server checks civId = the sender's slot civ) ---- */
  | { type: 'mp.propose'; civId: CivId; to: CivId; terms: PlayerProposalTerms }
  | { type: 'mp.respond'; civId: CivId; proposalId: number; accept: boolean }
  | { type: 'mp.withdraw'; civId: CivId; proposalId: number }
  | { type: 'mp.treaty.revoke'; civId: CivId; other: CivId; treaty: PlayerTreatyId }
  | { type: 'mp.war.declare'; civId: CivId; target: CivId }
  /* ---- server-only (never accepted from a client; see SERVER_ONLY_COMMANDS in src/net/protocol.ts) ----
   * civId is the host civ (state.player.civId) for routing; the slot is the subject. */
  /** Claim an unclaimed slot for a player (founds its civ if needed, era-appropriate). */
  | { type: 'mp.admin.claim'; civId: CivId; slotId: PlayerSlotId; playerName: string }
  /** Release a slot (back to 'ai'). */
  | { type: 'mp.admin.release'; civId: CivId; slotId: PlayerSlotId }
  /** Presence change: 'human' when the owner is online and active, 'caretaker' when offline / idle. */
  | { type: 'mp.admin.control'; civId: CivId; slotId: PlayerSlotId; controller: PlayerController };

/* ---- Phase 8 views ---- */

export interface MultiplayerScoreBreakdown {
  /** Each 0..∞ points; total = sum. Sources: population (log), GDP (log), technologies, space stage, Kardashev, colonies. */
  population: number;
  economy: number;
  science: number;
  space: number;
  energy: number;
  colonies: number;
  total: number;
}

export interface LeaderboardEntryView {
  slotId: PlayerSlotId;
  civId: CivId;
  civName: string;
  playerName: string | null;
  controller: PlayerController;
  rank: number;
  score: MultiplayerScoreBreakdown;
  /** Share of the leader's total (0..1). */
  shareOfLeader: number;
  /** Catch-up bonus currently applied (0..maxBonus) and the sentence explaining it. */
  catchUp: number;
  catchUpText: string;
}

export interface VictoryProgressView {
  id: VictoryConditionId;
  name: string;
  description: string;
  target: number;
  targetLabel: string;
  /** Per civ, 0..1 toward the target. */
  progress: { civId: CivId; value: number; fraction: number }[];
}

export interface LeaderboardView {
  mode: MultiplayerMode;
  entries: LeaderboardEntryView[];
  victory: VictoryProgressView[];
  winner: MultiplayerVictoryState | null;
}

export interface PlayerProposalView {
  id: number;
  from: CivId;
  fromName: string;
  to: CivId;
  toName: string;
  terms: PlayerProposalTerms;
  /** Generated text of the terms (numbers formatted by the UI from `terms`). */
  summary: string;
  status: PlayerProposalStatus;
  createdAge: Years;
  expiresAge: Years;
  /** For the recipient: whether accepting is possible now and why not. */
  canAccept: boolean;
  blocker: string | null;
}

export interface PlayerCivView {
  slotId: PlayerSlotId;
  civId: CivId;
  civName: string;
  playerName: string | null;
  controller: PlayerController;
  homeSystemId: SystemId;
  homeBodyId: BodyId;
  era: EraId;
  population: number;
  gdp: number;
  /** Relation with the viewer (null for the viewer's own civ). */
  relation: {
    tension: number;
    trust: number;
    treaties: PlayerTreatyId[];
    atWar: boolean;
    /** Treaties the viewer could propose now. */
    proposable: PlayerTreatyId[];
    canDeclareWar: boolean;
    warBlocker: string | null;
  } | null;
}

