/** Geopolitics view models: pure queries for the UI and the renderer (see the view types in sim/types.ts). */
import { clamp01 } from '../../core/math';
import { hashString } from '../../core/rng';
import { formatCalendar, formatMoney, formatNumber, formatPercent } from '../../core/format';
import type {
  BattleRecord, BattleView, BlocView, CivState, DriverView, EffectView, GameEvent, GameState, GeoActionView, GeoMapCell, GeoMapMode, GeoMapView,
  GeoState, GeoStatusView, NationDetailView, NationId, NationState, NationSummaryView, PairState, RelationStatus, RelationSummaryView,
  RelationView, TerritoryView, WarFactorView, WarSideState, WarSideView, WarState, WarView,
} from '../types';
import { PAIR_NEIGHBOUR } from '../types';
import { eraById } from '../data/eras';
import * as G from '../data/geo';
import { governmentSpec } from '../data/geo';
import { findStat } from '../data/stats';
import { findTech } from '../data/techs';
import { TERRITORIES, findTerritory, territory, type Territory } from './catalog';
import { actionView } from './commands';
import {
  ECONOMY_FACTORS, ECONOMY_FACTOR_LABELS, blankTerms, blocMasks, capability, climateStress, contextOf, developmentOf, distanceBetween,
  economyFactors, environmentQuality, infoOf, linksOf, localPollution, nationIndex, opennessGap, opinionTarget, pairIndex, regionName, relationTerms,
  stabilityTerms, tensionTarget, warHazard, wantedPhase, type Ctx, type Info, type Links,
} from './model';
import { demographyOf, growthDifferential, worldEffects } from './step';
import { WAR_FACTORS, causeText, outcomeLabel, peaceChance, warBalance, warSides, yearsPerEq } from './war';

function civOf(state: GameState): CivState | null {
  return state.player.civId ? state.civs[state.player.civId] ?? null : null;
}

interface Frame { geo: GeoState; civ: CivState; info: Info; ctx: Ctx; links: Links; sides: Int32Array; mil: Int32Array; eco: Int32Array; totalCapability: number; rank: Int32Array }

function frame(state: GameState): Frame | null {
  const geo = state.geo;
  const civ = civOf(state);
  if (!geo || !civ) return null;
  const info = infoOf(geo);
  const [mil, eco] = blocMasks(geo, info.n);
  let totalCapability = 0;
  for (const nation of geo.nations) totalCapability += capability(nation);
  const order = geo.nations.map((_, i) => i).sort((x, y) => geo.nations[y].gdpShare - geo.nations[x].gdpShare || x - y);
  const rank = new Int32Array(info.n);
  order.forEach((i, r) => { rank[i] = r + 1; });
  return { geo, civ, info, ctx: contextOf(geo, civ), links: linksOf(geo, info), sides: warSides(geo, info.n), mil, eco, totalCapability: Math.max(1e-30, totalCapability), rank };
}

function effectView(stat: string, op: 'add' | 'mul', value: number): EffectView {
  const def = findStat(stat);
  return {
    stat, label: def?.label ?? stat,
    valueText: op === 'mul' ? formatPercent(value, { signed: true }) : `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)} pts`,
    good: def ? (value >= 0) === def.higherIsBetter : value >= 0,
  };
}

/* ------------------------------------------------------------------ status */

export function geoStatus(state: GameState): GeoStatusView {
  const civ = civOf(state);
  const geo = state.geo;
  if (!geo || !civ) {
    const tech = findTech(G.GEO_UNLOCK_TECH);
    const earth = civ ? wantedPhase(state, civ) !== 'nations' : false;
    return {
      phase: 'locked',
      text: earth
        ? 'There are no states yet. People live in bands and villages without borders or rulers; geopolitics begins when the first cities are founded.'
        : 'This game has no nations.',
      unlockTech: earth && tech ? { id: tech.id, name: tech.name } : null,
      homeId: null, nationCount: 0, blocCount: 0, warCount: 0, agreements: { trade: 0, science: 0, disputes: 0 },
      integration: 0, science: 0, warShare: 0, meanTension: 0, worldEffects: [], tickYears: 0,
    };
  }
  let trade = 0, science = 0, disputes = 0, tension = 0;
  for (const pair of geo.pairs) {
    if (pair.trade) trade++;
    if (pair.science) science++;
    if (pair.dispute > 0) disputes++;
    tension += pair.tension;
  }
  return {
    phase: geo.phase,
    text: geo.phase === 'nations'
      ? 'The world is divided into sovereign nations. Each develops on its own; together they add up to humanity.'
      : geo.global
        ? 'The world is shared by regional cultures that grew from the first cities. Ocean navigation has put them all in contact.'
        : 'The world is shared by regional cultures that grew from the first cities. Each knows only its neighbours; distant peoples are beyond reach until ocean navigation.',
    unlockTech: null, homeId: geo.homeId, nationCount: geo.nations.length, blocCount: geo.blocs.length, warCount: geo.wars.length,
    agreements: { trade, science, disputes }, integration: geo.world.integration, science: geo.world.science, warShare: geo.world.warShare,
    meanTension: geo.pairs.length ? tension / geo.pairs.length : 0,
    worldEffects: worldEffects(geo).map((e) => effectView(e.stat, e.op, e.value)),
    tickYears: eraById(civ.era).paceYears * G.scheduleFor(eraById(civ.era).paceYears).tickPaces,
  };
}

/** The world's news, newest first; optionally only the events that involve one nation. */
export function geoNews(state: GameState, nationId?: NationId | null): GameEvent[] {
  const news = state.geo?.news ?? [];
  const list = nationId ? news.filter((e) => e.ref?.nationIds?.includes(nationId)) : news.slice();
  return list.reverse();
}

/* ------------------------------------------------------------------ territories */

function territoryView(t: Territory, owner: NationId | null): TerritoryView {
  return { id: t.id, featureId: t.featureId, featureName: t.featureName, name: t.name, nationId: owner, smallOnly: t.smallOnly };
}

/** Every map cell with its present owner. Before geopolitics exists every cell is unowned. */
export function territoryViews(state: GameState): TerritoryView[] {
  const geo = state.geo;
  const owner = geo ? infoOf(geo).owner : null;
  return TERRITORIES.map((t) => {
    const i = owner?.get(t.id);
    return territoryView(t, i === undefined ? null : geo!.nations[i].id);
  });
}

/* ------------------------------------------------------------------ nations */

function hueOf(id: NationId): number {
  return (hashString(id) % 3600) / 3600;
}

function blocIdsOf(geo: GeoState, i: number): number[] {
  return geo.blocs.filter((b) => b.members.includes(i)).map((b) => b.id);
}

function summary(f: Frame, i: number): NationSummaryView {
  const nation = f.geo.nations[i];
  const seat = territory(nation.cells[0]);
  const population = nation.popShare * f.ctx.population, gdp = nation.gdpShare * f.ctx.gdp;
  return {
    id: nation.id, name: nation.name, government: nation.government, governmentName: governmentSpec(nation.government).name,
    capital: { name: f.geo.phase === 'nations' ? seat.capital : `present-day ${seat.name}`, lat: seat.lat, lon: seat.lon },
    region: regionName(nation), population, gdp, gdpPerCapita: population > 0 ? gdp / population : 0, tech: nation.tech,
    stability: nation.stability, militaryShare: capability(nation) / f.totalCapability, rank: f.rank[i],
    isMajor: f.rank[i] <= G.MAJOR_POWERS, isHome: nation.id === f.geo.homeId, atWar: f.sides[i] !== 0, blocIds: blocIdsOf(f.geo, i), hue: hueOf(nation.id),
  };
}

/** Every nation, largest economy first. Empty before geopolitics exists. */
export function nationViews(state: GameState): NationSummaryView[] {
  const f = frame(state);
  if (!f) return [];
  return f.geo.nations.map((_, i) => summary(f, i)).sort((a, b) => a.rank - b.rank);
}

function statusOf(f: Frame, pair: PairState | null, i: number, j: number): RelationStatus {
  if (f.sides[i] !== 0 && f.sides[i] === -f.sides[j]) return 'war';
  if ((f.mil[i] & f.mil[j]) !== 0) return 'allied';
  const opinion = pair ? pair.opinion : estimateOpinion(f, i, j);
  const tension = pair ? pair.tension : 0;
  if (tension > 0.6 || opinion < -0.45) return 'hostile';
  if (tension > 0.35 || opinion < -0.15) return 'tense';
  if (opinion > 0.3) return 'friendly';
  return 'neutral';
}

/** Opinion two nations without direct dealings would have: ideology and shared blocs only. */
function estimateOpinion(f: Frame, i: number, j: number): number {
  const a = f.geo.nations[i], b = f.geo.nations[j];
  return 0.15 - 0.35 * opennessGap(a, b)
    + ((f.mil[i] & f.mil[j]) !== 0 ? 0.35 : 0) + ((f.eco[i] & f.eco[j]) !== 0 ? 0.15 : 0);
}

function relationSummary(f: Frame, i: number, p: number): RelationSummaryView {
  const pair = f.geo.pairs[p];
  const j = pair.a === i ? pair.b : pair.a;
  return {
    id: f.geo.nations[j].id, name: f.geo.nations[j].name, status: statusOf(f, pair, i, j), opinion: pair.opinion, tension: pair.tension,
    trade: pair.trade, science: pair.science, allied: (f.mil[i] & f.mil[j]) !== 0, dispute: pair.dispute, neighbour: (pair.kind & PAIR_NEIGHBOUR) !== 0,
  };
}

const driver = (id: string, label: string, value: number, good = value >= 0): DriverView => ({ id, label, value, good });

export function nationView(state: GameState, id: NationId): NationDetailView | null {
  const f = frame(state);
  if (!f) return null;
  const i = nationIndex(f.geo, id);
  if (i < 0) return null;
  const { geo, civ, info, ctx, links } = f;
  const nation = geo.nations[i];
  const base = summary(f, i);
  const dev = developmentOf(nation, ctx);
  const factors: number[] = [];
  const potential = (nation.capital * economyFactors(nation, info, i, ctx, links.trade[i], factors)) / geo.world.meanPotential;
  const y = nation.gdpShare / nation.popShare;
  const growth = growthDifferential(nation, info, i, Math.log(y / ctx.yLead), demographyOf(geo, ctx));
  const perYear = 1 / yearsPerEq(civ);
  const st = stabilityTerms(nation, info, i, ctx, dev);
  const act = (cmd: Parameters<typeof actionView>[2], key: string): GeoActionView => actionView(state, civ, cmd, key);
  const actions: GeoActionView[] = [
    act({ type: 'geo.home', civId: civ.id, nationId: nation.id === geo.homeId ? null : nation.id }, 'home'),
    act({ type: 'geo.invest', civId: civ.id, nationId: nation.id }, 'invest'),
    act({ type: 'geo.sanction', civId: civ.id, nationId: nation.id, on: !nation.embargo }, 'sanction'),
  ];
  for (const bloc of geo.blocs) {
    if (bloc.members.includes(i)) actions.push(act({ type: 'geo.alliance.leave', civId: civ.id, nationId: nation.id, blocId: bloc.id }, `leave:${bloc.id}`));
  }
  const pollution = localPollution(nation, ctx), stress = climateStress(info, i, ctx);
  return {
    ...base,
    territories: nation.cells.map((c) => territoryView(territory(c), nation.id)),
    landKm2: nation.landKm2, density: base.population / Math.max(1, nation.landKm2), populationShare: nation.popShare, gdpShare: nation.gdpShare,
    populationGrowth: civ.derived.growthRate + growth * perYear,
    outputTrend: G.RATE_OUTPUT * Math.log(potential / y) * perYear,
    infrastructure: nation.infrastructure, militarySpendingShare: nation.milShare, militarySpending: nation.milShare * base.gdp,
    readiness: nation.readiness, nuclear: info.nuclear[i] === 1, landlocked: info.coastal[i] === 0, exhaustion: nation.exhaustion,
    devastation: nation.devastation, sanctions: nation.sanctions, embargo: nation.embargo, aid: nation.aid,
    resources: [
      { id: 'energy', label: 'Fossil energy', endowment: info.energy[i], remaining: info.energy[i] * ctx.fossilLeft },
      { id: 'minerals', label: 'Minerals', endowment: info.minerals[i], remaining: info.minerals[i] * ctx.mineralLeft },
      { id: 'arable', label: 'Arable land', endowment: info.arable[i], remaining: info.arable[i] * (1 - 0.5 * stress) },
      { id: 'water', label: 'Fresh water', endowment: info.water[i], remaining: info.water[i] * (1 - 0.5 * stress) },
    ],
    terrain: info.terrain[i],
    environment: { quality: environmentQuality(nation, info, i, ctx), pollution, climateStress: stress },
    economyDrivers: ECONOMY_FACTORS.map((key, k) => driver(key, ECONOMY_FACTOR_LABELS[key], (factors[k] - 1) * 100)),
    stabilityDrivers: [
      driver('government', governmentSpec(nation.government).name, st.government), driver('development', 'Development', st.development),
      driver('world', 'Stability of the civilization', st.world), driver('weariness', 'War weariness', st.weariness),
      driver('sanctions', 'Sanctions', st.sanctions), driver('damage', 'War damage', st.damage), driver('climate', 'Climate stress', st.climate),
      driver('aid', 'Development investment', st.aid),
    ].filter((d) => d.value !== 0),
    neighbours: info.pairsOf[i].filter((p) => geo.pairs[p].kind & PAIR_NEIGHBOUR).map((p) => geo.nations[geo.pairs[p].a === i ? geo.pairs[p].b : geo.pairs[p].a].id),
    relations: info.pairsOf[i].map((p) => relationSummary(f, i, p)).sort((a, b) => b.tension - a.tension || (a.id < b.id ? -1 : 1)),
    wars: geo.wars.filter((w) => w.attacker.leader === i || w.defender.leader === i || w.attacker.allies.includes(i) || w.defender.allies.includes(i)).map((w) => w.id),
    actions,
  };
}

/* ------------------------------------------------------------------ relations */

/** Gravity model of yearly trade between two nations, ¤. */
function tradeVolume(f: Frame, i: number, j: number, pair: PairState | null): number {
  const a = f.geo.nations[i], b = f.geo.nations[j];
  const d = Math.max(300, distanceBetween(f.info, i, j));
  const atWar = f.sides[i] !== 0 && f.sides[i] === -f.sides[j];
  const openness = atWar || a.embargo || b.embargo ? 0.05 : pair?.trade ? 1 : 0.4;
  // Calibrated so that world trade is roughly a quarter of world output when agreements are common.
  return 0.25 * f.ctx.gdp * (a.gdpShare * b.gdpShare) * 40 * Math.pow(1000 / d, 0.9) * openness * (1 - 0.6 * Math.max(a.sanctions, b.sanctions));
}

export function relationView(state: GameState, aId: NationId, bId: NationId): RelationView | null {
  const f = frame(state);
  if (!f) return null;
  const { geo, civ, info } = f;
  const i = nationIndex(geo, aId), j = nationIndex(geo, bId);
  if (i < 0 || j < 0 || i === j) return null;
  const p = pairIndex(geo, i, j);
  const pair = p >= 0 ? geo.pairs[p] : null;
  const A = geo.nations[i], B = geo.nations[j];
  const allied = (f.mil[i] & f.mil[j]) !== 0;
  const sharedBlocs = geo.blocs.filter((b) => b.members.includes(i) && b.members.includes(j)).map((b) => b.id);
  const war = geo.wars.find((w) => (w.attacker.leader === i && w.defender.leader === j) || (w.attacker.leader === j && w.defender.leader === i));
  const view: RelationView = {
    a: A.id, b: B.id, aName: A.name, bName: B.name, tracked: !!pair, status: statusOf(f, pair, i, j),
    opinion: pair ? pair.opinion : estimateOpinion(f, i, j), tension: pair ? pair.tension : 0, neighbour: !!pair && (pair.kind & PAIR_NEIGHBOUR) !== 0,
    trade: !!pair?.trade, science: !!pair?.science, allied, sharedBlocs,
    dispute: pair && pair.dispute > 0 ? { severity: pair.dispute, name: pair.disputeName || 'the borderlands between them' } : null,
    tradeVolume: tradeVolume(f, i, j, pair), warRiskPerYear: 0, truceYears: pair ? Math.max(0, pair.truceUntil - state.age) : 0,
    warId: war ? war.id : null, opinionDrivers: [], tensionDrivers: [], actions: [],
  };
  if (!pair) return view;
  if (!war && f.sides[i] === 0 && f.sides[j] === 0) view.warRiskPerYear = warHazard(geo, pair, info, allied, state.age) / yearsPerEq(civ);
  const t = relationTerms(pair, A, B, info, opennessGap(A, B), f.ctx.friction, allied, (f.eco[i] & f.eco[j]) !== 0, blankTerms());
  view.opinionDrivers = [
    driver('affinity', 'History and sympathy', t.affinity), driver('ideology', 'Forms of government', t.ideology), driver('alliance', 'Alliance', t.alliance),
    driver('market', 'Common market', t.market), driver('trade', 'Trade agreement', t.trade), driver('science', 'Scientific partnership', t.science),
    driver('mediation', 'Mediation', t.mediation), driver('dispute', 'Territorial dispute', t.dispute), driver('grievance', 'Memory of war', t.grievance),
    driver('rivalry', 'Competition between powers', t.rivalry), driver('embargo', 'Embargo', t.embargo), driver('frontier', 'Contested frontier', t.frontier),
    driver('target', 'Opinion is heading to', opinionTarget(t)),
  ].filter((d) => d.value !== 0 || d.id === 'target');
  view.tensionDrivers = [
    driver('frontier', 'Contested frontier', t.tFrontier, false), driver('dispute', 'Territorial dispute', t.tDispute, false), driver('rivalry', 'Competition between powers', t.tRivalry, false),
    driver('hostility', 'Hostile opinion', t.tHostility, false), driver('instability', 'Instability on the border', t.tInstability, false),
    driver('water', 'Scarce water', t.tWater, false), driver('arms', 'Arms build-up', t.tArms, false),
    driver('alliance', 'Alliance', t.tAlliance, true), driver('trade', 'Trade agreement', t.tTrade, true), driver('mediation', 'Mediation', t.tMediation, true),
    driver('target', 'Tension is heading to', tensionTarget(t), false),
  ].filter((d) => d.value !== 0 || d.id === 'target');
  const act = (cmd: Parameters<typeof actionView>[2], key: string): GeoActionView => actionView(state, civ, cmd, key);
  const ids = { civId: civ.id, a: A.id, b: B.id };
  view.actions = [
    pair.trade ? act({ type: 'geo.end', what: 'trade', ...ids }, 'trade.end') : act({ type: 'geo.trade', ...ids }, 'trade'),
    pair.science ? act({ type: 'geo.end', what: 'science', ...ids }, 'science.end') : act({ type: 'geo.science', ...ids }, 'science'),
    act({ type: 'geo.mediate', ...ids }, 'mediate'),
  ];
  if (pair.dispute > 0) view.actions.push(act({ type: 'geo.negotiate', ...ids }, 'negotiate'));
  if (!allied) view.actions.push(act({ type: 'geo.alliance.form', ...ids }, 'alliance.form'));
  for (const bloc of geo.blocs) {
    if (bloc.members.includes(j) && !bloc.members.includes(i)) view.actions.push(act({ type: 'geo.alliance.join', civId: civ.id, nationId: A.id, blocId: bloc.id }, `join:${bloc.id}`));
  }
  return view;
}

/* ------------------------------------------------------------------ blocs */

export function blocViews(state: GameState): BlocView[] {
  const f = frame(state);
  if (!f) return [];
  return f.geo.blocs.map((bloc) => {
    let pop = 0, gdp = 0, cap = 0;
    for (const i of bloc.members) {
      pop += f.geo.nations[i].popShare; gdp += f.geo.nations[i].gdpShare; cap += capability(f.geo.nations[i]);
    }
    return {
      id: bloc.id, name: bloc.name, kind: bloc.kind, members: bloc.members.map((i) => ({ id: f.geo.nations[i].id, name: f.geo.nations[i].name })),
      population: pop * f.ctx.population, gdp: gdp * f.ctx.gdp, militaryShare: cap / f.totalCapability, foundedAge: bloc.foundedAge,
    };
  });
}

/* ------------------------------------------------------------------ wars */

const FACTOR_WORD: Record<string, string> = {
  technology: 'better technology', economy: 'a larger war economy', population: 'greater numbers', infrastructure: 'stronger infrastructure',
  logistics: 'shorter supply lines', training: 'better-trained forces', terrain: 'ground that favours the defence', morale: 'higher morale',
  supply: 'surer supply', allies: 'the weight of allies',
};

function battleView(geo: GeoState, war: WarState, b: BattleRecord): BattleView {
  const A = geo.nations[war.attacker.leader].name, D = geo.nations[war.defender.leader].name;
  const move = b.frontAfter - b.frontBefore;
  const from = formatCalendar(Math.max(war.startedAge, b.age - b.years)), to = formatCalendar(b.age);
  const who = move > 0.05 ? `${A} gained ground` : move < -0.05 ? `${D} pushed the front back` : 'Neither side could move the front';
  const forA = b.decisive.filter((d) => d.side === 'attacker').map((d) => FACTOR_WORD[d.factor]);
  const forD = b.decisive.filter((d) => d.side === 'defender').map((d) => FACTOR_WORD[d.factor]);
  const parts: string[] = [];
  if (forA.length) parts.push(`${A} had ${forA.join(' and ')}`);
  if (forD.length) parts.push(`${D} had ${forD.join(' and ')}`);
  return {
    ...b,
    title: from === to ? `Campaign of ${to}` : `Campaign of ${from} to ${to}`,
    text: `${who}. ${parts.length ? `${parts.join('; ')}. ` : ''}Losses: about ${formatNumber(b.attackerLosses, 'long', 2)} on the attacking side and ${formatNumber(b.defenderLosses, 'long', 2)} on the defending side.`,
  };
}

function frontText(front: number, active: boolean): string {
  const m = Math.abs(front);
  const side = front > 0 ? 'Attackers' : 'Defenders';
  if (m < 0.15) return active ? 'Deadlock' : 'Ended in deadlock';
  if (m < 0.5) return `${side} ${active ? 'hold' : 'held'} the advantage`;
  if (m < 0.9) return `${side} ${active ? 'are winning' : 'were winning'}`;
  return `${side} ${active ? 'are close to total victory' : 'won outright'}`;
}

function sideView(f: Frame, side: WarSideState): WarSideView {
  const L = f.geo.nations[side.leader];
  return {
    leader: { id: L.id, name: L.name }, allies: side.allies.map((i) => ({ id: f.geo.nations[i].id, name: f.geo.nations[i].name })),
    casualties: side.casualties, cost: side.cost * L.gdpShare * f.ctx.gdp, costGdpYears: side.cost, exhaustion: L.exhaustion, support: side.support,
  };
}

function warViewOf(state: GameState, f: Frame, war: WarState): WarView {
  const { geo, civ, info, ctx } = f;
  const active = war.endedAge === undefined;
  const A = geo.nations[war.attacker.leader], D = geo.nations[war.defender.leader];
  const balance = warBalance(geo, info, ctx, war);
  const factors: WarFactorView[] = WAR_FACTORS.map((spec, k) => {
    const a = balance.attacker[k], d = balance.defender[k];
    return { id: spec.id, label: spec.label, description: spec.description, attacker: a / (a + d), defender: d / (a + d), weight: spec.weight, contribution: balance.contribution[k] };
  });
  const pair = geo.pairs[pairIndex(geo, war.attacker.leader, war.defender.leader)];
  const dead = war.attacker.casualties + war.defender.casualties;
  const winner = war.outcome?.winner ? (war.outcome.winner === 'attacker' ? A : D) : null;
  const summaryText = active
    ? `${A.name} went to war with ${D.name} over ${causeText(war, pair)} in ${formatCalendar(war.startedAge)}. After ${war.ticks} campaign${war.ticks === 1 ? '' : 's'}: ${frontText(war.front, true).toLowerCase()}; about ${formatNumber(dead, 'long', 2)} lives lost.`
    : `${A.name} went to war with ${D.name} over ${causeText(war, pair)} (${formatCalendar(war.startedAge)} to ${formatCalendar(war.endedAge!)}). ${winner ? `${winner.name} prevailed` : 'Neither side prevailed'}: ${war.outcome!.terms.join('; ')}. About ${formatNumber(dead, 'long', 2)} lives were lost.`;
  const act = (cmd: Parameters<typeof actionView>[2], key: string): GeoActionView => actionView(state, civ, cmd, key);
  return {
    id: war.id, name: war.name, cause: war.cause, causeText: causeText(war, pair), active, startedAge: war.startedAge, endedAge: war.endedAge ?? null,
    years: (war.endedAge ?? state.age) - war.startedAge, attacker: sideView(f, war.attacker), defender: sideView(f, war.defender), front: war.front,
    frontText: frontText(war.front, active), factors, advantage: balance.advantage, peaceChance: active ? peaceChance(geo, war) : 0,
    battles: war.battles.map((b) => battleView(geo, war, b)),
    outcome: war.outcome ? { kind: war.outcome.kind, label: outcomeLabel(war.outcome.kind), winner: winner ? { id: winner.id, name: winner.name } : null, terms: war.outcome.terms } : null,
    summary: summaryText,
    actions: active ? [
      act({ type: 'geo.mediate', civId: civ.id, a: A.id, b: D.id }, 'mediate'),
      act({ type: 'geo.support', civId: civ.id, warId: war.id, side: 'attacker' }, 'support.attacker'),
      act({ type: 'geo.support', civId: civ.id, warId: war.id, side: 'defender' }, 'support.defender'),
    ] : [],
  };
}

/** Wars in progress first (newest first), then finished wars (most recent first). */
export function warViews(state: GameState): WarView[] {
  const f = frame(state);
  if (!f) return [];
  return [...f.geo.wars].reverse().concat([...f.geo.pastWars].reverse()).map((w) => warViewOf(state, f, w));
}

export function warView(state: GameState, id: number): WarView | null {
  const f = frame(state);
  if (!f) return null;
  const war = f.geo.wars.find((w) => w.id === id) ?? f.geo.pastWars.find((w) => w.id === id);
  return war ? warViewOf(state, f, war) : null;
}

/* ------------------------------------------------------------------ map */

interface ModeSpec { label: string; unit: string; scale: GeoMapView['scale'] }
const MODES: Record<GeoMapMode, ModeSpec> = {
  political: { label: 'Political', unit: '', scale: 'categorical' },
  economic: { label: 'GDP per capita', unit: '¤ per person', scale: 'log' },
  population: { label: 'Population', unit: 'people', scale: 'log' },
  resources: { label: 'Resources remaining', unit: 'index 0–1', scale: 'linear' },
  technology: { label: 'Technology', unit: 'relative to the frontier', scale: 'linear' },
  military: { label: 'Military influence', unit: 'share of world capability', scale: 'log' },
  environment: { label: 'Environment', unit: 'quality 0–1', scale: 'linear' },
  relations: { label: 'Relations', unit: 'opinion −1…+1', scale: 'diverging' },
};

export const GEO_MAP_MODES = Object.keys(MODES) as GeoMapMode[];

/**
 * Per-territory values for a map mode. `selectedId` is the nation whose relations are shown in
 * mode 'relations' (default: the home nation). One pass over nations and cells; no caching needed.
 */
export function geoMap(state: GameState, mode: GeoMapMode, selectedId?: NationId | null): GeoMapView {
  const spec = MODES[mode] ?? MODES.political;
  const f = frame(state);
  const view: GeoMapView = { mode, label: spec.label, unit: spec.unit, scale: spec.scale, min: 0, max: 1, selectedId: null, cells: [] };
  if (!f) {
    view.cells = TERRITORIES.map((t) => ({ territory: territoryView(t, null), nationName: null, value: null, t: 0, text: '', category: null }));
    return view;
  }
  const { geo, info, ctx } = f;
  const n = info.n;
  const values = new Float64Array(n);
  const texts: string[] = new Array(n);
  const cats: (string | null)[] = new Array(n).fill(null);
  const has = new Uint8Array(n).fill(1);
  const selected = mode === 'relations' ? nationIndex(geo, selectedId ?? geo.homeId ?? '') : -1;
  if (mode === 'relations') view.selectedId = selected >= 0 ? geo.nations[selected].id : null;
  for (let i = 0; i < n; i++) {
    const nation = geo.nations[i];
    switch (mode) {
      case 'economic': {
        const v = (nation.gdpShare * ctx.gdp) / Math.max(1, nation.popShare * ctx.population);
        values[i] = v; texts[i] = `${formatMoney(v)} per person`;
        break;
      }
      case 'population': {
        const v = nation.popShare * ctx.population;
        values[i] = v; texts[i] = `${formatNumber(v, 'short', 3)} people`;
        break;
      }
      case 'resources': {
        const v = clamp01(0.3 * info.energy[i] * ctx.fossilLeft + 0.25 * info.minerals[i] * ctx.mineralLeft + 0.25 * info.arable[i] + 0.2 * info.water[i]);
        values[i] = v; texts[i] = `Resources ${Math.round(v * 100)}%`;
        break;
      }
      case 'technology':
        values[i] = nation.tech; texts[i] = `Technology ${Math.round(nation.tech * 100)}% of the frontier`;
        break;
      case 'military': {
        const v = capability(nation) / f.totalCapability;
        values[i] = v; texts[i] = `${formatPercent(v, { digits: 2 })} of world military capability`;
        break;
      }
      case 'environment': {
        const v = environmentQuality(nation, info, i, ctx);
        values[i] = v; texts[i] = `Environment ${Math.round(v * 100)}%`;
        break;
      }
      case 'relations': {
        if (selected < 0 || i === selected) { has[i] = 0; texts[i] = i === selected ? 'Selected nation' : ''; break; }
        const p = pairIndex(geo, selected, i);
        const pair = p >= 0 ? geo.pairs[p] : null;
        const status = statusOf(f, pair, selected, i);
        values[i] = status === 'war' ? -1 : pair ? pair.opinion : estimateOpinion(f, selected, i);
        cats[i] = status;
        texts[i] = `${status[0].toUpperCase()}${status.slice(1)}${pair ? ` · opinion ${Math.round(pair.opinion * 100)} · tension ${Math.round(pair.tension * 100)}%` : ' · no direct dealings'}`;
        break;
      }
      default: {
        values[i] = hueOf(nation.id);
        const bloc = geo.blocs.find((b) => b.kind === 'military' && b.members.includes(i));
        cats[i] = bloc ? bloc.name : governmentSpec(nation.government).name;
        texts[i] = `${nation.name} · ${governmentSpec(nation.government).name}`;
      }
    }
  }
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!has[i]) continue;
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  if (!(min <= max)) { min = 0; max = 1; }
  if (spec.scale === 'linear' || spec.scale === 'categorical') { min = 0; max = 1; }
  if (spec.scale === 'diverging') { min = -1; max = 1; }
  if (spec.scale === 'log') min = Math.max(min, max * 1e-6, 1e-12);
  view.min = min;
  view.max = max;
  const place = (v: number): number => {
    if (spec.scale === 'log') return max > min ? clamp01(Math.log(Math.max(v, min) / min) / Math.log(max / min)) : 0.5;
    return max > min ? clamp01((v - min) / (max - min)) : 0.5;
  };
  const cells: GeoMapCell[] = new Array(TERRITORIES.length);
  for (let c = 0; c < TERRITORIES.length; c++) {
    const t = TERRITORIES[c];
    const i = info.owner.get(t.id);
    if (i === undefined) {
      cells[c] = { territory: territoryView(t, null), nationName: null, value: null, t: 0, text: 'Unclaimed', category: null };
    } else {
      const nation = geo.nations[i];
      cells[c] = {
        territory: territoryView(t, nation.id), nationName: nation.name, value: has[i] ? values[i] : null, t: has[i] ? place(values[i]) : 0,
        text: texts[i], category: cats[i],
      };
    }
  }
  view.cells = cells;
  return view;
}

export { findTerritory };
