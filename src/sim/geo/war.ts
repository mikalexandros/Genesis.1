/**
 * Strategic conflict. A war is fought in campaigns (one per geopolitics tick). Each campaign
 * compares the two sides on ten separate factors — technology, economy, population,
 * infrastructure, logistics, training, terrain, morale, supply and allies — and moves the front by
 * their weighted balance plus the fortunes of war. Wars cost both sides people, output and
 * stability, and end in a decisive result or a negotiated peace whose terms follow the front.
 */
import * as mathLib from '../../core/math';
import * as rngLib from '../../core/rng';
import type { RngState } from '../../core/rng';
import { formatCalendar, formatNumber } from '../../core/format';
import type {
  BattleRecord, CivState, GameEvent, GameState, GeoState, GeoTopic, IconId, NationState, PairState, WarCause, WarFactorId,
  WarOutcomeKind, WarSideState, WarState,
} from '../types';
import { PAIR_NEIGHBOUR } from '../types';
import * as erasData from '../data/eras';
import * as geoData from '../data/geo';
import { territory } from './catalog';
import {
  blocMasks, capability, climateStress, distanceBetween, ensurePairs, importance, infoOf, invalidateInfo, markHot, pairIndex, rebuildHot, settlePairs,
  tradeLinkOf, type Ctx, type Info,
} from './model';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, clamp01 } = mathLib;
const { nextFloat } = rngLib;
const { eraById } = erasData;
const G = { ...geoData };
const { governmentSpec } = geoData;

export const WAR_FACTORS: readonly { id: WarFactorId; label: string; weight: number; description: string }[] = [
  { id: 'technology', label: 'Technology', weight: 0.8, description: 'Technology level of the forces' },
  { id: 'economy', label: 'Economy', weight: 0.5, description: 'Output mobilised for the war, with outside support' },
  { id: 'population', label: 'Population', weight: 0.25, description: 'People available to serve, and their cohesion' },
  { id: 'infrastructure', label: 'Infrastructure', weight: 0.3, description: 'Roads, ports, power and industry behind the front' },
  { id: 'logistics', label: 'Logistics', weight: 0.8, description: 'Distance to the theatre and the means to cross it' },
  { id: 'training', label: 'Training', weight: 0.5, description: 'Readiness and training of the armed forces' },
  { id: 'terrain', label: 'Terrain and climate', weight: 0.8, description: 'Ground and climate favouring whoever defends it' },
  { id: 'morale', label: 'Morale', weight: 0.8, description: 'Stability at home, war weariness and what is at stake' },
  { id: 'supply', label: 'Supply', weight: 0.5, description: 'Fuel, food and trade the forces can draw on' },
  { id: 'allies', label: 'Allies', weight: 0.5, description: 'Capability brought by allies' },
];

const NF = WAR_FACTORS.length;
/** How many allies of a side send forces that count in the balance (the rest support it in name, and share its losses lightly). */
export const ALLIES_ENGAGED = 8;

/* ------------------------------------------------------------------ events */

export interface GeoEventInit {
  topic: GeoTopic;
  title: string;
  text: string;
  icon: IconId;
  nations: number[];
  severity?: GameEvent['severity'];
  consequences?: string[];
  warId?: number;
  blocId?: number;
  /** Always reported, however small the nations (player actions, wars). */
  always?: boolean;
}

/** Combined weight of the two leaders above which a war is a major event of the civilization's history. */
const MAJOR_WAR_WEIGHT = 0.2;
/** Combined weight above which an event between nations is world news. */
const NEWS_WEIGHT = 0.03;

/** Whether something between two nations is world news (see geoEvent): lets callers skip composing the text. */
export function isNews(geo: GeoState, a: number, b: number): boolean {
  const A = geo.nations[a], B = geo.nations[b];
  return importance(A) + importance(B) >= NEWS_WEIGHT || A.id === geo.homeId || B.id === geo.homeId;
}

/** Emits a geopolitical event when it is news: important nations, the home nation, or `always`. */
export function geoEvent(state: GameState, out: GameEvent[], init: GeoEventInit): void {
  const geo = state.geo!;
  let weight = 0;
  let home = false;
  for (const i of init.nations) {
    weight += importance(geo.nations[i]);
    if (geo.nations[i].id === geo.homeId) home = true;
  }
  if (!init.always && !home && weight < NEWS_WEIGHT) return;
  let severity = init.severity ?? 'info';
  if (home && severity === 'info') severity = 'notable';
  const event: GameEvent = {
    id: state.nextEventId++, age: state.age,
    kind: init.topic === 'trade' ? 'economy' : 'society', severity, title: init.title, text: init.text, icon: init.icon, topic: init.topic,
    ref: {
      ...(state.player.civId ? { civId: state.player.civId } : {}), nationIds: init.nations.map((i) => geo.nations[i].id),
      ...(init.warId !== undefined ? { warId: init.warId } : {}), ...(init.blocId !== undefined ? { blocId: init.blocId } : {}),
    },
  };
  if (init.consequences && init.consequences.length) event.consequences = init.consequences;
  out.push(event);
  geo.news.push(event);
  if (geo.news.length > G.NEWS_MAX + 40) geo.news.splice(0, geo.news.length - G.NEWS_MAX);
  // Only major events also enter the civilization's own log (see GeoState.news).
  if (severity === 'major') state.log.push(event);
}

/* ------------------------------------------------------------------ factors */

export interface FactorBalance {
  /** Raw strength of each side per factor (same order as WAR_FACTORS). */
  attacker: Float64Array;
  defender: Float64Array;
  /** Weighted log-ratio per factor; their sum is the net advantage (> 0 favours the attackers). */
  contribution: Float64Array;
  advantage: number;
}

/** How much of an ally's weight reaches the theatre: half next door, fading with distance. */
function allyReach(info: Info, ally: number, theatre: number): number {
  return 0.5 * Math.exp(-distanceBetween(info, ally, theatre) / 6000);
}

/** Distance between the two leaders' seats in km — fixed for the length of a war, so computed once per war. */
const LEADER_DISTANCE = new WeakMap<WarState, number>();
function leaderDistance(info: Info, war: WarState): number {
  let d = LEADER_DISTANCE.get(war);
  if (d === undefined) {
    d = distanceBetween(info, war.attacker.leader, war.defender.leader);
    LEADER_DISTANCE.set(war, d);
  }
  return d;
}

/** Reach of every ally of a side, in the order of `side.allies` (seats do not move during a war). */
const ALLY_REACH = new WeakMap<WarSideState, Float64Array>();
function reachOf(info: Info, side: WarSideState, theatre: number): Float64Array {
  let reach = ALLY_REACH.get(side);
  if (!reach || reach.length !== side.allies.length) {
    reach = new Float64Array(side.allies.length);
    for (let k = 0; k < reach.length; k++) reach[k] = allyReach(info, side.allies[k], theatre);
    ALLY_REACH.set(side, reach);
  }
  return reach;
}

function sideFactors(geo: GeoState, info: Info, ctx: Ctx, war: WarState, side: WarSideState, attacking: boolean, neighbours: boolean, out: Float64Array): void {
  const nations = geo.nations;
  const L = nations[side.leader];
  const theatre = war.defender.leader;
  let weight = 1, tech = L.tech, budget = L.gdpShare * (L.milShare + 0.03), people = L.popShare * (0.5 + L.stability), allied = 0;
  // Allies are listed strongest first; the strongest ALLIES_ENGAGED of them carry the fight.
  const reach = side.allies.length ? reachOf(info, side, theatre) : null;
  const engaged = Math.min(side.allies.length, ALLIES_ENGAGED);
  for (let k = 0; k < engaged; k++) {
    const c = reach![k];
    const N = nations[side.allies[k]];
    weight += c;
    tech += c * N.tech;
    budget += c * N.gdpShare * (N.milShare + 0.02);
    people += c * N.popShare * (0.5 + N.stability);
    allied += c * capability(N);
  }
  // The side on its own soil holds the ground: normally the defender; the attacker once it has been thrown far back.
  const onDefensive = attacking ? war.front < -0.5 : war.front >= -0.5;
  const severe = Math.abs(info.lat[side.leader]) > 55 || info.water[side.leader] < 0.15 ? 1 : 0;
  out[0] = Math.exp(2 * (tech / weight));
  out[1] = budget * (1 + side.support);
  out[2] = people;
  out[3] = 0.3 + L.infrastructure;
  out[4] = attacking
    ? Math.exp(-(neighbours ? 300 : leaderDistance(info, war)) / (1500 * (0.4 + L.tech + 0.4 * info.coastal[side.leader])))
    : 1;
  out[5] = 0.2 + L.readiness;
  out[6] = onDefensive ? 1 + 0.8 * info.terrain[side.leader] + 0.3 * severe + 0.2 * climateStress(info, side.leader, ctx) : 1;
  out[7] = Math.max(0.1, (attacking ? 0.4 + (war.cause === 'dispute' ? 0.1 : 0) : 0.65) + L.stability - (attacking ? 0.6 : 0.5) * L.exhaustion);
  out[8] = Math.max(0.1, 0.4 + 0.3 * info.energy[side.leader] + 0.3 * info.arable[side.leader] + 0.2 * tradeLinkOf(geo, info, side.leader) - 0.4 * L.sanctions + 0.4 * side.support);
  out[9] = 1 + Math.min(3, allied / Math.max(1e-12, capability(L)));
}

/** The balance of every factor in a war as things stand. `into` may supply the arrays to fill (the step reuses one set). */
export function warBalance(geo: GeoState, info: Info, ctx: Ctx, war: WarState, into?: FactorBalance): FactorBalance {
  const balance = into ?? { attacker: new Float64Array(NF), defender: new Float64Array(NF), contribution: new Float64Array(NF), advantage: 0 };
  const { attacker, defender, contribution } = balance;
  const pair = geo.pairs[pairIndex(geo, war.attacker.leader, war.defender.leader)];
  const neighbours = !!pair && (pair.kind & PAIR_NEIGHBOUR) !== 0;
  sideFactors(geo, info, ctx, war, war.attacker, true, neighbours, attacker);
  sideFactors(geo, info, ctx, war, war.defender, false, neighbours, defender);
  let advantage = 0;
  for (let k = 0; k < NF; k++) {
    contribution[k] = WAR_FACTORS[k].weight * clamp(Math.log(Math.max(1e-12, attacker[k]) / Math.max(1e-12, defender[k])), -2.5, 2.5);
    advantage += contribution[k];
  }
  balance.advantage = advantage;
  return balance;
}

/** The step's own set of arrays for `warBalance`. */
const STEP_BALANCE: FactorBalance = { attacker: new Float64Array(NF), defender: new Float64Array(NF), contribution: new Float64Array(NF), advantage: 0 };

/** Length of a campaign relative to the two equivalent years the war constants are stated for. */
export function campaignScale(geo: GeoState): number {
  return geo.tickEq / 2;
}

/** Chance that the next campaign ends in a negotiated peace: exhaustion on both sides, mediation, and deadlock bring the sides to the table. */
export function peaceChance(geo: GeoState, war: WarState): number {
  if (war.ticks < 1) return 0;
  const a = geo.nations[war.attacker.leader], d = geo.nations[war.defender.leader];
  const scale = campaignScale(geo);
  const deadlock = war.ticks * scale >= 4 && Math.abs(war.front) < 0.3 ? 0.2 : 0;
  const perTwoYears = clamp(0.6 * 0.5 * (a.exhaustion + d.exhaustion) + 0.35 * war.mediation + deadlock - 0.15, 0, 0.9);
  return 1 - Math.pow(1 - perTwoYears, scale);
}

/* ------------------------------------------------------------------ participation */

/** +warId for nations on an attacking side, −warId on a defending side, 0 at peace. */
export function warSides(geo: GeoState, n: number): Int32Array {
  const sides = new Int32Array(n);
  for (const war of geo.wars) {
    sides[war.attacker.leader] = war.id;
    for (const i of war.attacker.allies) sides[i] = war.id;
    sides[war.defender.leader] = -war.id;
    for (const i of war.defender.allies) sides[i] = -war.id;
  }
  return sides;
}

function names(geo: GeoState, list: number[]): string {
  const ns = list.map((i) => geo.nations[i].name);
  return ns.length <= 1 ? ns.join('') : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}

const CAUSE_TEXT: Record<WarCause, string> = {
  dispute: 'a territorial dispute', rivalry: 'long-standing hostility', resources: 'competition for scarce water and land', instability: 'disorder spilling across the border',
};

export function causeText(war: WarState, pair: PairState | undefined): string {
  if (war.cause === 'dispute' && pair?.disputeName) return `the dispute over ${pair.disputeName}`;
  return CAUSE_TEXT[war.cause];
}

/** War breaks out between a pair. The stronger-looking side attacks six times out of seven. */
export function startWar(state: GameState, geo: GeoState, info: Info, p: number, sides: Int32Array, rng: RngState, out: GameEvent[]): void {
  const pair = geo.pairs[p];
  const nations = geo.nations;
  const stronger = capability(nations[pair.a]) * (0.5 + nations[pair.a].stability) >= capability(nations[pair.b]) * (0.5 + nations[pair.b].stability) ? pair.a : pair.b;
  const weaker = stronger === pair.a ? pair.b : pair.a;
  const attackerIdx = nextFloat(rng) < 0.85 ? stronger : weaker;
  const defenderIdx = attackerIdx === pair.a ? pair.b : pair.a;
  const A = nations[attackerIdx], D = nations[defenderIdx];
  const cause: WarCause = pair.dispute > 0.15 ? 'dispute'
    : info.water[pair.a] < 0.3 && info.water[pair.b] < 0.3 && (pair.kind & PAIR_NEIGHBOUR) ? 'resources'
      : Math.min(A.stability, D.stability) < 0.3 ? 'instability' : 'rivalry';
  // Mutual-defence partners of the defender join, unless they are bound to the attacker too or already fighting.
  const [mil] = blocMasks(geo, info.n);
  const allies: number[] = [];
  for (let i = 0; i < info.n; i++) {
    if (i === attackerIdx || i === defenderIdx || sides[i] !== 0) continue;
    if ((mil[i] & mil[defenderIdx]) !== 0 && (mil[i] & mil[attackerIdx]) === 0) allies.push(i);
  }
  allies.sort((x, y) => capability(nations[y]) - capability(nations[x]) || x - y);
  const war: WarState = {
    id: geo.nextId++, name: `${A.name}–${D.name} War`, cause,
    attacker: { leader: attackerIdx, allies: [], casualties: 0, cost: 0, support: 0 },
    defender: { leader: defenderIdx, allies, casualties: 0, cost: 0, support: 0 },
    startedAge: state.age, front: 0, ticks: 0, mediation: 0, battles: [],
  };
  geo.wars.push(war);
  sides[attackerIdx] = war.id;
  sides[defenderIdx] = -war.id;
  for (const i of allies) sides[i] = -war.id;
  pair.tension = 1;
  pair.trade = false;
  pair.science = false;
  markHot(geo, p);
  // Those who think ill of the aggressor, and the defender's allies, answer with sanctions.
  let coalition = 0;
  for (const q of info.pairsOf[attackerIdx]) {
    const other = geo.pairs[q].a === attackerIdx ? geo.pairs[q].b : geo.pairs[q].a;
    if (geo.pairs[q].opinion < -0.2 || allies.includes(other)) coalition += nations[other].gdpShare;
    if (allies.includes(other)) geo.pairs[q].grievance = Math.max(geo.pairs[q].grievance, 0.3);
  }
  if (geo.global) A.sanctions = Math.max(A.sanctions, Math.min(0.8, 2 * coalition));
  const consequences = [`Cause: ${causeText(war, pair)}`];
  if (allies.length) consequences.push(`${names(geo, allies)} ${allies.length === 1 ? 'comes' : 'come'} to the defence of ${D.name}`);
  if (A.sanctions > 0.05) consequences.push(`Sanctions on ${A.name}: ${Math.round(A.sanctions * 100)}% strength`);
  const weight = importance(A) + importance(D);
  geoEvent(state, out, {
    topic: 'war', severity: weight > MAJOR_WAR_WEIGHT ? 'major' : 'notable', icon: 'military', always: true, warId: war.id,
    title: `War: ${A.name} and ${D.name}`,
    text: `After years of rising tension, ${A.name} has gone to war with ${D.name} over ${causeText(war, pair)}.`,
    consequences, nations: [attackerIdx, defenderIdx, ...allies],
  });
}

/* ------------------------------------------------------------------ territory */

/**
 * Moves territory from `from` to `to`. A multi-territory loser cedes the border territory
 * nearest the winner (the map changes); otherwise a border province changes hands — land, people
 * and output move, the map cell does not. Returns what happened, in words.
 */
export function transferTerritory(geo: GeoState, from: number, to: number, share: number, friction: number): string {
  const loser = geo.nations[from], winner = geo.nations[to];
  const info = infoOf(geo);
  let moved = clamp(share, 0.01, 0.5);
  let what = '';
  if (loser.cells.length > 1) {
    const winnerCells = new Set(winner.cells);
    const candidates = loser.cells.slice(1).filter((c) => territory(c).neighbours.some((nb) => winnerCells.has(nb)));
    const pool = candidates.length ? candidates : [];
    if (pool.length) {
      pool.sort((x, y) => {
        const tx = territory(x), ty = territory(y);
        return Math.hypot(tx.lat - info.lat[to], tx.lon - info.lon[to]) - Math.hypot(ty.lat - info.lat[to], ty.lon - info.lon[to]) || (x < y ? -1 : 1);
      });
      const cell = pool[0];
      moved = clamp(territory(cell).areaKm2 / Math.max(1, loser.landKm2), 0.01, 0.6);
      loser.cells = loser.cells.filter((c) => c !== cell);
      winner.cells.push(cell);
      what = `the lands of present-day ${territory(cell).name}`;
    }
  }
  // A border province: never more land than half of what the winner already holds, nor more people than a fifth of its own.
  if (!what) moved = Math.min(moved, (0.5 * winner.landKm2) / Math.max(1, loser.landKm2), (0.4 * winner.popShare) / Math.max(1e-12, loser.popShare));
  const land = loser.landKm2 * moved;
  // People are less dense on a frontier than in the heartland: half the proportional share moves.
  const pop = loser.popShare * moved * 0.5, gdp = loser.gdpShare * moved * 0.5;
  loser.landKm2 -= land; winner.landKm2 += land;
  loser.popShare -= pop; winner.popShare += pop;
  loser.gdpShare -= gdp; winner.gdpShare += gdp;
  if (what) {
    invalidateInfo(geo);
    settlePairs(geo, ensurePairs(geo), friction);
    rebuildHot(geo);
  }
  return what || `a border province (${formatNumber(land, 'long', 2)} km²)`;
}

/* ------------------------------------------------------------------ ending */

const OUTCOME_LABEL: Record<WarOutcomeKind, string> = {
  stalemate: 'Stalemate', concessions: 'Concessions', territory: 'Territory changes hands', 'regime-change': 'Regime change',
};
export function outcomeLabel(kind: WarOutcomeKind): string {
  return OUTCOME_LABEL[kind];
}

function endWar(state: GameState, geo: GeoState, civ: CivState, war: WarState, negotiated: boolean, out: GameEvent[]): void {
  const nations = geo.nations;
  const pair = geo.pairs[pairIndex(geo, war.attacker.leader, war.defender.leader)];
  const f = war.front, m = Math.abs(f);
  const winnerSide: 'attacker' | 'defender' | null = m < 0.25 ? null : f > 0 ? 'attacker' : 'defender';
  const w = winnerSide === 'attacker' ? war.attacker.leader : war.defender.leader;
  const l = winnerSide === 'attacker' ? war.defender.leader : war.attacker.leader;
  const W = nations[w], L = nations[l];
  const terms: string[] = [];
  let kind: WarOutcomeKind;
  if (!winnerSide) {
    kind = 'stalemate';
    terms.push('Ceasefire along the line of contact; neither side gains');
    if (pair && pair.dispute > 0) {
      pair.dispute *= 0.8;
      terms.push('The dispute is frozen, not settled');
    }
  } else if (m >= 0.95 && L.stability < 0.4 && capability(W) > 2 * capability(L)) {
    kind = 'regime-change';
    const before = governmentSpec(L.government).name;
    const archaic = governmentSpec(L.government).archaic;
    L.government = archaic ? (L.government === 'kingdom' ? 'chiefdoms' : 'kingdom')
      : governmentSpec(W.government).openness > 0.7 ? (L.government === 'transitional' ? 'hybrid' : 'transitional')
        : L.government === 'authoritarian' ? 'military' : 'authoritarian';
    L.stability = Math.min(L.stability, 0.3);
    infoOf(geo).openness[l] = governmentSpec(L.government).openness;
    terms.push(`The government of ${L.name} falls (${before} → ${governmentSpec(L.government).name}) and a new one aligned with ${W.name} takes its place`);
    if (pair) {
      pair.affinity = clamp(pair.affinity + 0.5, -1, 1);
      if (pair.dispute > 0) { pair.dispute = 0; pair.disputeName = ''; terms.push(`The dispute is settled on ${W.name}'s terms`); }
    }
  } else if (m >= 0.65 && (war.cause === 'dispute' || war.cause === 'resources' || geo.phase === 'cultures')) {
    kind = 'territory';
    const what = transferTerritory(geo, l, w, 0.04 + 0.08 * m, eraById(civ.era).index < G.FRICTION_BEFORE_ERA ? G.FRONTIER_FRICTION : 0);
    terms.push(`${L.name} cedes ${what} to ${W.name}`);
    if (pair && pair.dispute > 0) { pair.dispute = 0; pair.disputeName = ''; }
    L.stability = Math.max(0.02, L.stability - 0.1);
  } else {
    kind = 'concessions';
    if (pair && pair.dispute > 0) {
      pair.dispute = 0; pair.disputeName = '';
      terms.push(`${L.name} gives up its claim: the dispute is settled in ${W.name}'s favour`);
    } else {
      const reparations = 0.01 * L.gdpShare;
      L.gdpShare -= reparations; W.gdpShare += reparations;
      L.capital *= 0.99;
      terms.push(`${L.name} pays reparations of 1% of its output and accepts limits on its forces`);
      L.milBase *= 0.85;
    }
    L.stability = Math.max(0.02, L.stability - 0.08);
  }
  if (pair) {
    pair.grievance = Math.max(pair.grievance, kind === 'stalemate' ? 0.6 : 0.45);
    pair.truceUntil = state.age + G.TRUCE_EQ_YEARS * yearsPerEq(civ);
    pair.tension = Math.min(pair.tension, 0.5);
    pair.mediation = Math.max(pair.mediation, war.mediation);
    markHot(geo, pairIndex(geo, war.attacker.leader, war.defender.leader));
  }
  war.endedAge = state.age;
  war.outcome = { kind, winner: winnerSide, terms };
  geo.wars = geo.wars.filter((x) => x !== war);
  geo.pastWars.push(war);
  if (geo.pastWars.length > G.WAR_HISTORY) geo.pastWars.splice(0, geo.pastWars.length - G.WAR_HISTORY);
  const dead = war.attacker.casualties + war.defender.casualties;
  const weight = importance(nations[war.attacker.leader]) + importance(nations[war.defender.leader]);
  geoEvent(state, out, {
    topic: 'peace', severity: weight > MAJOR_WAR_WEIGHT ? 'major' : 'notable', icon: 'diplomacy', always: true, warId: war.id,
    title: `${war.name} ends: ${OUTCOME_LABEL[kind].toLowerCase()}`,
    text: `${negotiated ? 'A peace has been negotiated' : 'The fighting is over'} in the war that began in ${formatCalendar(war.startedAge)}. `
      + (winnerSide ? `${W.name} prevailed over ${L.name}.` : 'Neither side prevailed.'),
    consequences: [...terms, `Lives lost: about ${formatNumber(dead, 'long', 2)}`,
      `Cost: ${war.attacker.cost.toFixed(2)} years of output for ${nations[war.attacker.leader].name}, ${war.defender.cost.toFixed(2)} for ${nations[war.defender.leader].name}`],
    nations: [war.attacker.leader, war.defender.leader, ...war.attacker.allies, ...war.defender.allies],
  });
}

/** Calendar years per equivalent year at the civilization's present tempo. */
export function yearsPerEq(civ: CivState): number {
  return eraById(civ.era).paceYears / G.EQ_YEARS_PER_PACE;
}

/* ------------------------------------------------------------------ campaigns */

function lose(nation: NationState, share: number): number {
  const lost = nation.popShare * Math.min(0.05, share);
  nation.popShare -= lost;
  return lost;
}

/** Fights one campaign of every war in progress. Returns the share of the world's people lost. */
export function stepWars(state: GameState, geo: GeoState, civ: CivState, info: Info, ctx: Ctx, rng: RngState, out: GameEvent[]): number {
  if (!geo.wars.length) return 0;
  const nations = geo.nations;
  let lostShare = 0;
  const tickYears = (geo.tickEq / G.EQ_YEARS_PER_PACE) * ctx.pace;
  const scale = campaignScale(geo);
  const eqYears = 2 * scale;
  const keepSupport = Math.pow(0.6, scale), keepMediation = Math.pow(0.7, scale);
  for (const war of [...geo.wars]) {
    // A war that has just broken out is fought from the next tick on.
    if (war.startedAge >= state.age) continue;
    const A = nations[war.attacker.leader], D = nations[war.defender.leader];
    const balance = warBalance(geo, info, ctx, war, STEP_BALANCE);
    const before = war.front;
    const chance = (nextFloat(rng) - 0.5) * 2 * G.WAR_NOISE * Math.sqrt(scale);
    war.front = clamp(before + G.WAR_FRONT_RATE * scale * Math.tanh(balance.advantage / 1.5) + chance, -1, 1);
    // Evenly matched wars are the costly ones.
    const intensity = (0.5 + 0.5 * (1 - Math.min(1, Math.abs(balance.advantage) / 2))) * scale;
    // Losses scale with the forces engaged — bounded by the smaller side — not with the size of the larger nation.
    const engaged = Math.min(Math.sqrt(A.popShare * D.popShare), 3 * Math.min(A.popShare, D.popShare));
    const lossA = (G.WAR_LOSS_RATE * intensity * (1 + D.tech) * (balance.advantage < 0 ? 1.5 : 1) * engaged) / A.popShare;
    const lossD = (G.WAR_LOSS_RATE * intensity * (1 + A.tech) * (balance.advantage > 0 ? 1.5 : 1) * 1.3 * engaged) / D.popShare;
    let deadA = lose(A, lossA), deadD = lose(D, lossD);
    for (const i of war.attacker.allies) deadA += lose(nations[i], 0.2 * lossA * Math.min(1, A.popShare / nations[i].popShare));
    for (const i of war.defender.allies) deadD += lose(nations[i], 0.2 * lossD * Math.min(1, D.popShare / nations[i].popShare));
    lostShare += deadA + deadD;
    war.attacker.casualties += deadA * ctx.population;
    war.defender.casualties += deadD * ctx.population;
    // The war is fought on the defender's soil until the defender carries it back across the border.
    const onAttackerSoil = war.front < -0.3;
    const damageD = G.WAR_DAMAGE * intensity * (onAttackerSoil ? 0.3 : 1);
    const damageA = G.WAR_DAMAGE * intensity * (onAttackerSoil ? 1 : 0.15);
    D.devastation = clamp01(D.devastation + damageD);
    A.devastation = clamp01(A.devastation + damageA);
    war.attacker.cost += A.milShare * eqYears + 0.5 * damageA;
    war.defender.cost += D.milShare * eqYears + 0.5 * damageD;
    A.exhaustion = clamp01(A.exhaustion + G.WAR_WEARINESS * intensity * (1.3 - A.stability) * (balance.advantage < 0 ? 1.5 : 1));
    D.exhaustion = clamp01(D.exhaustion + G.WAR_WEARINESS * intensity * (1.3 - D.stability) * (balance.advantage > 0 ? 1.5 : 1));
    for (const i of war.attacker.allies) nations[i].exhaustion = clamp01(nations[i].exhaustion + 0.25 * G.WAR_WEARINESS * intensity);
    for (const i of war.defender.allies) nations[i].exhaustion = clamp01(nations[i].exhaustion + 0.25 * G.WAR_WEARINESS * intensity);
    // The three factors that weighed most in this campaign, strongest first.
    const decisive: BattleRecord['decisive'] = [];
    const used = [false, false, false, false, false, false, false, false, false, false];
    for (let round = 0; round < 3; round++) {
      let best = -1, weight = 0.05;
      for (let k = 0; k < NF; k++) {
        const w = Math.abs(balance.contribution[k]);
        if (!used[k] && w > weight) { best = k; weight = w; }
      }
      if (best < 0) break;
      used[best] = true;
      decisive.push({ factor: WAR_FACTORS[best].id, side: balance.contribution[best] > 0 ? 'attacker' : 'defender' });
    }
    const battle: BattleRecord = {
      age: state.age, years: tickYears, frontBefore: before, frontAfter: war.front, advantage: balance.advantage,
      decisive,
      attackerLosses: deadA * ctx.population, defenderLosses: deadD * ctx.population,
    };
    war.battles.push(battle);
    if (war.battles.length > G.WAR_BATTLES_KEPT) war.battles.shift();
    war.ticks++;
    war.attacker.support *= keepSupport;
    war.defender.support *= keepSupport;
    const p = peaceChance(geo, war);
    war.mediation *= keepMediation;
    if (Math.abs(war.front) >= 1) endWar(state, geo, civ, war, false, out);
    else if (nextFloat(rng) < p || (A.exhaustion > 0.95 && D.exhaustion > 0.95)) endWar(state, geo, civ, war, true, out);
  }
  return lostShare;
}
