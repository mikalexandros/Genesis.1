/**
 * The geopolitics tick: relations and autonomous diplomacy, the independent development of every
 * nation, wars, blocs, and what the state of the world does to the civilization as a whole.
 *
 * It runs on a fixed grid of ages (`GeoState.nextTickAge`; `advance` lands on it exactly), so the
 * outcome does not depend on how the caller slices time. Each tick takes exactly one number from
 * `state.rng` and derives all of its own randomness from it, so the global stream stays aligned
 * with the other systems whatever happens inside the tick.
 */
import * as mathLib from '../../core/math';
import * as rngLib from '../../core/rng';
import type { RngState } from '../../core/rng';
import type { CivState, EffectDef, GameEvent, GameState, GeoState, GovernmentType, NationState } from '../types';
import { PAIR_NEIGHBOUR, PAIR_POWERS } from '../types';
import * as erasData from '../data/eras';
import * as geoData from '../data/geo';
import type { GeoSchedule } from '../data/geo';
import {
  blocMasks, capitalGrowth, contextOf, createGeo, economyFactors, importance, infoOf, infrastructureTarget, meanPotentialOf, nationLinks,
  openWorld, readinessTarget, relationTargets, stabilityTarget, techTarget, touchBlocs, warHazard, warShareOf, worldAggregates,
  type Ctx, type Info,
} from './model';
import { geoEvent, isNews, startWar, stepWars, warSides } from './war';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp } = mathLib;
const { mixSeed, nextFloat, nextUint32 } = rngLib;
const { eraById } = erasData;
const G = { ...geoData };
const { governmentSpec } = geoData;

const AGE_EPSILON = 1e-5;

/** Age at which `advance` must stop for the next tick, or Infinity. */
export function nextGeoAge(state: GameState): number {
  return state.geo ? state.geo.nextTickAge : Infinity;
}

/** What the demographic formulas need from the world as a whole. */
export interface Demography { totalQuality: number; spread: number; reference: number }

/** The world's land quality as of the last survey, the birth-rate spread, and the birth-rate term of a nation at the world's mean income. */
export function demographyOf(geo: GeoState, ctx: Ctx): Demography {
  const young = clamp(Math.log(ctx.yLead) / G.DEV_SPAN_LOG, 0, 1);
  return { totalQuality: geo.world.landQuality, spread: G.FERTILITY_SPREAD * ctx.modernity * (1 - 0.7 * ctx.education), reference: young * Math.sqrt(young) };
}

/** [birth-rate advantage per equivalent year, log of crowding] of a nation. `logIncome` = ln(output per person / frontier). */
function demographicTerms(nation: NationState, info: Info, i: number, logIncome: number, d: Demography): [number, number] {
  const quality = nation.landKm2 * (0.15 + info.arable[i]) * (0.4 + 0.6 * info.water[i]) * (0.5 + nation.tech) * nation.settlement;
  let crowd = Math.log((nation.popShare > 1e-12 ? nation.popShare : 1e-12) * d.totalQuality / (quality > 1e-12 ? quality : 1e-12));
  crowd = crowd > 3 ? 3 : crowd < -3 ? -3 : crowd;
  let young = -logIncome / G.DEV_SPAN_LOG;
  young = young > 1 ? 1 : young < 0 ? 0 : young;
  return [d.spread * (young * Math.sqrt(young) - d.reference), crowd];
}

/**
 * Growth of a nation's population relative to the world's, per equivalent year: the less
 * developed grow faster while the demographic transition is under way, and people leave land
 * that is more crowded than its quality supports.
 */
export function growthDifferential(nation: NationState, info: Info, i: number, logIncome: number, d: Demography): number {
  const [births, crowd] = demographicTerms(nation, info, i, logIncome, d);
  return births - G.CROWDING_PULL * crowd;
}

/**
 * The factor by which a nation's share of the world's people changes over `dt` equivalent years:
 * the closed form of `growthDifferential` (crowding relaxes toward the level at which migration
 * balances the birth-rate advantage), so that a long step lands where many short ones would.
 */
export function populationFactor(nation: NationState, info: Info, i: number, logIncome: number, d: Demography, dt: number): number {
  const [births, crowd] = demographicTerms(nation, info, i, logIncome, d);
  return Math.exp((births / G.CROWDING_PULL - crowd) * (1 - Math.exp(-G.CROWDING_PULL * dt)));
}

/** The effects of the world's state on the civilization, in steps of WORLD_QUANTUM. */
export function worldEffects(geo: GeoState): EffectDef[] {
  const w = geo.world;
  const q = (x: number): number => Math.round(x / G.WORLD_QUANTUM) * G.WORLD_QUANTUM;
  const productivity = q(G.WORLD_TRADE_GAIN * (w.integration - w.baseIntegration) - G.WORLD_WAR_OUTPUT * w.warShare);
  const research = q(G.WORLD_SCIENCE_GAIN * (w.science - w.baseScience));
  const stability = q(-G.WORLD_WAR_STABILITY * w.warShare);
  const effects: EffectDef[] = [];
  if (productivity !== 0) effects.push({ stat: 'productivity', op: 'mul', value: productivity });
  if (research !== 0) effects.push({ stat: 'research', op: 'mul', value: research });
  if (stability !== 0) effects.push({ stat: 'stability', op: 'add', value: stability });
  return effects;
}

/**
 * Brings the world aggregates up to date and applies their effects to the civilization. The share
 * of output at war is always re-measured; trade and science coverage only when `survey` is set
 * (they move slowly and cost a pass over every pair).
 */
export function refreshWorld(geo: GeoState, civ: CivState, survey = true): void {
  if (survey) {
    Object.assign(geo.world, worldAggregates(geo));
    geo.world.meanPotential = meanPotentialOf(geo, contextOf(geo, civ));
  } else geo.world.warShare = warShareOf(geo);
  const next = worldEffects(geo);
  const prev = civ.ext.world ?? [];
  if (next.length === prev.length && next.every((e, i) => e.stat === prev[i].stat && e.value === prev[i].value)) return;
  // A new list (or none): the modifier pipeline notices the change by itself.
  if (next.length) civ.ext.world = next;
  else delete civ.ext.world;
}

/** 1 − (1 − p)^k: the chance of something with per-tick chance p happening within k ticks. */
function within(p: number, k: number): number {
  return 1 - Math.pow(1 - p, k);
}

/** Relaxation constants of the nation model for a time step of `dt` equivalent years. */
function makeNationRates(dt: number) {
  const k = (rate: number): number => 1 - Math.exp(-dt * rate);
  return {
    dt, kY: k(G.RATE_OUTPUT), kTech: k(G.RATE_TECH), kS: k(G.RATE_NATION_STABILITY), kI: k(G.RATE_INFRA), kM: k(G.RATE_MILITARY),
    kR: k(G.RATE_READINESS), kSan: k(G.RATE_SANCTION),
    keepHeal: Math.exp(-dt * G.RATE_HEAL), keepWeary: Math.exp(-dt * G.RATE_WEARINESS), keepAid: Math.exp(-dt * G.RATE_AID),
  };
}

/** Relaxation constants and per-visit chances of the relation model for a time step of `dt` equivalent years (the AI chances are stated per two). */
function makePairRates(dt: number) {
  const visits = dt / 2;
  return {
    dt, kO: 1 - Math.exp(-dt * G.RATE_OPINION), kT: 1 - Math.exp(-dt * G.RATE_TENSION),
    keepG: Math.exp(-dt * G.RATE_GRIEVANCE), keepM: Math.exp(-dt * G.RATE_MEDIATION),
    pTrade: within(G.AI_TRADE, visits), pScience: within(G.AI_SCIENCE, visits), pCancel: within(G.AI_CANCEL, visits),
    pSettle: within(G.AI_SETTLE, visits), pIncident: within(G.AI_INCIDENT, visits), pDispute: G.AI_DISPUTE * visits,
  };
}

/** Rate tables by time step. Steps are whole multiples of a tick, so only a handful of values ever occur. */
function cachedRates<T>(make: (dt: number) => T): (dt: number) => T {
  const whole: (T | undefined)[] = [];
  const other = new Map<number, T>();
  return (dt) => {
    // Whole numbers of equivalent years (the usual case) index an array; anything else goes through a map.
    if (dt < 4096 && dt === (dt | 0)) return (whole[dt] ??= make(dt));
    let rates = other.get(dt);
    if (!rates) {
      if (other.size > 2048) other.clear();
      rates = make(dt);
      other.set(dt, rates);
    }
    return rates;
  };
}
const nationRates = cachedRates(makeNationRates);
const pairRates = cachedRates(makePairRates);

/** Scratch buffers of the tick (overwritten before every read; the tick is not re-entrant). */
const SCRATCH_TARGETS = new Float64Array(2), SCRATCH_LINKS = new Float64Array(4);

/** What depends only on the schedule: the equivalent years per tick and the chances per reconsideration of alliances (stated per eight equivalent years). */
function plan(schedule: GeoSchedule) {
  const eq = schedule.tickPaces * G.EQ_YEARS_PER_PACE;
  const span = (eq * schedule.blocStride) / 8;
  return { schedule, eq, bloc: { join: within(G.AI_JOIN, span), found: within(G.AI_FOUND, span), leave: within(G.AI_LEAVE, span) } };
}
const PLAN_FINE = plan(G.SCHEDULE_FINE), PLAN_COARSE = plan(G.SCHEDULE_COARSE);
type Plan = typeof PLAN_FINE;

/**
 * Relations and autonomous diplomacy. Pairs are revisited in rotation (see GeoSchedule) and
 * advanced by the time since their last visit; pairs at war are held at open hostility.
 */
function stepRelations(state: GameState, geo: GeoState, info: Info, ctx: Ctx, P: Plan, now: number, sides: Int32Array, mil: Int32Array, eco: Int32Array, rng: RngState, out: GameEvent[]): void {
  const nations = geo.nations, pairs = geo.pairs;
  const openness = info.openness;
  const targets = SCRATCH_TARGETS;
  // Local aliases and constants: this loop is the hot path of geopolitics.
  const targetsOf = relationTargets, hazardOf = warHazard, random = nextFloat, news = isNews, ratesOf = pairRates;
  const scienceOpen = ctx.scienceOpen, age = state.age, water = info.water, friction = ctx.friction;
  const disputeBoost = friction > 0 ? G.AI_DISPUTE_FRICTION : 1, disputeBelow = friction > 0 ? 0.15 : 0;
  const hotTension = G.HOT_TENSION, warmTension = G.WARM_TENSION, tradeAt = G.AI_TRADE_OPINION, tradeEnd = G.AI_TRADE_END;
  const scienceAt = G.AI_SCIENCE_OPINION, scienceEnd = G.AI_SCIENCE_END, scienceTech = G.AI_SCIENCE_TECH;
  const warmEvery = P.schedule.pairStrides[1], quietEvery = P.schedule.pairStrides[2];
  const tick = geo.tick;
  const home = geo.homeId === null ? -1 : info.index.get(geo.homeId) ?? -1;
  const sparks: number[] = [];
  const stillHot: number[] = [];
  // Pairs in crisis first, then the pairs whose turn it is in the rotation; both in ascending order.
  const hot = geo.hot;
  const first = (warmEvery - (tick % warmEvery)) % warmEvery;
  const turns = hot.length + Math.ceil(Math.max(0, pairs.length - first) / warmEvery);
  for (let turn = 0; turn < turns; turn++) {
    let p: number;
    if (turn < hot.length) p = hot[turn];
    else {
      p = first + (turn - hot.length) * warmEvery;
      const candidate = pairs[p];
      // Already brought up to date on this tick as a pair in crisis.
      if (candidate.seen === now) continue;
      // The strides are nested: on a quiet slot every pair is visited; on a warm slot only the pairs that are
      // tense, in dispute, nursing a grievance, between great powers, or relations of the home nation.
      if ((p + tick) % quietEvery !== 0 && candidate.tension <= warmTension && candidate.dispute <= 0 && candidate.grievance <= 0.1
        && (candidate.kind & PAIR_POWERS) === 0 && candidate.a !== home && candidate.b !== home) continue;
    }
    const pair = pairs[p];
    // Bring it up to date: advance it by the time since it was last seen.
    const R = ratesOf(now - pair.seen);
    pair.seen = now;
    const a = pair.a, b = pair.b;
    const A = nations[a], B = nations[b];
    const allied = (mil[a] & mil[b]) !== 0;
    if (sides[a] !== 0 && sides[a] === -sides[b]) {
      pair.opinion += (-1 - pair.opinion) * R.kO;
      pair.tension = 1;
      if (pair.grievance < 0.4) pair.grievance = 0.4;
      stillHot.push(p);
      continue;
    }
    const gap = openness[a] - openness[b];
    targetsOf(pair, A, B, info, gap < 0 ? -gap : gap, friction, allied, (eco[a] & eco[b]) !== 0, targets);
    pair.opinion += (targets[0] - pair.opinion) * R.kO;
    pair.tension += (targets[1] - pair.tension) * R.kT;
    pair.grievance *= R.keepG;
    pair.mediation *= R.keepM;
    const opinion = pair.opinion;

    /* ---- autonomous diplomacy ---- */
    if (!pair.trade) {
      if (opinion > tradeAt && pair.tension < 0.5 && !A.embargo && !B.embargo && random(rng) < R.pTrade) {
        pair.trade = true;
        if (news(geo, a, b)) geoEvent(state, out, { topic: 'trade', icon: 'trade', nations: [a, b], title: `Trade agreement: ${A.name} and ${B.name}`, text: `Good relations have ripened into a trade agreement between ${A.name} and ${B.name}.` });
      }
    } else if (opinion < tradeEnd && random(rng) < R.pCancel) {
      pair.trade = false;
      if (news(geo, a, b)) geoEvent(state, out, { topic: 'trade', icon: 'trade', nations: [a, b], title: `Trade agreement ends: ${A.name} and ${B.name}`, text: `Relations between ${A.name} and ${B.name} have soured and their trade agreement has lapsed.` });
    }
    if (!pair.science) {
      if (scienceOpen && opinion > scienceAt && A.tech > scienceTech && B.tech > scienceTech && random(rng) < R.pScience) {
        pair.science = true;
        if (news(geo, a, b)) geoEvent(state, out, { topic: 'science', icon: 'science', nations: [a, b], title: `Scientific partnership: ${A.name} and ${B.name}`, text: `${A.name} and ${B.name} have agreed to share research and exchange scholars.` });
      }
    } else if (opinion < scienceEnd && random(rng) < R.pCancel) {
      pair.science = false;
      if (news(geo, a, b)) geoEvent(state, out, { topic: 'science', icon: 'science', nations: [a, b], title: `Scientific partnership ends: ${A.name} and ${B.name}`, text: `Mistrust has ended the scientific partnership between ${A.name} and ${B.name}.` });
    }
    if (pair.dispute > 0) {
      if (opinion > 0.15 && pair.tension < 0.45 && random(rng) < R.pSettle) {
        const what = pair.disputeName ? `the dispute over ${pair.disputeName}` : 'their territorial dispute';
        pair.dispute = 0;
        pair.disputeName = '';
        geoEvent(state, out, { topic: 'dispute', icon: 'diplomacy', nations: [a, b], severity: 'notable', title: `Dispute settled: ${A.name} and ${B.name}`, text: `${A.name} and ${B.name} have negotiated an end to ${what}.` });
      }
    } else if (opinion < disputeBelow && (pair.kind & PAIR_NEIGHBOUR) !== 0) {
      const scarce = water[a] < 0.3 && water[b] < 0.3;
      if (random(rng) < R.pDispute * disputeBoost * (1 + (scarce ? 2 : 0) + (1 - (A.stability < B.stability ? A.stability : B.stability)))) {
        pair.dispute = 0.3 + 0.4 * random(rng);
        geoEvent(state, out, {
          topic: 'dispute', icon: 'defense', nations: [a, b], title: `Border dispute: ${A.name} and ${B.name}`,
          text: `${A.name} and ${B.name}, already on poor terms, now both claim the same borderlands${scarce ? ' and the water that runs through them' : ''}.`,
        });
      }
    }
    if (pair.tension > 0.5) {
      if (random(rng) < R.pIncident) {
        const was = pair.tension;
        pair.tension = Math.min(1, pair.tension + 0.1);
        if (was < 0.75 && pair.tension >= 0.75) {
          geoEvent(state, out, { topic: 'diplomacy', icon: 'defense', nations: [a, b], severity: 'notable', title: `Crisis: ${A.name} and ${B.name}`, text: `An incident between ${A.name} and ${B.name} has brought them to the brink. Tension stands at ${Math.round(pair.tension * 100)}%.` });
        }
      }
      if (sides[a] === 0 && sides[b] === 0) {
        const hazard = hazardOf(geo, pair, info, allied, age);
        if (hazard > 0 && random(rng) < 1 - Math.exp(-hazard * R.dt)) sparks.push(p);
      }
    }
    if (pair.tension > hotTension || pair.mediation > 0.05) stillHot.push(p);
  }
  // The pairs in crisis after this tick: those found in crisis when visited (every pair in crisis was visited).
  geo.hot = stillHot.sort((x, y) => x - y);
  for (const p of sparks) {
    const pair = pairs[p];
    if (sides[pair.a] === 0 && sides[pair.b] === 0) startWar(state, geo, info, p, sides, rng, out);
  }
}

function changeGovernment(state: GameState, geo: GeoState, i: number, to: GovernmentType, why: string, out: GameEvent[]): void {
  const nation = geo.nations[i];
  const before = governmentSpec(nation.government).name;
  nation.government = to;
  infoOf(geo).openness[i] = governmentSpec(to).openness;
  geoEvent(state, out, {
    topic: 'nation', icon: 'society', nations: [i], severity: importance(nation) > 0.03 ? 'notable' : 'info',
    title: `${nation.name}: ${governmentSpec(to).name}`, text: `${why} ${nation.name} is now governed as a ${governmentSpec(to).name.toLowerCase()} (before: ${before.toLowerCase()}).`,
  });
}

/** Forms of government change with the times and with a nation's fortunes. */
/** `dt` = equivalent years since the nation's last visit; the chances below are stated per two equivalent years. */
function stepGovernment(state: GameState, geo: GeoState, i: number, ctx: Ctx, dev: number, dt: number, rng: RngState, out: GameEvent[]): void {
  const nation = geo.nations[i];
  // Nothing to decide for a settled modern state: the common case.
  if (nation.stability >= 0.15 && nation.government !== 'transitional' && !governmentSpec(nation.government).archaic) return;
  const spec = governmentSpec(nation.government);
  const p = (chance: number): number => within(chance, dt / 2);
  if (spec.archaic) {
    if (ctx.eraIndex >= 6) {
      if (nextFloat(rng) < p(0.1)) {
        const to: GovernmentType = dev > 0.55 && nation.stability > 0.5 ? 'democracy' : nation.stability < 0.35 ? 'military'
          : nation.government === 'kingdom' && nation.stability > 0.55 ? 'monarchy' : 'authoritarian';
        changeGovernment(state, geo, i, to, 'The old order has given way to a modern state.', out);
      }
    } else if (ctx.eraIndex >= 2 && (nation.government === 'chiefdoms' || nation.government === 'city-states') && nation.tech > 0.5) {
      if (nextFloat(rng) < p(0.15)) changeGovernment(state, geo, i, 'kingdom', 'Its cities and chiefs have been united under one crown.', out);
    } else if (nation.government === 'kingdom' && nation.popShare > 0.1 && nextFloat(rng) < p(0.05)) {
      changeGovernment(state, geo, i, 'empire', 'It now rules many peoples.', out);
    }
    return;
  }
  if (nation.stability < 0.15 && nation.government !== 'transitional') {
    if (nextFloat(rng) < p(0.15)) {
      changeGovernment(state, geo, i, 'transitional', 'The government has fallen amid disorder.', out);
      nation.stability = Math.max(nation.stability, 0.2);
    }
  } else if (nation.government === 'transitional' && nextFloat(rng) < p(0.1)) {
    // A transition does not last: it ends in a constitution where the country can carry one, in a strongman where it cannot.
    const to: GovernmentType = dev > 0.4 && nation.stability > 0.25 ? 'democracy' : nation.stability > 0.25 ? 'hybrid' : 'authoritarian';
    changeGovernment(state, geo, i, to, to === 'authoritarian' ? 'The transition has ended in one-man rule.' : 'Order has returned and a constitution has been adopted.', out);
  }
}

/**
 * The independent development of the nations. Nations are revisited in rotation (see
 * GeoSchedule) and advanced by the time since their last visit; shares are renormalised by the caller.
 * `leaders[i]` is non-zero for the two nations leading a war.
 */
function stepNations(state: GameState, geo: GeoState, info: Info, ctx: Ctx, P: Plan, now: number, sides: Int32Array, leaders: Uint8Array, rng: RngState, out: GameEvent[]): void {
  const nations = geo.nations;
  const n = nations.length;
  const embargo = G.EMBARGO_STRENGTH, span = G.DEV_SPAN_LOG, lead = ctx.yLead, great = G.GREAT_SHARE;
  const factorsOf = economyFactors, techOf = techTarget, stabilityOf = stabilityTarget, infraOf = infrastructureTarget, readyOf = readinessTarget;
  const govern = stepGovernment, linksOf1 = nationLinks, growthOf = populationFactor, growthOfCapital = capitalGrowth, ratesOf = nationRates;
  const capitalLog = Math.log(geo.world.frontierCapital), perPotential = 1 / geo.world.meanPotential;
  const demography = demographyOf(geo, ctx);
  const factors: number[] = [0, 0, 0, 0, 0, 0, 0];
  const links = SCRATCH_LINKS;
  const crisisEvery = P.schedule.nationStrides[0], greatEvery = P.schedule.nationStrides[1], quietEvery = P.schedule.nationStrides[2];
  const tick = geo.tick;
  const home = geo.homeId === null ? -1 : info.index.get(geo.homeId) ?? -1;
  for (let i = 0; i < n; i++) {
    const nation = nations[i];
    const fighting = sides[i] !== 0;
    const slot = i + tick;
    // Which rotation is the nation on? In crisis: leading a war, under embargo, receiving investment, or the
    // home nation. Great or recovering: a large economy, or one under sanctions or in ruins. Quiet: the rest.
    if (leaders[i] !== 0 || nation.embargo || nation.aid > 0.05 || i === home) {
      if (slot % crisisEvery !== 0) continue;
    } else if (nation.gdpShare >= great || nation.sanctions > 0.1 || nation.devastation > 0.1) {
      if (slot % greatEvery !== 0) continue;
    } else if (slot % quietEvery !== 0) continue;
    // Bring it up to date: advance it by the time since it was last seen.
    const r = ratesOf(now - nation.seen);
    nation.seen = now;
    const dt = r.dt;
    linksOf1(geo, info, i, links);
    const trade = links[0];
    const y = nation.gdpShare / (nation.popShare > 1e-12 ? nation.popShare : 1e-12);
    const logIncome = Math.log(y / lead);
    let dev = 1 + logIncome / span;
    dev = dev > 1 ? 1 : dev < 0 ? 0 : dev;
    // Capital deepens where order and openness allow a nation to learn from the frontier, and erodes in disorder.
    let capital = nation.capital * growthOfCapital(nation, trade, capitalLog - Math.log(nation.capital), dt);
    capital = capital > 1e6 ? 1e6 : capital < 1e-6 ? 1e-6 : capital;
    nation.capital = capital;
    const potential = capital * factorsOf(nation, info, i, ctx, trade, factors) * perPotential;
    nation.popShare *= growthOf(nation, info, i, logIncome, demography, dt);
    nation.gdpShare = nation.popShare * y * Math.pow(potential / y, r.kY);
    nation.tech += (techOf(nation, dev, links[1], links[2]) - nation.tech) * r.kTech * (0.5 + nation.stability);
    nation.stability += (stabilityOf(nation, info, i, ctx, dev) - nation.stability) * r.kS;
    nation.infrastructure += (infraOf(nation, dev) - nation.infrastructure) * r.kI;
    let arms = nation.milBase + 0.06 * links[3] + (fighting ? 0.1 : 0);
    arms = arms > 0.4 ? 0.4 : arms;
    nation.milShare += (arms - nation.milShare) * r.kM;
    nation.readiness += (readyOf(nation, dev) - nation.readiness) * r.kR;
    if (!fighting) {
      nation.exhaustion *= r.keepWeary;
      nation.sanctions += ((nation.embargo ? embargo : 0) - nation.sanctions) * r.kSan;
    } else if (nation.embargo && nation.sanctions < embargo) {
      nation.sanctions += (embargo - nation.sanctions) * r.kSan;
    }
    nation.devastation *= r.keepHeal;
    nation.aid *= r.keepAid;
    govern(state, geo, i, ctx, dev, dt, rng, out);
  }
}

function meanOpinion(geo: GeoState, info: Info, i: number, members: number[]): { mean: number; count: number; worst: number } {
  let sum = 0, count = 0, worst = 1;
  const pairAt = info.pairAt, pairs = geo.pairs;
  for (const m of members) {
    if (m === i) continue;
    const p = pairAt.get(i < m ? i * 4096 + m : m * 4096 + i);
    if (p === undefined) continue;
    const o = pairs[p].opinion;
    sum += o;
    count++;
    if (o < worst) worst = o;
  }
  return { mean: count ? sum / count : 0, count, worst };
}

/**
 * Alliances and common markets: threatened nations seek protection, estranged members leave.
 * Nations reconsider in rotation (GeoSchedule.blocStride); a nation only considers blocs that one of its
 * friends belongs to.
 */
function stepBlocs(state: GameState, geo: GeoState, info: Info, ctx: Ctx, P: Plan, sides: Int32Array, mil: Int32Array, eco: Int32Array, bits: Int32Array, rng: RngState, out: GameEvent[]): void {
  if (ctx.eraIndex < 1) return;
  const nations = geo.nations, pairs = geo.pairs;
  const theirs = SCRATCH_LINKS;
  const stride = P.schedule.blocStride, chance = P.bloc;
  let emptied = false;
  for (let i = geo.tick % stride; i < nations.length; i += stride) {
    if (sides[i] !== 0) continue;
    const nation = nations[i];
    // One pass over its relations: how it stands with its bloc partners, how threatened it is, how much it trades.
    const list = info.pairsOf[i];
    let partnerSum = 0, partners = 0, threat = 0, trading = 0;
    for (let k = 0; k < list.length; k++) {
      const pair = pairs[list[k]];
      const j = pair.a === i ? pair.b : pair.a;
      if ((mil[i] & mil[j]) !== 0 || (eco[i] & eco[j]) !== 0) { partnerSum += pair.opinion; partners++; }
      if (pair.tension > threat) threat = pair.tension;
      if (pair.trade) trading++;
    }
    let inMilitary = mil[i] !== 0, inEconomic = eco[i] !== 0;
    // Only a nation on poor terms with its partners looks at each of its blocs in turn.
    if (partners > 0 && partnerSum / partners < 0.05) {
      inMilitary = false;
      inEconomic = false;
      for (const bloc of geo.blocs) {
        if (!bloc.members.includes(i)) continue;
        const o = meanOpinion(geo, info, i, bloc.members);
        if (o.count > 0 && o.mean < -0.1 && nextFloat(rng) < chance.leave) {
          bloc.members = bloc.members.filter((m) => m !== i);
          touchBlocs(geo);
          if (bloc.members.length < 2) emptied = true;
          geoEvent(state, out, { topic: 'alliance', icon: 'diplomacy', nations: [i], blocId: bloc.id, severity: 'notable', title: `${nation.name} leaves ${bloc.name}`, text: `Estranged from its partners, ${nation.name} has withdrawn from ${bloc.name}.` });
          continue;
        }
        if (bloc.kind === 'military') inMilitary = true; else inEconomic = true;
      }
    }
    const seekProtection = !inMilitary && threat > 0.5;
    const seekMarket = !inEconomic && list.length > 0 && trading / list.length > 0.5;
    if (!seekProtection && !seekMarket) continue;
    // The blocs its friends belong to, and the closest friend that is itself under threat.
    let friendsMil = 0, friendsEco = 0;
    let friend = -1, liking = 0.55;
    for (const p of list) {
      const pair = pairs[p];
      if (pair.opinion <= 0.3) continue;
      const j = pair.a === i ? pair.b : pair.a;
      friendsMil |= mil[j];
      friendsEco |= eco[j];
      if (seekProtection && pair.opinion > liking && sides[j] === 0) {
        nationLinks(geo, info, j, theirs);
        if (theirs[3] > 0.4) { friend = j; liking = pair.opinion; }
      }
    }
    // It considers only blocs that one of its friends belongs to.
    if (!(seekProtection && (friendsMil !== 0 || friend >= 0)) && !(seekMarket && friendsEco !== 0)) continue;
    const open = (kind: 'military' | 'economic'): typeof geo.blocs =>
      geo.blocs.filter((b, k) => b.kind === kind && ((kind === 'military' ? friendsMil : friendsEco) & bits[k]) !== 0 && !b.members.includes(i));
    if (seekProtection) {
      let best: (typeof geo.blocs)[number] | null = null, bestScore = 0.35;
      for (const bloc of open('military')) {
        const o = meanOpinion(geo, info, i, bloc.members);
        if (o.count > 0 && o.worst > -0.2 && o.mean > bestScore) { best = bloc; bestScore = o.mean; }
      }
      if (best) {
        if (nextFloat(rng) < chance.join) {
          best.members.push(i);
          best.members.sort((x, y) => x - y);
          touchBlocs(geo);
          geoEvent(state, out, { topic: 'alliance', icon: 'shield', nations: [i], blocId: best.id, severity: 'notable', title: `${nation.name} joins ${best.name}`, text: `Feeling threatened, ${nation.name} has sought the protection of ${best.name}.` });
        }
      } else if (friend >= 0 && geo.blocs.filter((b) => b.kind === 'military').length < G.MAX_BLOCS_PER_KIND && nextFloat(rng) < chance.found) {
        const bloc = { id: geo.nextId++, name: `${nation.name}–${nations[friend].name} Pact`, kind: 'military' as const, members: [i, friend].sort((x, y) => x - y), foundedAge: state.age };
        geo.blocs.push(bloc);
        touchBlocs(geo);
        geoEvent(state, out, { topic: 'alliance', icon: 'shield', nations: [i, friend], blocId: bloc.id, severity: 'notable', title: `New alliance: ${bloc.name}`, text: `${nation.name} and ${nations[friend].name}, both under threat, have pledged to defend each other.` });
      }
    }
    if (seekMarket) {
      for (const bloc of open('economic')) {
        const o = meanOpinion(geo, info, i, bloc.members);
        if (o.count >= 2 && o.mean > 0.3 && o.worst > -0.1) {
          if (nextFloat(rng) < chance.join * 0.5) {
            bloc.members.push(i);
            bloc.members.sort((x, y) => x - y);
            touchBlocs(geo);
            geoEvent(state, out, { topic: 'alliance', icon: 'trade', nations: [i], blocId: bloc.id, title: `${nation.name} joins ${bloc.name}`, text: `${nation.name} has joined the common market of ${bloc.name}.` });
          }
          break;
        }
      }
    }
  }
  if (emptied) {
    for (const bloc of geo.blocs) {
      if (bloc.members.length < 2) geoEvent(state, out, { topic: 'alliance', icon: 'diplomacy', nations: bloc.members, blocId: bloc.id, title: `${bloc.name} dissolves`, text: `${bloc.name} has lost its members and ceased to exist.` });
    }
    geo.blocs = geo.blocs.filter((b) => b.members.length >= 2);
    touchBlocs(geo);
  }
}

function tick(state: GameState, civ: CivState, out: GameEvent[]): void {
  const geo = state.geo!;
  const seed = nextUint32(state.rng);
  const rng: RngState = [seed, mixSeed(seed, 1), mixSeed(seed, 2), mixSeed(seed, 3) | 1];
  // The schedule of the era that has just passed.
  const P = geo.tickEq === PLAN_COARSE.eq ? PLAN_COARSE : PLAN_FINE;
  if (!geo.global && civ.research.completed.includes(G.GEO_GLOBAL_TECH)) {
    openWorld(geo, eraById(civ.era).index < G.FRICTION_BEFORE_ERA ? G.FRONTIER_FRICTION : 0);
    geoEvent(state, out, {
      topic: 'diplomacy', icon: 'globe', nations: [], always: true, severity: 'notable', title: 'One world',
      text: 'Ocean-going ships have put every power in reach of every other. Distant peoples now trade, compete and quarrel directly.',
    });
  }
  const info = infoOf(geo);
  const ctx = contextOf(geo, civ);
  const sides = warSides(geo, info.n);
  const leaders = new Uint8Array(info.n);
  for (const war of geo.wars) { leaders[war.attacker.leader] = 1; leaders[war.defender.leader] = 1; }
  const [mil, eco, bits] = blocMasks(geo, info.n);
  // Everything visited on this tick is brought up to the end of the interval it covers.
  const now = geo.clock + geo.tickEq;
  stepRelations(state, geo, info, ctx, P, now, sides, mil, eco, rng, out);
  stepNations(state, geo, info, ctx, P, now, sides, leaders, rng, out);
  stepBlocs(state, geo, info, ctx, P, sides, mil, eco, bits, rng, out);
  const lost = geo.wars.length ? stepWars(state, geo, civ, infoOf(geo), ctx, rng, out) : 0;
  if (lost > 0) civ.population *= 1 - Math.min(0.5, lost);
  let pop = 0, gdp = 0;
  const nations = geo.nations;
  for (let i = 0; i < nations.length; i++) { pop += nations[i].popShare; gdp += nations[i].gdpShare; }
  const perPop = 1 / pop, perGdp = 1 / gdp;
  for (let i = 0; i < nations.length; i++) { nations[i].popShare *= perPop; nations[i].gdpShare *= perGdp; }
  // The slow aggregates are surveyed every few ticks; the share of output at war is measured on every tick.
  refreshWorld(geo, civ, geo.tick % P.schedule.worldStride === 0);
  geo.clock = now;
  geo.tick++;
}

/**
 * Called by `advance` after every sub-step. Brings geopolitics into existence when the first
 * states appear, and takes the tick when its age has come. Returns true when the civilization's
 * modifiers may have changed.
 */
export function stepGeo(state: GameState, civ: CivState, out: GameEvent[]): boolean {
  if (!state.geo) {
    const geo = createGeo(state, civ);
    if (!geo) return false;
    state.geo = geo;
    geoEvent(state, out, {
      topic: 'nation', icon: 'globe', nations: [], always: true, severity: 'major', title: 'The first states',
      text: `With cities come rulers, borders and rivals. ${geo.nations.length} regional cultures now share the world — each with its own land, people and ambitions.`,
      consequences: ['Geopolitics unlocked: relations, trade, alliances and war between the world\'s cultures'],
    });
    return false;
  }
  if (state.age < state.geo.nextTickAge - AGE_EPSILON) return false;
  const before = civ.ext.world;
  tick(state, civ, out);
  // The next tick follows the tempo of the era the civilization is in now.
  const pace = eraById(civ.era).paceYears;
  const schedule = G.scheduleFor(pace);
  state.geo.tickEq = schedule.tickPaces * G.EQ_YEARS_PER_PACE;
  state.geo.nextTickAge = state.age + pace * schedule.tickPaces;
  return before !== civ.ext.world;
}
