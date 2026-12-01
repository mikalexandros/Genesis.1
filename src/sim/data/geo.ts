/**
 * Geopolitics data: world regions, forms of government, the blocs and disputes of the present
 * day, and the tuning constants of the nation model.
 *
 * Everything about the present-day world here (bloc membership, which disputes exist and how
 * severe they are) is an APPROXIMATION from general knowledge of the mid-2020s, simplified to
 * what the model can use. It is a starting condition, not a statement about day-to-day events:
 * the simulation takes over from the first tick.
 */
import type { GovernmentType, TechId } from '../types';

/* ------------------------------------------------------------------ regions */

export interface RegionSpec {
  id: string;
  name: string;
  /** Name of the regional culture that forms here in games that begin before the modern era. */
  culture: string;
  /**
   * Rough share of the world's people living here around the time of the first cities
   * (c. 4000–3000 BCE; scholarly estimates differ by a factor of two — only the proportions are used).
   */
  ancientShare: number;
  /** 0..1 how early farming, cities and metallurgy took hold here relative to the leading regions. */
  ancientTech: number;
}

export const REGIONS: readonly RegionSpec[] = [
  { id: 'NAM', name: 'North America', culture: 'Peoples of North America', ancientShare: 2, ancientTech: 0.3 },
  { id: 'MES', name: 'Mesoamerica & Caribbean', culture: 'Mesoamerican cultures', ancientShare: 4, ancientTech: 0.5 },
  { id: 'AND', name: 'Andes', culture: 'Andean cultures', ancientShare: 3, ancientTech: 0.5 },
  { id: 'AMZ', name: 'Amazonia & La Plata', culture: 'Peoples of Amazonia', ancientShare: 2, ancientTech: 0.3 },
  { id: 'WEU', name: 'Western Europe', culture: 'Western European cultures', ancientShare: 6, ancientTech: 0.55 },
  { id: 'NEU', name: 'Northern Europe', culture: 'Nordic and Baltic peoples', ancientShare: 1, ancientTech: 0.4 },
  { id: 'EEU', name: 'Eastern Europe', culture: 'Peoples of the eastern plains', ancientShare: 4, ancientTech: 0.5 },
  { id: 'BAL', name: 'Balkans & Aegean', culture: 'Aegean cultures', ancientShare: 3, ancientTech: 0.8 },
  { id: 'ANA', name: 'Anatolia & Caucasus', culture: 'Anatolian cultures', ancientShare: 3, ancientTech: 0.9 },
  { id: 'LEV', name: 'Levant & Mesopotamia', culture: 'Mesopotamian cities', ancientShare: 8, ancientTech: 1 },
  { id: 'ARB', name: 'Arabia', culture: 'Peoples of Arabia', ancientShare: 1, ancientTech: 0.55 },
  { id: 'IRN', name: 'Iranian Plateau', culture: 'Cultures of the Iranian plateau', ancientShare: 3, ancientTech: 0.85 },
  { id: 'CAS', name: 'Central Asia', culture: 'Steppe peoples', ancientShare: 2, ancientTech: 0.55 },
  { id: 'NIL', name: 'Nile Valley', culture: 'Nile Valley kingdoms', ancientShare: 7, ancientTech: 1 },
  { id: 'MAG', name: 'Maghreb', culture: 'Peoples of the Maghreb', ancientShare: 2, ancientTech: 0.55 },
  { id: 'WAF', name: 'West Africa', culture: 'West African cultures', ancientShare: 5, ancientTech: 0.45 },
  { id: 'CAF', name: 'Central Africa', culture: 'Peoples of the Congo basin', ancientShare: 2, ancientTech: 0.35 },
  { id: 'EAF', name: 'East Africa', culture: 'Cultures of the Horn and the Great Lakes', ancientShare: 3, ancientTech: 0.45 },
  { id: 'SAF', name: 'Southern Africa', culture: 'Peoples of southern Africa', ancientShare: 1, ancientTech: 0.3 },
  { id: 'IND', name: 'South Asia', culture: 'Indus and Ganges cultures', ancientShare: 14, ancientTech: 0.95 },
  { id: 'CHN', name: 'East Asia', culture: 'Yellow River and Yangtze cultures', ancientShare: 15, ancientTech: 0.95 },
  { id: 'KOR', name: 'Korea & Japan', culture: 'Cultures of Korea and Japan', ancientShare: 2, ancientTech: 0.55 },
  { id: 'SEA', name: 'Mainland Southeast Asia', culture: 'Mekong and Irrawaddy cultures', ancientShare: 4, ancientTech: 0.55 },
  { id: 'MSE', name: 'Maritime Southeast Asia', culture: 'Island peoples of the southern seas', ancientShare: 3, ancientTech: 0.5 },
  { id: 'OCE', name: 'Oceania', culture: 'Peoples of Oceania', ancientShare: 1, ancientTech: 0.3 },
];

const REGION_BY_ID = new Map(REGIONS.map((r) => [r.id, r]));
export function regionById(id: string): RegionSpec {
  const r = REGION_BY_ID.get(id);
  if (!r) throw new Error(`Unknown region "${id}".`);
  return r;
}

/* ------------------------------------------------------------------ governments */

export interface GovernmentSpec {
  id: GovernmentType;
  code: string;
  name: string;
  /** Stability of a poor country under this form of government, and what development adds. */
  stabilityBase: number;
  stabilitySlope: number;
  /** 0..1 political openness; nations far apart on this scale distrust each other. */
  openness: number;
  /** Pre-modern form (cultures phase). */
  archaic: boolean;
}

export const GOVERNMENTS: readonly GovernmentSpec[] = [
  { id: 'democracy', code: 'D', name: 'Democracy', stabilityBase: 0.5, stabilitySlope: 0.4, openness: 1, archaic: false },
  { id: 'hybrid', code: 'H', name: 'Hybrid regime', stabilityBase: 0.42, stabilitySlope: 0.3, openness: 0.6, archaic: false },
  { id: 'authoritarian', code: 'A', name: 'Authoritarian state', stabilityBase: 0.46, stabilitySlope: 0.25, openness: 0.2, archaic: false },
  { id: 'one-party', code: 'C', name: 'One-party state', stabilityBase: 0.55, stabilitySlope: 0.25, openness: 0.15, archaic: false },
  { id: 'monarchy', code: 'M', name: 'Monarchy', stabilityBase: 0.52, stabilitySlope: 0.28, openness: 0.3, archaic: false },
  { id: 'military', code: 'J', name: 'Military government', stabilityBase: 0.3, stabilitySlope: 0.15, openness: 0.15, archaic: false },
  { id: 'theocracy', code: 'T', name: 'Theocracy', stabilityBase: 0.42, stabilitySlope: 0.15, openness: 0.15, archaic: false },
  { id: 'transitional', code: 'X', name: 'Transitional government', stabilityBase: 0.2, stabilitySlope: 0.15, openness: 0.5, archaic: false },
  { id: 'chiefdoms', code: 'c', name: 'Chiefdoms', stabilityBase: 0.45, stabilitySlope: 0.15, openness: 0.5, archaic: true },
  { id: 'city-states', code: 's', name: 'City-states', stabilityBase: 0.45, stabilitySlope: 0.2, openness: 0.6, archaic: true },
  { id: 'kingdom', code: 'k', name: 'Kingdom', stabilityBase: 0.5, stabilitySlope: 0.2, openness: 0.35, archaic: true },
  { id: 'empire', code: 'e', name: 'Empire', stabilityBase: 0.5, stabilitySlope: 0.2, openness: 0.25, archaic: true },
];

const GOV_BY_ID = new Map(GOVERNMENTS.map((g) => [g.id, g]));
const GOV_BY_CODE = new Map(GOVERNMENTS.map((g) => [g.code, g]));
export function governmentSpec(id: GovernmentType): GovernmentSpec {
  return GOV_BY_ID.get(id) ?? GOVERNMENTS[1];
}
export function governmentByCode(code: string): GovernmentSpec {
  return GOV_BY_CODE.get(code) ?? GOVERNMENTS[1];
}

/* ------------------------------------------------------------------ the present-day world */

export interface BlocSpec { name: string; kind: 'military' | 'economic'; members: string }

/** Simplified membership of the main blocs and defence pacts of the mid-2020s. */
export const PRESENT_BLOCS: readonly BlocSpec[] = [
  { name: 'NATO', kind: 'military', members: 'USA CAN GBR FRA DEU ITA ESP PRT BEL NLD LUX NOR DNK ISL TUR GRC POL CZE SVK HUN ROU BGR EST LVA LTU SVN HRV ALB MNE MKD FIN SWE' },
  { name: 'CSTO', kind: 'military', members: 'RUS BLR KAZ KGZ TJK' },
  { name: 'US–Japan Alliance', kind: 'military', members: 'USA JPN' },
  { name: 'US–South Korea Alliance', kind: 'military', members: 'USA KOR' },
  { name: 'ANZUS', kind: 'military', members: 'USA AUS NZL' },
  { name: 'US–Philippines Defence Treaty', kind: 'military', members: 'USA PHL' },
  { name: 'China–North Korea Treaty', kind: 'military', members: 'CHN PRK' },
  { name: 'Alliance of Sahel States', kind: 'military', members: 'MLI BFA NER' },
  { name: 'European Union', kind: 'economic', members: 'AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE' },
  { name: 'USMCA', kind: 'economic', members: 'USA CAN MEX' },
  { name: 'Mercosur', kind: 'economic', members: 'BRA ARG PRY URY BOL' },
  { name: 'ASEAN', kind: 'economic', members: 'IDN MYS PHL SGP THA VNM BRN KHM LAO MMR TLS' },
  { name: 'Gulf Cooperation Council', kind: 'economic', members: 'SAU ARE QAT KWT OMN BHR' },
  { name: 'Eurasian Economic Union', kind: 'economic', members: 'RUS BLR KAZ KGZ ARM' },
  { name: 'ECOWAS', kind: 'economic', members: 'BEN CIV GMB GHA GIN GNB LBR NGA SEN SLE TGO CPV' },
  { name: 'East African Community', kind: 'economic', members: 'KEN TZA UGA RWA BDI SSD COD SOM' },
  { name: 'Southern African Customs Union', kind: 'economic', members: 'ZAF NAM BWA LSO SWZ' },
];

export interface StandingSpec {
  a: string;
  b: string;
  /** 0..1 severity of a territorial dispute (0 = none). */
  dispute?: number;
  name?: string;
  /** -1..1 standing sympathy (+) or antipathy (−) beyond what current facts explain. */
  affinity?: number;
}

/** Territorial disputes and standing rivalries of the mid-2020s, with rough severities. */
export const PRESENT_STANDINGS: readonly StandingSpec[] = [
  { a: 'RUS', b: 'UKR', dispute: 0.95, name: 'Crimea and the Donbas', affinity: -0.5 },
  { a: 'RUS', b: 'GEO', dispute: 0.5, name: 'Abkhazia and South Ossetia', affinity: -0.2 },
  { a: 'RUS', b: 'MDA', dispute: 0.35, name: 'Transnistria' },
  { a: 'RUS', b: 'JPN', dispute: 0.3, name: 'the southern Kuril Islands' },
  { a: 'IND', b: 'PAK', dispute: 0.7, name: 'Kashmir', affinity: -0.3 },
  { a: 'IND', b: 'CHN', dispute: 0.4, name: 'the Himalayan border' },
  { a: 'CHN', b: 'TWN', dispute: 0.8, name: 'the status of Taiwan', affinity: -0.2 },
  { a: 'CHN', b: 'JPN', dispute: 0.3, name: 'islands in the East China Sea', affinity: -0.15 },
  { a: 'CHN', b: 'PHL', dispute: 0.45, name: 'reefs in the South China Sea' },
  { a: 'CHN', b: 'VNM', dispute: 0.35, name: 'islands in the South China Sea' },
  { a: 'PRK', b: 'KOR', dispute: 0.7, name: 'the division of Korea', affinity: -0.4 },
  { a: 'ISR', b: 'PSE', dispute: 0.95, name: 'the Palestinian territories', affinity: -0.5 },
  { a: 'ISR', b: 'SYR', dispute: 0.45, name: 'the Golan Heights', affinity: -0.3 },
  { a: 'ISR', b: 'LBN', dispute: 0.45, name: 'the Blue Line', affinity: -0.3 },
  { a: 'ISR', b: 'IRN', affinity: -0.9 },
  { a: 'SAU', b: 'IRN', affinity: -0.4 },
  { a: 'SAU', b: 'YEM', dispute: 0.4, name: 'the northern Yemeni border', affinity: -0.2 },
  { a: 'ARM', b: 'AZE', dispute: 0.5, name: 'the Karabakh border', affinity: -0.5 },
  { a: 'GRC', b: 'TUR', dispute: 0.3, name: 'the Aegean' },
  { a: 'CYP', b: 'TUR', dispute: 0.5, name: 'northern Cyprus', affinity: -0.3 },
  { a: 'SRB', b: 'XKX', dispute: 0.6, name: 'the status of Kosovo', affinity: -0.3 },
  { a: 'MAR', b: 'DZA', dispute: 0.45, name: 'Western Sahara', affinity: -0.3 },
  { a: 'SDN', b: 'SSD', dispute: 0.4, name: 'Abyei' },
  { a: 'ETH', b: 'ERI', dispute: 0.45, name: 'the Badme border', affinity: -0.2 },
  { a: 'ETH', b: 'EGY', dispute: 0.35, name: 'the waters of the Nile' },
  { a: 'ETH', b: 'SOM', dispute: 0.3, name: 'access to the sea' },
  { a: 'COD', b: 'RWA', dispute: 0.6, name: 'the Kivu borderlands', affinity: -0.3 },
  { a: 'VEN', b: 'GUY', dispute: 0.5, name: 'the Essequibo' },
  { a: 'GBR', b: 'ARG', dispute: 0.25, name: 'the Falkland Islands' },
  { a: 'AFG', b: 'PAK', dispute: 0.45, name: 'the Durand Line' },
  { a: 'KGZ', b: 'TJK', dispute: 0.25, name: 'the Fergana border' },
  { a: 'THA', b: 'KHM', dispute: 0.35, name: 'the Preah Vihear border' },
  { a: 'BOL', b: 'CHL', dispute: 0.2, name: 'access to the Pacific' },
  { a: 'USA', b: 'CHN', affinity: -0.2 },
  { a: 'USA', b: 'RUS', affinity: -0.45 },
  { a: 'USA', b: 'IRN', affinity: -0.6 },
  { a: 'USA', b: 'PRK', affinity: -0.6 },
  { a: 'USA', b: 'CUB', affinity: -0.4 },
  { a: 'USA', b: 'VEN', affinity: -0.4 },
  { a: 'USA', b: 'ISR', affinity: 0.5 },
  { a: 'USA', b: 'TWN', affinity: 0.4 },
  { a: 'USA', b: 'SAU', affinity: 0.3 },
  { a: 'USA', b: 'IND', affinity: 0.15 },
  { a: 'RUS', b: 'CHN', affinity: 0.35 },
  { a: 'RUS', b: 'IRN', affinity: 0.3 },
  { a: 'RUS', b: 'PRK', affinity: 0.4 },
  { a: 'RUS', b: 'POL', affinity: -0.4 },
  { a: 'RUS', b: 'GBR', affinity: -0.4 },
  { a: 'RUS', b: 'DEU', affinity: -0.25 },
  { a: 'RUS', b: 'FRA', affinity: -0.25 },
  { a: 'CHN', b: 'PAK', affinity: 0.45 },
  { a: 'CHN', b: 'IND', affinity: -0.1 },
  { a: 'CHN', b: 'AUS', affinity: -0.1 },
  { a: 'JPN', b: 'KOR', affinity: 0.05 },
];

/* ------------------------------------------------------------------ unlocking */

/** The technology with which the first states — and so geopolitics — appear. */
export const GEO_UNLOCK_TECH: TechId = 'cities';
/** From this technology on, every power is in contact with every other. */
export const GEO_GLOBAL_TECH: TechId = 'navigation';
/** Scientific partnerships need institutions of science. */
export const GEO_SCIENCE_TECH: TechId = 'universities';
/** Scenarios that start with the present-day nations (the future one extrapolates them). */
export const NATION_SCENARIOS: Readonly<Record<string, 'present' | 'extrapolated'>> = { modern: 'present', future: 'extrapolated' };

/* ------------------------------------------------------------------ tuning
 * Rates are per "equivalent year": one era pace always counts as EQ_YEARS_PER_PACE equivalent
 * years, so nations move at the tempo of their era (a campaign is a few years today and a
 * generation in the bronze age), like every other duration in the game.
 */
export const EQ_YEARS_PER_PACE = 2;

/**
 * How finely geopolitics is stepped. The step budget of the whole simulation is a few
 * milliseconds per 500 years, and the present-day world has some two hundred nations and several
 * hundred relations — so from the industrial era on it is stepped coarsely and in rotation, while
 * the couple of dozen regional cultures of earlier ages are stepped finely and all at once.
 *
 * Rotation: not every pair and nation is advanced on every tick. Each is revisited every few
 * ticks and then advanced by the time that has passed (all rates are exponential relaxations, so
 * a longer step lands in the same place). What matters is revisited on every tick — pairs in
 * crisis, nations at war or under embargo; great powers and tense pairs often; the quiet long
 * tail rarely. Which rotation a pair or nation is on is decided from its state at the tick, so
 * the schedule is deterministic.
 */
export interface GeoSchedule {
  /** Era paces per tick. */
  tickPaces: number;
  /** Ticks between visits of a pair: [hot, warm, quiet]. Hot pairs are visited on every tick (1); warm must divide quiet. */
  pairStrides: readonly [number, number, number];
  /** Ticks between visits of a nation: [in crisis, great or recovering, quiet]. */
  nationStrides: readonly [number, number, number];
  /** Every nation reconsiders its alliances once in this many ticks. */
  blocStride: number;
  /** Trade and science coverage of the world are re-measured every this many ticks (the share of output at war on every tick). */
  worldStride: number;
}
/** Before the industrial era change is slow and polities are few: every one is stepped on every tick, twice per era pace. */
export const SCHEDULE_FINE: GeoSchedule = { tickPaces: 0.5, pairStrides: [1, 1, 1], nationStrides: [1, 1, 1], blocStride: 4, worldStride: 4 };
/** From the industrial era on (era pace of ten years or less): one tick per two era paces, in rotation. */
export const SCHEDULE_COARSE: GeoSchedule = { tickPaces: 2, pairStrides: [1, 8, 64], nationStrides: [1, 4, 32], blocStride: 32, worldStride: 16 };
export const COARSE_PACE_YEARS = 10;
export function scheduleFor(paceYears: number): GeoSchedule {
  return paceYears <= COARSE_PACE_YEARS ? SCHEDULE_COARSE : SCHEDULE_FINE;
}
/** A pair is hot above HOT_TENSION (or while mediated), warm above WARM_TENSION, in dispute, with a fresh grievance, or between great powers. */
export const HOT_TENSION = 0.6;
export const WARM_TENSION = 0.35;
/** A nation is "great" above this share of world output. */
export const GREAT_SHARE = 0.01;

/** Number of great powers that keep relations with each other regardless of distance. */
export const MAJOR_POWERS = 10;
/** Every nation also deals with this many of its best trade partners (gravity model). */
export const TRADE_PARTNERS = 2;

/* nation development */
export const DEV_SPAN_LOG = Math.log(200);          // output per person 200× below the frontier ⇒ development 0
export const RATE_OUTPUT = 1 / 8;                    // output per person follows its potential
export const RATE_CATCHUP = 0.008;                   // rate at which a stable, open nation closes its gap to the frontier
export const RATE_EROSION = 0.006;                   // capital lost per year in a nation in disorder
export const RATE_TECH = 1 / 25;
export const RATE_NATION_STABILITY = 1 / 8;
export const RATE_INFRA = 1 / 20;
export const RATE_MILITARY = 1 / 6;
export const RATE_READINESS = 1 / 8;
export const RATE_HEAL = 1 / 25;                     // devastation
export const RATE_WEARINESS = 1 / 12;               // exhaustion fading in peace
export const RATE_SANCTION = 1 / 5;
export const RATE_AID = 1 / 15;
export const FERTILITY_SPREAD = 0.02;                // growth gap between the least and most developed nations, before schooling narrows it
export const CROWDING_PULL = 0.006;                  // populations gravitate to where the land can feed them (migration, hunger)
export const RENT_ENERGY = 0.9;
export const RENT_MINERALS = 0.25;

/* relations */
/** Before the industrial era land is wealth and borders are vague: neighbours contest their frontiers as a matter of course. */
export const FRONTIER_FRICTION = 0.3;
export const FRICTION_BEFORE_ERA = 5;
export const RATE_OPINION = 1 / 12;
export const RATE_TENSION = 1 / 6;
export const RATE_GRIEVANCE = 1 / 30;
export const RATE_MEDIATION = 1 / 8;
export const TRUCE_EQ_YEARS = 16;

/* AI diplomacy: opinion thresholds, and chances per two equivalent years once the conditions hold */
export const AI_TRADE_OPINION = 0.1;
export const AI_TRADE_END = -0.25;
export const AI_SCIENCE_OPINION = 0.3;
export const AI_SCIENCE_END = -0.15;
export const AI_SCIENCE_TECH = 0.35;
export const AI_TRADE = 0.1;
export const AI_SCIENCE = 0.07;
export const AI_CANCEL = 0.25;
export const AI_SETTLE = 0.06;
export const AI_DISPUTE = 0.006;
/** …and how much likelier a border dispute is while frontiers are contested. */
export const AI_DISPUTE_FRICTION = 4;
export const AI_INCIDENT = 0.08;
/* alliances: chances per eight equivalent years for a nation that has reason to act */
export const AI_JOIN = 0.2;
export const AI_FOUND = 0.1;
export const AI_LEAVE = 0.25;
export const MAX_BLOCS_PER_KIND = 28;

/* war */
export const WAR_RATE = 0.03;                        // per equivalent year at tension 1 between unrestrained neighbours
export const WAR_TENSION_ONSET = 0.6;
/* The following are per two equivalent years of fighting; a campaign (one tick) scales them by its length. */
export const WAR_FRONT_RATE = 0.3;                   // front movement at overwhelming advantage
export const WAR_NOISE = 0.1;                        // fortunes of war
export const WAR_LOSS_RATE = 0.001;                  // share of the people engaged that is lost at full intensity
export const WAR_DAMAGE = 0.09;                      // devastation on the soil fought over
export const WAR_WEARINESS = 0.1;                    // exhaustion
export const WAR_HISTORY = 16;                       // finished wars kept
export const NEWS_MAX = 160;                         // geopolitical events kept in GeoState.news
export const WAR_BATTLES_KEPT = 8;

/* what the world does to the civilization */
export const WORLD_TRADE_GAIN = 0.05;                // productivity at full trade integration vs. none
export const WORLD_SCIENCE_GAIN = 0.06;              // research at full scientific cooperation vs. none
export const WORLD_WAR_OUTPUT = 0.1;                 // productivity lost when the whole world is at war
export const WORLD_WAR_STABILITY = 0.1;              // stability points lost when the whole world is at war
export const WORLD_QUANTUM = 0.005;                  // effects are updated in steps of this size

/* player actions: cost as a share of world GDP, scaled by the size of the nations involved */
export const COST_SHARE = 0.0015;
export const ACCEPT_TRADE = -0.05;
export const ACCEPT_SCIENCE = 0.1;
export const ACCEPT_ALLIANCE = 0.25;
export const ACCEPT_JOIN = 0.15;
export const MEDIATION_STRENGTH = 0.6;
export const SUPPORT_STEP = 0.5;
export const AID_STEP = 0.5;
export const EMBARGO_STRENGTH = 0.6;
