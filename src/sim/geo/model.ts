/**
 * Geopolitics model: runtime indexes over GeoState, the formulas shared by the step and the
 * views (so a number shown to the player is the number the simulation uses), and construction of
 * the world's nations for each kind of game.
 */
import * as mathLib from '../../core/math';
import type { CivState, GameState, GeoState, NationId, NationState, PairState, TerritoryId } from '../types';
import { PAIR_NEIGHBOUR, PAIR_PARTNERS, PAIR_POWERS } from '../types';
import * as erasData from '../data/eras';
import * as geoData from '../data/geo';
import { civStats } from '../stats/modifiers';
import { TERRITORIES, distanceKm, territory } from './catalog';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, clamp01, smoothstep } = mathLib;
const { eraById } = erasData;
const G = { ...geoData };
const { governmentSpec, regionById, REGIONS } = geoData;

/* ------------------------------------------------------------------ runtime index */

export interface Info {
  n: number;
  lat: Float64Array;
  lon: Float64Array;
  energy: Float64Array;
  minerals: Float64Array;
  arable: Float64Array;
  water: Float64Array;
  terrain: Float64Array;
  coastal: Uint8Array;
  nuclear: Uint8Array;
  /** Political openness of each nation's form of government (refreshed by `invalidateInfo` when a government changes). */
  openness: Float64Array;
  index: Map<NationId, number>;
  /** Owner (nation index) of every claimed territory. */
  owner: Map<TerritoryId, number>;
  /** Pair indices per nation. */
  pairsOf: number[][];
  pairAt: Map<number, number>;
  pairCount: number;
  /** Bloc membership masks (see blocMasks); null until asked for or after `touchBlocs`. */
  masks: [Int32Array, Int32Array, Int32Array] | null;
  /** Lazily filled great-circle distances between seats (n×n, NaN = not computed yet). */
  dist: Float64Array;
}

const INFO = new WeakMap<GeoState, Info>();
const KEY = 4096;

export function invalidateInfo(geo: GeoState): void {
  INFO.delete(geo);
}

export function infoOf(geo: GeoState): Info {
  let info = INFO.get(geo);
  if (info && info.pairCount === geo.pairs.length && info.n === geo.nations.length) return info;
  const n = geo.nations.length;
  info = {
    n, lat: new Float64Array(n), lon: new Float64Array(n), energy: new Float64Array(n), minerals: new Float64Array(n),
    arable: new Float64Array(n), water: new Float64Array(n), terrain: new Float64Array(n), coastal: new Uint8Array(n),
    nuclear: new Uint8Array(n), openness: new Float64Array(n), index: new Map(), owner: new Map(), pairsOf: [], pairAt: new Map(), pairCount: geo.pairs.length, masks: null,
    dist: new Float64Array(n * n).fill(NaN),
  };
  for (let i = 0; i < n; i++) {
    const nation = geo.nations[i];
    info.index.set(nation.id, i);
    info.openness[i] = governmentSpec(nation.government).openness;
    info.pairsOf.push([]);
    let area = 0;
    for (const id of nation.cells) {
      const t = territory(id);
      info.owner.set(id, i);
      const w = Math.max(1, t.areaKm2);
      area += w;
      info.energy[i] += t.energy * w;
      info.minerals[i] += t.minerals * w;
      info.arable[i] += t.arable * w;
      info.water[i] += t.water * w;
      info.terrain[i] += t.terrain * w;
      if (!t.landlocked) info.coastal[i] = 1;
      if (t.nuclear && geo.phase === 'nations' && !t.owner) info.nuclear[i] = 1;
    }
    if (area > 0) {
      info.energy[i] /= area; info.minerals[i] /= area; info.arable[i] /= area; info.water[i] /= area; info.terrain[i] /= area;
    }
    const seat = territory(nation.cells[0]);
    info.lat[i] = seat.lat;
    info.lon[i] = seat.lon;
  }
  for (let p = 0; p < geo.pairs.length; p++) {
    const pair = geo.pairs[p];
    info.pairsOf[pair.a].push(p);
    info.pairsOf[pair.b].push(p);
    info.pairAt.set(pair.a * KEY + pair.b, p);
  }
  INFO.set(geo, info);
  return info;
}

export function nationIndex(geo: GeoState, id: NationId): number {
  return infoOf(geo).index.get(id) ?? -1;
}

export function pairIndex(geo: GeoState, i: number, j: number): number {
  if (i === j) return -1;
  return infoOf(geo).pairAt.get(i < j ? i * KEY + j : j * KEY + i) ?? -1;
}

export function distanceBetween(info: Info, i: number, j: number): number {
  const k = i * info.n + j;
  let d = info.dist[k];
  if (d !== d) {
    d = distanceKm(info.lat[i], info.lon[i], info.lat[j], info.lon[j]);
    info.dist[k] = d;
    info.dist[j * info.n + i] = d;
  }
  return d;
}

/* ------------------------------------------------------------------ global context */

/** What the civilization as a whole contributes to every nation's conditions. */
export interface Ctx {
  gdp: number;
  population: number;
  eraIndex: number;
  pace: number;
  /** 0..1 how far the demographic transition is possible at all (public health). */
  modernity: number;
  /** 0..1 the civilization's education index: schooling narrows the gap between nations' birth rates. */
  education: number;
  urbanisation: number;
  fossilLeft: number;
  mineralLeft: number;
  /** 0..1 how much the world economy still runs on fossil fuel. */
  fossilDemand: number;
  /** 0..1 how much the economy runs on mined materials. */
  mineralDemand: number;
  pollution: number;
  anomalyC: number;
  seaLevelM: number;
  stability: number;
  /** 0 or FRONTIER_FRICTION: how much neighbours contest their frontiers in this era. */
  friction: number;
  /** Output per person of the frontier nation relative to the world mean. */
  yLead: number;
  totalLand: number;
  scienceOpen: boolean;
}

export function contextOf(geo: GeoState, civ: CivState): Ctx {
  const era = eraById(civ.era);
  return {
    gdp: civ.derived.gdp, population: civ.population, eraIndex: era.index, pace: era.paceYears,
    modernity: smoothstep(0.35, 0.7, civ.indices.health), education: civ.indices.education, urbanisation: civ.society.urbanisation,
    fossilLeft: 1 - civ.resources.fossilDepletion, mineralLeft: 1 - civ.resources.mineralDepletion,
    fossilDemand: clamp01(civStats(civ).fossil), mineralDemand: era.index >= 5 ? 1 : 0.3,
    pollution: civ.environment.pollution, anomalyC: civ.environment.climateAnomalyC, seaLevelM: civ.environment.seaLevelM,
    stability: civ.indices.stability, friction: era.index < G.FRICTION_BEFORE_ERA ? G.FRONTIER_FRICTION : 0, yLead: geo.world.frontier, totalLand: geo.world.land,
    scienceOpen: civ.research.completed.includes(G.GEO_SCIENCE_TECH),
  };
}

/** Share of world output whose richest producers define the frontier. */
const FRONTIER_SHARE = 0.15;

/**
 * The frontier: the richest nations that together produce FRONTIER_SHARE of world output. Returns
 * their output per person (relative to the world mean) and their capital (weighted by output).
 */
export function frontierOf(geo: GeoState): { income: number; capital: number } {
  const nations = geo.nations;
  const n = nations.length;
  const y = new Float64Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    y[i] = nations[i].gdpShare / nations[i].popShare;
    if (y[i] > top) top = y[i];
  }
  // Take nations from the richest down until they account for the frontier's share of world output.
  let gdp = 0, pop = 0, capital = 0, below = top;
  for (let guard = 0; guard < n && gdp < FRONTIER_SHARE; guard++) {
    let next = -1, best = -1;
    for (let i = 0; i < n; i++) if (y[i] > best && (y[i] < below || (y[i] === below && guard === 0))) { best = y[i]; next = i; }
    if (next < 0) break;
    // Every nation at exactly this level joins together (ties are rare).
    for (let i = 0; i < n; i++) if (y[i] === best) { gdp += nations[i].gdpShare; pop += nations[i].popShare; capital += nations[i].gdpShare * nations[i].capital; }
    below = best;
  }
  return pop > 0 && gdp > 0 ? { income: gdp / pop, capital: capital / gdp } : { income: 1, capital: 1 };
}

/** Per-nation aggregates over its relations. */
export interface Links {
  /** 0..1 share of a nation's relations covered by trade agreements. */
  trade: Float64Array;
  /** 0..1 scientific partnerships (saturating). */
  science: Float64Array;
  /** Highest technology level among its partners. */
  partnerTech: Float64Array;
  /** Highest tension it is under. */
  threat: Float64Array;
}

export function linksOf(geo: GeoState, info: Info): Links {
  const n = info.n;
  const trade = new Float64Array(n), science = new Float64Array(n), partnerTech = new Float64Array(n), threat = new Float64Array(n);
  const nations = geo.nations;
  for (const pair of geo.pairs) {
    const a = pair.a, b = pair.b;
    if (pair.trade && !nations[a].embargo && !nations[b].embargo) {
      trade[a]++; trade[b]++;
      if (nations[b].tech > partnerTech[a]) partnerTech[a] = nations[b].tech;
      if (nations[a].tech > partnerTech[b]) partnerTech[b] = nations[a].tech;
    }
    if (pair.science) { science[a]++; science[b]++; }
    if (pair.tension > threat[a]) threat[a] = pair.tension;
    if (pair.tension > threat[b]) threat[b] = pair.tension;
  }
  for (let i = 0; i < n; i++) {
    const count = info.pairsOf[i].length;
    trade[i] = count ? trade[i] / count : 0;
    science[i] = Math.min(1, science[i] / 4);
  }
  return { trade, science, partnerTech, threat };
}

/** The Links of one nation only: out = [trade, science, partnerTech, threat]. */
export function nationLinks(geo: GeoState, info: Info, i: number, out: Float64Array): void {
  const list = info.pairsOf[i], pairs = geo.pairs, nations = geo.nations;
  let trade = 0, science = 0, partnerTech = 0, threat = 0;
  for (let k = 0; k < list.length; k++) {
    const pair = pairs[list[k]];
    const other = nations[pair.a === i ? pair.b : pair.a];
    if (pair.trade && !other.embargo && !nations[i].embargo) {
      trade++;
      if (other.tech > partnerTech) partnerTech = other.tech;
    }
    if (pair.science) science++;
    if (pair.tension > threat) threat = pair.tension;
  }
  out[0] = list.length ? trade / list.length : 0;
  out[1] = science < 4 ? science / 4 : 1;
  out[2] = partnerTech;
  out[3] = threat;
}

/** 0..1 share of one nation's relations that are covered by a working trade agreement (the same number as Links.trade). */
export function tradeLinkOf(geo: GeoState, info: Info, i: number): number {
  const list = info.pairsOf[i];
  let count = 0;
  for (const p of list) {
    const pair = geo.pairs[p];
    if (pair.trade && !geo.nations[pair.a].embargo && !geo.nations[pair.b].embargo) count++;
  }
  return list.length ? count / list.length : 0;
}

/* ------------------------------------------------------------------ nation formulas */


/** 0..1 development: where a nation's output per person stands between 1/200 of the frontier and the frontier. */
export function developmentOf(nation: NationState, ctx: Ctx): number {
  const y = nation.gdpShare / Math.max(1e-12, nation.popShare);
  return clamp01(1 + Math.log(Math.max(1e-9, y / ctx.yLead)) / G.DEV_SPAN_LOG);
}

/** A nation's land quality as settled: `landQuality` × its settlement factor. */
function landQuality1(nation: NationState, info: Info, i: number): number {
  return landQuality(nation, info, i) * nation.settlement;
}

/** How many people a nation's land can support, in arbitrary units: area × soil × water × farming technology. */
export function landQuality(nation: NationState, info: Info, i: number): number {
  return nation.landKm2 * (0.15 + info.arable[i]) * (0.4 + 0.6 * info.water[i]) * (0.5 + nation.tech);
}

/** 0..1 stress from the changing climate: heat and drought in low latitudes, the sea on the coasts. */
export function climateStress(info: Info, i: number, ctx: Ctx): number {
  const heat = clamp01(1 - Math.abs(info.lat[i]) / 45);
  return clamp01((ctx.anomalyC / 6) * (0.5 + 0.6 * heat + 0.4 * (1 - info.water[i])) + 0.05 * Math.max(0, ctx.seaLevelM) * info.coastal[i]);
}

/** Local pollution load: the planetary load, heavier where output is dense. */
export function localPollution(nation: NationState, ctx: Ctx): number {
  const density = (nation.gdpShare / Math.max(1, nation.landKm2)) * ctx.totalLand;
  return ctx.pollution * (0.5 + 0.5 * Math.min(2, Math.sqrt(density)));
}

export function environmentQuality(nation: NationState, info: Info, i: number, ctx: Ctx): number {
  return clamp01(1 - 0.6 * localPollution(nation, ctx) - 0.5 * climateStress(info, i, ctx));
}

/** Resource rents per person: endowment that is still in the ground and still in demand, shared among the people. */
export function rentOf(nation: NationState, info: Info, i: number, ctx: Ctx): number {
  const perHead = 1 / Math.sqrt(1 + (nation.popShare * ctx.population) / 5e6);
  return (G.RENT_ENERGY * info.energy[i] * ctx.fossilLeft * ctx.fossilDemand + G.RENT_MINERALS * info.minerals[i] * ctx.mineralLeft * ctx.mineralDemand) * perHead;
}

export const ECONOMY_FACTORS = ['technology', 'stability', 'infrastructure', 'resources', 'trade', 'pressure', 'environment'] as const;
export const ECONOMY_FACTOR_LABELS: Record<(typeof ECONOMY_FACTORS)[number], string> = {
  technology: 'Technology', stability: 'Stability', infrastructure: 'Infrastructure', resources: 'Resource rents',
  trade: 'Trade and access to the sea', pressure: 'Sanctions, war damage and the burden of arms', environment: 'Climate stress',
};

/** The factors of a nation's potential output per person (multiply them and by `capital`). Writes into `out`. */
export function economyFactors(nation: NationState, info: Info, i: number, ctx: Ctx, tradeLink: number, out: number[]): number {
  out[0] = Math.exp(1.2 * (nation.tech - 0.5));
  out[1] = 0.6 + 0.8 * nation.stability;
  out[2] = 0.6 + 0.8 * nation.infrastructure;
  out[3] = 1 + rentOf(nation, info, i, ctx);
  out[4] = 1 + 0.12 * tradeLink + (info.coastal[i] ? 0.04 : -0.06);
  out[5] = (1 - 0.4 * nation.sanctions) * (1 - 0.5 * nation.devastation) * (1 - 0.6 * Math.max(0, nation.milShare - 0.03));
  out[6] = 1 - 0.25 * climateStress(info, i, ctx);
  return out[0] * out[1] * out[2] * out[3] * out[4] * out[5] * out[6];
}

/**
 * How a nation's capital changes over `dt` equivalent years, as a factor. A stable nation that
 * trades closes its gap to the frontier's capital (exponentially — the closed form holds for any
 * dt); a nation in disorder loses capital; development investment adds to it.
 * `logGap` = ln(frontier capital / own capital).
 */
export function capitalGrowth(nation: NationState, tradeLink: number, logGap: number, dt: number): number {
  const order = (nation.stability - 0.4) / 0.6;
  const catchUp = order > 0 && logGap > 0 ? logGap * (1 - Math.exp(-G.RATE_CATCHUP * order * (0.5 + tradeLink) * dt)) : 0;
  const erosion = order < 0 ? G.RATE_EROSION * 1.5 * -order * dt : 0;
  // Investment fades while it works: its yield over the step is the integral of what is left of it.
  const invested = nation.aid > 0 ? (0.02 * nation.aid * (1 - Math.exp(-G.RATE_AID * dt))) / G.RATE_AID : 0;
  return Math.exp(catchUp - erosion + invested);
}

export function techTarget(nation: NationState, dev: number, scienceLink: number, partnerTech: number): number {
  const size = 0.08 * Math.log10(1 + nation.gdpShare * 1100);
  return clamp(0.15 + 0.62 * dev + size + 0.05 * scienceLink + 0.15 * Math.max(0, partnerTech - nation.tech), 0.02, 1);
}

export interface StabilityTerms { government: number; development: number; world: number; weariness: number; sanctions: number; damage: number; climate: number; aid: number }

export function stabilityTerms(nation: NationState, info: Info, i: number, ctx: Ctx, dev: number): StabilityTerms {
  const gov = governmentSpec(nation.government);
  return {
    government: gov.stabilityBase,
    development: gov.stabilitySlope * dev,
    world: 0.4 * (ctx.stability - 0.6),
    weariness: -0.35 * nation.exhaustion,
    sanctions: -0.25 * nation.sanctions,
    damage: -0.25 * nation.devastation,
    climate: -0.2 * climateStress(info, i, ctx),
    aid: 0.1 * nation.aid,
  };
}

/** The sum of `stabilityTerms` (the same terms in the same order, without building the breakdown). */
export function stabilityTarget(nation: NationState, info: Info, i: number, ctx: Ctx, dev: number): number {
  const gov = governmentSpec(nation.government);
  return clamp(gov.stabilityBase + gov.stabilitySlope * dev + 0.4 * (ctx.stability - 0.6) + -0.35 * nation.exhaustion + -0.25 * nation.sanctions
    + -0.25 * nation.devastation + -0.2 * climateStress(info, i, ctx) + 0.1 * nation.aid, 0.02, 0.98);
}

export function infrastructureTarget(nation: NationState, dev: number): number {
  return clamp01(0.2 + 0.75 * dev + 0.15 * nation.aid - 0.5 * nation.devastation);
}

export function readinessTarget(nation: NationState, dev: number): number {
  return clamp01(0.3 + 0.35 * dev + 6 * nation.milShare);
}

/** Military capability index: what is spent, multiplied by what technology and training make of it. */
export function capability(nation: NationState): number {
  return nation.gdpShare * nation.milShare * Math.exp(1.5 * nation.tech) * (0.5 + nation.readiness);
}

/** Weight of a nation in world affairs (for deciding what is news). */
export function importance(nation: NationState): number {
  return Math.max(nation.gdpShare, nation.popShare);
}

/* ------------------------------------------------------------------ relation formulas */

/**
 * Membership bit masks per nation — [military blocs, economic blocs] — and the bit of each bloc
 * (in the order of `geo.blocs`). Bits wrap around after 31 blocs of a kind (MAX_BLOCS_PER_KIND
 * keeps them apart). Cached: whoever changes `geo.blocs` or a member list must call `touchBlocs`.
 */
export function blocMasks(geo: GeoState, n: number): [Int32Array, Int32Array, Int32Array] {
  const info = infoOf(geo);
  if (info.masks && info.masks[2].length === geo.blocs.length) return info.masks;
  const mil = new Int32Array(n), eco = new Int32Array(n), bits = new Int32Array(geo.blocs.length);
  let m = 0, e = 0;
  for (let k = 0; k < geo.blocs.length; k++) {
    const bloc = geo.blocs[k];
    const mask = bloc.kind === 'military' ? mil : eco;
    const bit = 1 << ((bloc.kind === 'military' ? m++ : e++) % 31);
    bits[k] = bit;
    for (const i of bloc.members) mask[i] |= bit;
  }
  info.masks = [mil, eco, bits];
  return info.masks;
}

/** Call after any change to `geo.blocs` or to a bloc's members. */
export function touchBlocs(geo: GeoState): void {
  const info = INFO.get(geo);
  if (info) info.masks = null;
}

export interface RelationTerms {
  /** opinion */
  affinity: number; ideology: number; alliance: number; market: number; trade: number; science: number; mediation: number;
  dispute: number; grievance: number; rivalry: number; embargo: number; frontier: number;
  /** tension */
  tFrontier: number; tDispute: number; tRivalry: number; tHostility: number; tInstability: number; tWater: number; tArms: number; tAlliance: number; tTrade: number; tMediation: number;
}

/** Economic and strategic competition between two great powers of comparable weight. */
export function rivalryOf(pair: PairState, a: NationState, b: NationState, allied: boolean): number {
  if (!(pair.kind & PAIR_POWERS) || allied) return 0;
  const pa = a.gdpShare * (1 + 10 * a.milShare), pb = b.gdpShare * (1 + 10 * b.milShare);
  return 0.6 * Math.min(pa, pb) / Math.max(1e-12, Math.max(pa, pb));
}

/** Distance between two nations' forms of government on the openness scale, 0..1. */
export function opennessGap(a: NationState, b: NationState): number {
  return Math.abs(governmentSpec(a.government).openness - governmentSpec(b.government).openness);
}

/** Every term of a pair's opinion and tension targets. `gap` = opennessGap(a, b); `friction` = Ctx.friction. */
export function relationTerms(pair: PairState, a: NationState, b: NationState, info: Info, gap: number, friction: number, allied: boolean, market: boolean, out: RelationTerms): RelationTerms {
  const neighbour = pair.kind & PAIR_NEIGHBOUR ? 1 : 0;
  const rivalry = rivalryOf(pair, a, b, allied);
  out.affinity = pair.affinity;
  out.ideology = 0.15 - 0.35 * gap;
  out.alliance = allied ? 0.35 : 0;
  out.market = market ? 0.15 : 0;
  out.trade = pair.trade ? 0.15 : 0;
  out.science = pair.science ? 0.1 : 0;
  out.mediation = 0.2 * pair.mediation;
  out.dispute = -0.55 * pair.dispute;
  out.grievance = -0.7 * pair.grievance;
  out.rivalry = -0.35 * rivalry;
  out.embargo = a.embargo || b.embargo ? -0.1 : 0;
  out.frontier = neighbour && !allied ? -0.5 * friction : 0;
  out.tFrontier = neighbour && !allied ? friction : 0;
  out.tDispute = 0.7 * pair.dispute;
  out.tRivalry = 0.3 * rivalry;
  out.tHostility = 0.5 * Math.max(0, -pair.opinion);
  out.tInstability = neighbour * 0.15 * (1 - Math.min(a.stability, b.stability));
  out.tWater = neighbour && info.water[pair.a] < 0.3 && info.water[pair.b] < 0.3 ? 0.1 : 0;
  out.tArms = neighbour * 1.2 * Math.max(0, a.milShare + b.milShare - 0.08);
  out.tAlliance = allied ? -0.25 : 0;
  out.tTrade = pair.trade ? -0.08 : 0;
  out.tMediation = -0.2 * pair.mediation;
  return out;
}

/**
 * The opinion target (out[0]) and tension target (out[1]) of a pair: the same sums as
 * `opinionTarget(relationTerms(…))` and `tensionTarget(relationTerms(…))`, without the breakdown.
 * The step uses this; the views show the breakdown; a test keeps the two identical.
 */
export function relationTargets(pair: PairState, a: NationState, b: NationState, info: Info, gap: number, friction: number, allied: boolean, market: boolean, out: Float64Array): void {
  let rivalry = 0;
  if ((pair.kind & PAIR_POWERS) !== 0 && !allied) {
    const pa = a.gdpShare * (1 + 10 * a.milShare), pb = b.gdpShare * (1 + 10 * b.milShare);
    rivalry = 0.6 * (pa < pb ? pa / (pb > 1e-12 ? pb : 1e-12) : pb / (pa > 1e-12 ? pa : 1e-12));
  }
  let o = pair.affinity + 0.15 - 0.35 * gap + 0.2 * pair.mediation - 0.55 * pair.dispute - 0.7 * pair.grievance - 0.35 * rivalry;
  let t = 0.7 * pair.dispute + 0.3 * rivalry - 0.2 * pair.mediation;
  if (pair.opinion < 0) t -= 0.5 * pair.opinion;
  if (allied) { o += 0.35; t -= 0.25; }
  if (market) o += 0.15;
  if (pair.trade) { o += 0.15; t -= 0.08; }
  if (pair.science) o += 0.1;
  if (a.embargo || b.embargo) o -= 0.1;
  if ((pair.kind & PAIR_NEIGHBOUR) !== 0) {
    if (!allied) { o -= 0.5 * friction; t += friction; }
    t += 0.15 * (1 - (a.stability < b.stability ? a.stability : b.stability));
    if (info.water[pair.a] < 0.3 && info.water[pair.b] < 0.3) t += 0.1;
    const arms = a.milShare + b.milShare - 0.08;
    if (arms > 0) t += 1.2 * arms;
  }
  out[0] = o > 1 ? 1 : o < -1 ? -1 : o;
  out[1] = t > 1 ? 1 : t < 0 ? 0 : t;
}

export function blankTerms(): RelationTerms {
  return {
    affinity: 0, ideology: 0, alliance: 0, market: 0, trade: 0, science: 0, mediation: 0, dispute: 0, grievance: 0, rivalry: 0, embargo: 0, frontier: 0,
    tFrontier: 0, tDispute: 0, tRivalry: 0, tHostility: 0, tInstability: 0, tWater: 0, tArms: 0, tAlliance: 0, tTrade: 0, tMediation: 0,
  };
}

export function opinionTarget(t: RelationTerms): number {
  return clamp(t.affinity + t.ideology + t.alliance + t.market + t.trade + t.science + t.mediation + t.dispute + t.grievance + t.rivalry + t.embargo + t.frontier, -1, 1);
}

export function tensionTarget(t: RelationTerms): number {
  return clamp01(t.tFrontier + t.tDispute + t.tRivalry + t.tHostility + t.tInstability + t.tWater + t.tArms + t.tAlliance + t.tTrade + t.tMediation);
}

/**
 * Chance per equivalent year that war breaks out between a pair: nothing below the onset tension,
 * rising steeply above it; alliances, truces and nuclear arsenals restrain it.
 */
export function warHazard(geo: GeoState, pair: PairState, info: Info, allied: boolean, age: number): number {
  if (allied || pair.tension <= G.WAR_TENSION_ONSET || age < pair.truceUntil) return 0;
  const s = smoothstep(G.WAR_TENSION_ONSET, 0.95, pair.tension);
  const nuclear = info.nuclear[pair.a] + info.nuclear[pair.b];
  const reach = pair.kind & PAIR_NEIGHBOUR ? 1 : 0.35;
  return G.WAR_RATE * s * s * reach * (nuclear === 2 ? 0.04 : nuclear === 1 ? 0.5 : 1);
}

/* ------------------------------------------------------------------ construction */

function blankNation(id: NationId, name: string, cells: TerritoryId[]): NationState {
  let land = 0;
  for (const c of cells) land += territory(c).areaKm2;
  return {
    id, name, cells, government: 'hybrid', popShare: 0, gdpShare: 0, landKm2: land, settlement: 1, tech: 0.5, capital: 1, infrastructure: 0.5,
    stability: 0.5, milBase: 0.02, milShare: 0.02, readiness: 0.5, exhaustion: 0, devastation: 0, sanctions: 0, embargo: false, aid: 0, seen: 0,
  };
}

function normalise(nations: NationState[]): void {
  let pop = 0, gdp = 0;
  for (const n of nations) { pop += n.popShare; gdp += n.gdpShare; }
  for (const n of nations) { n.popShare /= pop; n.gdpShare /= gdp; }
}

function addPair(geo: GeoState, seen: Map<number, PairState>, i: number, j: number, kind: number, created?: PairState[]): PairState | null {
  if (i === j || i < 0 || j < 0) return null;
  const a = Math.min(i, j), b = Math.max(i, j);
  let pair = seen.get(a * KEY + b);
  if (pair) {
    pair.kind |= kind;
    return pair;
  }
  // Appended, never reordered: pair indices stay valid.
  pair = { a, b, kind, opinion: 0, tension: 0, trade: false, science: false, dispute: 0, disputeName: '', grievance: 0, affinity: 0, mediation: 0, truceUntil: 0, seen: geo.clock };
  geo.pairs.push(pair);
  seen.set(a * KEY + b, pair);
  created?.push(pair);
  return pair;
}

/**
 * Makes sure every relevant pair is tracked: land neighbours, the nearest nations of isolated
 * ones and — once the world is in contact — the great powers among themselves and every nation
 * with its main trade partners. New pairs start at the opinion and tension their facts imply.
 */
export function ensurePairs(geo: GeoState): PairState[] {
  const created: PairState[] = [];
  const nations = geo.nations;
  const n = nations.length;
  const seen = new Map<number, PairState>();
  for (const pair of geo.pairs) seen.set(pair.a * KEY + pair.b, pair);
  // Kinds are rebuilt from scratch (borders move); a pair that lost every reason stays tracked.
  for (const pair of geo.pairs) pair.kind = 0;
  const owner = new Map<TerritoryId, number>();
  nations.forEach((nation, i) => nation.cells.forEach((c) => owner.set(c, i)));
  for (let i = 0; i < n; i++) {
    for (const c of nations[i].cells) {
      for (const other of territory(c).neighbours) {
        const j = owner.get(other);
        if (j !== undefined && j !== i) addPair(geo, seen, i, j, PAIR_NEIGHBOUR, created);
      }
    }
  }
  const lat = new Float64Array(n), lon = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const seat = territory(nations[i].cells[0]);
    lat[i] = seat.lat;
    lon[i] = seat.lon;
  }
  // One row of seat distances at a time (from nation i to every other).
  const row = new Float64Array(n);
  const fillRow = (i: number): void => {
    for (let j = 0; j < n; j++) row[j] = distanceKm(lat[i], lon[i], lat[j], lon[j]);
  };
  const degree = new Int32Array(n);
  for (const pair of geo.pairs) if (pair.kind) { degree[pair.a]++; degree[pair.b]++; }
  const reach = geo.global ? 6000 : 3500;
  for (let i = 0; i < n; i++) {
    if (degree[i] >= 2) continue;
    fillRow(i);
    const near: number[] = [];
    for (let j = 0; j < n; j++) if (j !== i && row[j] < reach) near.push(j);
    near.sort((x, y) => (row[x] < row[y] ? -1 : row[x] > row[y] ? 1 : x - y));
    for (const j of near.slice(0, 2 - degree[i])) addPair(geo, seen, i, j, PAIR_NEIGHBOUR, created);
  }
  if (geo.global) {
    const byPower = nations.map((_, i) => i).sort((x, y) =>
      nations[y].gdpShare * (1 + 10 * nations[y].milShare) - nations[x].gdpShare * (1 + 10 * nations[x].milShare) || x - y);
    const majors = byPower.slice(0, Math.min(G.MAJOR_POWERS, n));
    for (const i of majors) for (const j of majors) if (i < j) addPair(geo, seen, i, j, PAIR_POWERS, created);
    const markets = nations.map((_, i) => i).sort((x, y) => nations[y].gdpShare - nations[x].gdpShare || x - y).slice(0, Math.min(20, n));
    // Each nation's main partners: the markets with the highest pull (output over distance^1.5), ties by index.
    const pull = new Float64Array(n);
    const best: number[] = [];
    for (let i = 0; i < n; i++) {
      best.length = 0;
      for (const j of markets) {
        if (j === i) continue;
        pull[j] = nations[j].gdpShare / Math.pow(Math.max(300, distanceKm(lat[i], lon[i], lat[j], lon[j])), 1.5);
        best.push(j);
      }
      best.sort((x, y) => (pull[y] < pull[x] ? -1 : pull[y] > pull[x] ? 1 : x - y));
      for (let k = 0; k < Math.min(G.TRADE_PARTNERS, best.length); k++) addPair(geo, seen, i, best[k], PAIR_PARTNERS, created);
    }
  }
  invalidateInfo(geo);
  return created;
}

/** Whether a pair is in crisis and must be brought up to date on every tick (see GeoState.hot). */
export function isHot(pair: PairState): boolean {
  return pair.tension > G.HOT_TENSION || pair.mediation > 0.05;
}

/** Puts a pair on the list of pairs in crisis if it belongs there (call after raising its tension or mediating). */
export function markHot(geo: GeoState, p: number): void {
  if (p < 0 || !isHot(geo.pairs[p])) return;
  const hot = geo.hot;
  let k = 0;
  while (k < hot.length && hot[k] < p) k++;
  if (hot[k] !== p) hot.splice(k, 0, p);
}

/** Rebuilds the list of pairs in crisis from scratch. */
export function rebuildHot(geo: GeoState): void {
  geo.hot = [];
  for (let p = 0; p < geo.pairs.length; p++) if (isHot(geo.pairs[p])) geo.hot.push(p);
}

/** Sets the opinion and tension of the given pairs to what their facts imply. */
export function settlePairs(geo: GeoState, pairs: readonly PairState[], friction = 0): void {
  const info = infoOf(geo);
  const [mil, eco] = blocMasks(geo, info.n);
  const terms = blankTerms();
  for (const pair of pairs) {
    const a = geo.nations[pair.a], b = geo.nations[pair.b];
    const allied = (mil[pair.a] & mil[pair.b]) !== 0, market = (eco[pair.a] & eco[pair.b]) !== 0;
    for (let k = 0; k < 6; k++) {
      relationTerms(pair, a, b, info, opennessGap(a, b), friction, allied, market, terms);
      pair.opinion = opinionTarget(terms);
      pair.tension = tensionTarget(terms);
    }
  }
}

/** Finishes a freshly built world: derived starting values that put every nation in equilibrium with its own conditions. */
function settle(geo: GeoState, civ: CivState, agreements: boolean): void {
  normalise(geo.nations);
  ensurePairs(geo);
  const info = infoOf(geo);
  geo.world.frontier = frontierOf(geo).income;
  geo.world.land = Math.max(1, geo.nations.reduce((sum, nation) => sum + nation.landKm2, 0));
  const ctx = contextOf(geo, civ);
  const nations = geo.nations;
  const devs = nations.map((nation) => developmentOf(nation, ctx));
  nations.forEach((nation, i) => {
    if (geo.phase === 'nations') nation.tech = techTarget({ ...nation, tech: 1 }, devs[i], 0, 0);
    nation.infrastructure = infrastructureTarget(nation, devs[i]);
    nation.stability = stabilityTarget(nation, info, i, ctx, devs[i]);
    nation.readiness = readinessTarget(nation, devs[i]);
  });
  settlePairs(geo, geo.pairs, ctx.friction);
  if (agreements) {
    const [, eco] = blocMasks(geo, info.n);
    for (const pair of geo.pairs) {
      const a = nations[pair.a], b = nations[pair.b];
      const market = (eco[pair.a] & eco[pair.b]) !== 0;
      pair.trade = market || (pair.opinion > G.AI_TRADE_OPINION && pair.tension < 0.5);
      pair.science = ctx.scienceOpen && Math.min(a.tech, b.tech) > 0.5 && (market || pair.opinion > G.AI_SCIENCE_OPINION);
    }
    settlePairs(geo, geo.pairs, ctx.friction);
  }
  const links = linksOf(geo, info);
  const scratch: number[] = [];
  let quality = 0;
  for (let i = 0; i < nations.length; i++) quality += landQuality(nations[i], info, i);
  nations.forEach((nation, i) => {
    nation.settlement = nation.popShare / (landQuality(nation, info, i) / quality);
    nation.milBase = Math.max(0.002, nation.milShare - 0.06 * links.threat[i]);
    const y = nation.gdpShare / nation.popShare;
    nation.capital = y / economyFactors(nation, info, i, ctx, links.trade[i], scratch);
  });
  rebuildHot(geo);
  const w = worldAggregates(geo);
  // Every nation starts at its potential, so the world's mean potential is its mean output: 1.
  geo.world = { ...w, meanPotential: 1, baseIntegration: w.integration, baseScience: w.science };
}

/** Trade and science coverage (weighted by the economic weight of each pair) and the share of output at war. */
export function worldAggregates(geo: GeoState): { integration: number; science: number; warShare: number; landQuality: number; frontier: number; frontierCapital: number; land: number } {
  const nations = geo.nations, pairs = geo.pairs;
  const root = new Float64Array(nations.length);
  for (let i = 0; i < nations.length; i++) root[i] = nations[i].embargo ? -Math.sqrt(nations[i].gdpShare) : Math.sqrt(nations[i].gdpShare);
  let total = 0, trade = 0, science = 0;
  for (let p = 0; p < pairs.length; p++) {
    const pair = pairs[p];
    const ra = root[pair.a], rb = root[pair.b];
    const w = (ra < 0 ? -ra : ra) * (rb < 0 ? -rb : rb);
    total += w;
    // A negative root marks an embargoed nation: its agreements are suspended.
    if (pair.trade && ra > 0 && rb > 0) trade += w;
    if (pair.science) science += w;
  }
  const info = infoOf(geo);
  let landQuality = 0, land = 0;
  for (let i = 0; i < nations.length; i++) {
    landQuality += landQuality1(nations[i], info, i);
    land += nations[i].landKm2;
  }
  const frontier = frontierOf(geo);
  return {
    integration: total > 0 ? trade / total : 0, science: total > 0 ? science / total : 0, warShare: warShareOf(geo),
    landQuality, frontier: frontier.income, frontierCapital: frontier.capital, land: Math.max(1, land),
  };
}

/** The world's mean potential output per person: Σ population share × capital × economy factors. */
export function meanPotentialOf(geo: GeoState, ctx: Ctx): number {
  const info = infoOf(geo);
  const links = linksOf(geo, info);
  const scratch: number[] = [];
  let mean = 0;
  for (let i = 0; i < geo.nations.length; i++) {
    const nation = geo.nations[i];
    mean += nation.popShare * nation.capital * economyFactors(nation, info, i, ctx, links.trade[i], scratch);
  }
  return mean > 0 ? mean : 1;
}

/** 0..1 share of world output belonging to nations at war. Allies carry a lighter burden than the two leaders: half weight overall keeps the measure simple and bounded. */
export function warShareOf(geo: GeoState): number {
  if (!geo.wars.length) return 0;
  const nations = geo.nations;
  const fighting = new Set<number>();
  for (const war of geo.wars) {
    fighting.add(war.attacker.leader);
    fighting.add(war.defender.leader);
    for (const i of war.attacker.allies) fighting.add(i);
    for (const i of war.defender.allies) fighting.add(i);
  }
  let share = 0;
  for (const i of fighting) share += nations[i].gdpShare;
  return clamp01(share * 0.5);
}

function emptyGeo(state: GameState, civ: CivState, phase: GeoState['phase'], global: boolean): GeoState {
  const pace = eraById(civ.era).paceYears;
  const schedule = G.scheduleFor(pace);
  return {
    phase, tick: 0, tickEq: schedule.tickPaces * G.EQ_YEARS_PER_PACE, clock: 0, nextTickAge: state.age + pace * schedule.tickPaces, foundedAge: state.age, global, homeId: null,
    nations: [], pairs: [], hot: [], blocs: [], wars: [], pastWars: [], news: [], nextId: 1,
    world: { integration: 0, science: 0, warShare: 0, landQuality: 1, frontier: 1, frontierCapital: 1, meanPotential: 1, land: 1, baseIntegration: 0, baseScience: 0 },
  };
}

/** The present-day countries; dependencies are cells of their sovereign. `extrapolate` projects them centuries ahead. */
function createNations(state: GameState, civ: CivState, extrapolate: boolean): GeoState {
  const geo = emptyGeo(state, civ, 'nations', true);
  const index = new Map<string, number>();
  let worldPop = 0, worldGdp = 0;
  for (const t of TERRITORIES) {
    if (t.unclaimed) continue;
    worldPop += t.population;
    worldGdp += t.gdp;
    if (t.owner) continue;
    const nation = blankNation(t.id, t.name, [t.id]);
    nation.government = t.government;
    nation.popShare = t.population;
    nation.gdpShare = t.gdp;
    nation.milShare = t.milShare;
    index.set(t.id, geo.nations.length);
    geo.nations.push(nation);
  }
  for (const t of TERRITORIES) {
    if (!t.owner) continue;
    const nation = geo.nations[index.get(t.owner)!];
    nation.cells.push(t.id);
    nation.landKm2 += t.areaKm2;
    nation.popShare += t.population;
    nation.gdpShare += t.gdp;
  }
  for (const nation of geo.nations) { nation.popShare /= worldPop; nation.gdpShare /= worldGdp; }
  if (extrapolate) {
    // A projection, not a prediction: the demographic transition completes (the poorer a country
    // is today, the more its population still grows), incomes converge half-way in log terms and
    // military budgets drift toward the peacetime norm. Borders and forms of government are kept.
    let lead = 0;
    for (const nation of geo.nations) if (nation.popShare > 0.002) lead = Math.max(lead, nation.gdpShare / nation.popShare);
    for (const nation of geo.nations) {
      const y = nation.gdpShare / nation.popShare;
      const dev = clamp01(1 + Math.log(y / lead) / G.DEV_SPAN_LOG);
      nation.popShare *= Math.exp(1.1 * Math.pow(1 - dev, 1.5));
      nation.gdpShare = nation.popShare * Math.sqrt(y);
      nation.milShare = 0.6 * nation.milShare + 0.4 * 0.02;
    }
  }
  normalise(geo.nations);
  for (const spec of G.PRESENT_BLOCS) {
    const members = spec.members.split(' ').map((id) => index.get(id)).filter((i): i is number => i !== undefined).sort((x, y) => x - y);
    if (members.length >= 2) geo.blocs.push({ id: geo.nextId++, name: spec.name, kind: spec.kind, members, foundedAge: state.age });
  }
  ensurePairs(geo);
  const seen = new Map<number, PairState>();
  for (const pair of geo.pairs) seen.set(pair.a * KEY + pair.b, pair);
  const fade = extrapolate ? 0.5 : 1;
  for (const s of G.PRESENT_STANDINGS) {
    const pair = addPair(geo, seen, index.get(s.a) ?? -1, index.get(s.b) ?? -1, 0);
    if (!pair) continue;
    pair.dispute = (s.dispute ?? 0) * fade;
    pair.disputeName = s.name && pair.dispute > 0 ? s.name : '';
    pair.affinity = (s.affinity ?? 0) * fade;
  }
  invalidateInfo(geo);
  settle(geo, civ, true);
  return geo;
}

/** Where each region's first cities stood (the cell that carries the culture's seat). */
const CORE: Readonly<Record<string, TerritoryId>> = {
  NAM: 'USA', MES: 'MEX', AND: 'PER', AMZ: 'BRA', WEU: 'FRA', NEU: 'DNK', EEU: 'UKR', BAL: 'GRC', ANA: 'TUR', LEV: 'IRQ', ARB: 'YEM',
  IRN: 'IRN', CAS: 'UZB', NIL: 'EGY', MAG: 'TUN', WAF: 'NGA', CAF: 'COD', EAF: 'ETH', SAF: 'ZWE', IND: 'PAK', CHN: 'CHN', KOR: 'KOR',
  SEA: 'THA', MSE: 'IDN', OCE: 'AUS',
};

/** The regional cultures of the first cities: one polity per world region, owning that region's land. */
function createCultures(state: GameState, civ: CivState): GeoState {
  const geo = emptyGeo(state, civ, 'cultures', civ.research.completed.includes(G.GEO_GLOBAL_TECH));
  for (const region of REGIONS) {
    const cells = TERRITORIES.filter((t) => t.region === region.id && !t.unclaimed).map((t) => t.id);
    if (!cells.length) continue;
    const core = CORE[region.id];
    cells.sort((x, y) => (x === core ? -1 : y === core ? 1 : 0));
    const nation = blankNation(`culture:${region.id}`, region.culture, cells);
    nation.government = region.ancientTech >= 0.8 ? 'city-states' : 'chiefdoms';
    nation.popShare = region.ancientShare;
    nation.tech = region.ancientTech;
    nation.gdpShare = region.ancientShare * Math.exp(0.8 * (region.ancientTech - 0.6));
    nation.milShare = 0.04;
    geo.nations.push(nation);
  }
  settle(geo, civ, false);
  return geo;
}

/** Whether (and how) geopolitics exists for this game right now. */
export function wantedPhase(state: GameState, civ: CivState): 'locked' | 'cultures' | 'nations' {
  if (civ.homeBodyId !== 'sol:earth') return 'locked';
  if (G.NATION_SCENARIOS[state.scenarioId]) return 'nations';
  return civ.research.completed.includes(G.GEO_UNLOCK_TECH) ? 'cultures' : 'locked';
}

/** Builds the world's nations for the game as it stands, or null while there are no states. */
export function createGeo(state: GameState, civ: CivState): GeoState | null {
  const phase = wantedPhase(state, civ);
  if (phase === 'locked') return null;
  if (phase === 'nations') return createNations(state, civ, G.NATION_SCENARIOS[state.scenarioId] === 'extrapolated');
  return createCultures(state, civ);
}

/** Opens the world: from ocean navigation on, the great powers deal with each other everywhere. */
export function openWorld(geo: GeoState, friction: number): void {
  geo.global = true;
  settlePairs(geo, ensurePairs(geo), friction);
  rebuildHot(geo);
}

export function regionName(nation: NationState): string {
  return regionById(territory(nation.cells[0]).region).name;
}
