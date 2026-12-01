/**
 * Alien diplomacy (Phase 7). Every exchange is a message travelling at light speed (types.ts "galactic
 * civilizations"): a player message is decided by the aliens when it ARRIVES (their attitude and traits then, one draw
 * from the galaxy stream), their reply leaves after their deliberation and reaches us one light delay later. What the
 * player gains or loses applies when the reply arrives; what the aliens feel applies when our message reaches them.
 *
 *   attitude  relaxes (τ = 40 y) toward baseline(traits, relative level) + 0.12 × treaties + 0.3 × (trust − 0.3) − 0.4 × tension
 *   trust     grows while treaties hold (rate 0.01 / y per treaty, toward 1); jumps with kept deals, falls with threats
 *   tension   relaxes (τ = 30 y; 60 y while contact is closed) toward border pressure × (0.5 + aggression) × treaty factors
 *   accept    logistic of attitude and trust against the offer's thresholds; hostile civilizations (attitude < −0.5) first
 *             ignore 60 % of what is not a demand (acceptChance folds that in: the view shows the same number)
 *   resent    demands and threats accumulate resentment (τ = 50 y) that lowers every later concession; refusals raise
 *             tension, and a resentful or hostile civilization sends warnings of its own (initiative: 'alien-threat')
 *   costs     every gain has a price or converges: research given away is drawn from the active project (refunded on a
 *             refusal), goods are paid when sent, science exchanges converge (∝ 1 / (1 + n)²), one message of a kind is
 *             pending until its answer arrives, greetings and exchanges warm them less each time, trades add trust only up
 *             to 0.5, demands for knowledge need them to be ahead and bring at most the gap
 *
 * The player's civilization never sends, signs or answers anything by itself; the aliens act on their own
 * (initiatives: offers from friendly civilizations, warnings from hostile ones under border tension).
 */
import type {
  AlienCivState, AlienDemand, AlienRelationState, CivState, DiplomaticMessage, DiplomaticMessageKind, ExchangeKind, GalaxyCommand,
  GameEvent, GameState, TradeGood, TreatyId, Years,
} from '../types';
import * as rngLib from '../../core/rng';
import { formatMoney, formatNumber } from '../../core/format';
import * as galaxyData from '../data/galaxy';
import { emit } from '../systems/events';
import { stepResearch } from '../systems/research';
import { eraById } from '../data/eras';
import { startCondition } from '../systems/ext';
import { findCondition } from '../data/conditions';
import { effectTexts } from '../stats/effects';
import { getSystem } from '../universe';
import { raiseKnowledge } from '../space/model';
import { galaxyIds, offsetOf, systemsWithin } from './catalog';
import {
  alienDistance, baselineAttitude, clamp01, deliberationYears, fmtYears, isAlive, logistic, playerOf, stageReachedOf, techLeadOf, temperamentOf, type Temperament,
} from './common';
import { borderPressure, designation, playerColonySystems, treatyTensionFactor, withdrawFrom } from './territory';
import { playerBases } from './drive';
import { recordKnowledge } from './records';

const { nextFloat } = rngLib;
const { findTreaty, TREATY_DEFS, TREATY_MIN_STAGE } = galaxyData;

/** Messages kept per relation (newest last). */
export const MAX_MESSAGES = 40;
const ATTITUDE_TAU = 40, TENSION_TAU = 30, TENSION_TAU_CLOSED = 60, RESENTMENT_TAU = 50;
/** Share of non-demand messages a hostile civilization (attitude < −0.5) ignores. */
export const HOSTILE_IGNORE = 0.6;
/** Trust that trades alone can build (treaties and kept agreements build the rest). */
const TRADE_TRUST_CAP = 0.5;

export const initialTrust: Record<AlienRelationState['via'], number> = { probe: 0.15, signal: 0.2, 'their-initiative': 0.3, border: 0.05 };

export function createRelation(state: GameState, c: AlienCivState, via: AlienRelationState['via'], age: Years): AlienRelationState {
  const t = temperamentOf(state, c);
  const rel: AlienRelationState = {
    civId: c.id, since: age, via, attitude: baselineAttitude(t, techLeadOf(state, c)), trust: initialTrust[via], tension: via === 'border' ? 0.4 : 0.05,
    treaties: [], messages: [], exchanges: {}, closedAge: null, lastIncidentAge: null,
  };
  state.galaxy.relations[c.id] = rel;
  return rel;
}

/* ------------------------------------------------------------------ the rules (shared by the views, the commands and the step) */

/** Where attitude relaxes to now. */
export function attitudeTarget(state: GameState, c: AlienCivState, rel: AlienRelationState): number {
  const t = temperamentOf(state, c);
  const v = baselineAttitude(t, techLeadOf(state, c)) + 0.12 * rel.treaties.length + 0.3 * (rel.trust - 0.3) - 0.4 * rel.tension;
  return Math.max(-1, Math.min(1, v));
}

export function tensionTarget(state: GameState, c: AlienCivState): number {
  const t = temperamentOf(state, c);
  return clamp01(borderPressure(state, c).pressure * (0.5 + t.aggression) * treatyTensionFactor(state, c.id));
}

/** Chance (0..1) that they ignore a message of this kind outright (hostile civilizations ignore all but demands). */
export function ignoreChance(rel: AlienRelationState | null, kind: GalaxyCommand['type']): number {
  return rel && rel.attitude < -0.5 && kind !== 'alien.demand' ? HOSTILE_IGNORE : 0;
}

/** Chance (0..1) that they accept a player message of this kind, judged by them now (ignoring folded in). */
export function acceptChance(state: GameState, c: AlienCivState, rel: AlienRelationState | null, cmd: GalaxyCommand): number | null {
  const p = acceptIfRead(state, c, rel, cmd);
  return p === null ? null : p * (1 - ignoreChance(rel, cmd.type));
}

/** Chance that they accept a message they do not ignore. */
function acceptIfRead(state: GameState, c: AlienCivState, rel: AlienRelationState | null, cmd: GalaxyCommand): number | null {
  const t = temperamentOf(state, c);
  const lead = techLeadOf(state, c);
  const att = rel?.attitude ?? baselineAttitude(t, lead);
  const trust = rel?.trust ?? 0.2;
  const resentment = rel?.resentment ?? 0;
  switch (cmd.type) {
    case 'alien.message':
      return logistic(2 + 3 * att + 2 * t.curiosity);
    case 'alien.propose': {
      const def = findTreaty(cmd.treaty);
      if (!def) return 0;
      return logistic(6 * (att - def.minAttitude) + 5 * (trust - def.minTrust) - 0.5 + t.cooperation - t.aggression);
    }
    case 'alien.exchange': {
      const k = cmd.kind;
      if (k === 'science') return logistic(4 * att + 2 * trust + 2 * t.curiosity - 1 - (lead > 1.5 ? 1 : 0));
      if (k === 'culture') return logistic(3 * att + 2.5 * t.curiosity - 0.5);
      return logistic(3 * att + 2 * trust + t.cooperation - 1);
    }
    case 'alien.trade':
      return logistic(3 * att + 2 * trust + t.cooperation - 0.8 - (cmd.get === 'research' && lead > 0 ? 0.5 : 0) + Math.log2(tradeRatio(cmd.give, cmd.get, lead)));
    case 'alien.demand':
      // Weakness, a pliant nature and goodwill make them give in; resentment of earlier coercion makes them refuse.
      return logistic(-1.5 - 1.2 * lead + 1.5 * (0.5 - t.aggression) + (cmd.threaten ? (lead < 0 ? 1 : -1) : 0)
        + 1.5 * att + 1.5 * (trust - 0.3) - 3 * resentment);
    default:
      return null;
  }
}

/** How generous an offer looks to them: they value goods they lack (our science only when we are ahead). */
function tradeRatio(give: TradeGood, get: TradeGood, lead: number): number {
  if (give === get) return 0.8;
  return give === 'research' ? (lead < 0 ? 1.3 : 0.6) : get === 'research' ? 0.8 : 1;
}

/**
 * Years of the player's research output an accepted science exchange brings: ∝ 1 / (1 + n)², so the total over all
 * exchanges with one civilization converges (≤ 1.65 × the first).
 */
export function scienceYears(lead: number, count: number): number {
  return Math.min(60, 8 * (1 + Math.max(0, lead))) / (1 + count) ** 2;
}

/** Research points the player gives up to send scientific results worth `amount` ¤ (one year of output = one year of GDP). */
export function researchCost(civ: CivState, amount: number): number {
  return Math.max(0, amount) * civ.derived.researchRate / Math.max(1, civ.derived.gdp);
}

export function shockChance(state: GameState, c: AlienCivState): number {
  const t = temperamentOf(state, c);
  return Math.min(0.8, 0.15 + 0.1 * Math.max(0, techLeadOf(state, c)) + 0.3 * t.alien);
}

/** Goods the aliens can deliver (they hold none of our currency: the treasury is paid, never received). */
export const TRADE_GETS: readonly TradeGood[] = ['research', 'materials'];

/**
 * What the player gets for `amount` ¤ of `give` when they accept (never more than it is worth: no trade prints money).
 *   research   amount ¤ at our own exchange rate (a year of research output = a year of GDP) × (1 + 0.5 lead⁺, ≤ 2)
 *   materials  'alien-materials' (industry +6 %, productivity +2 %, about 3 % of GDP a year) for amount / (3 % GDP) years
 */
export function tradeReturn(civ: CivState, c: { lead: number }, get: TradeGood, amount: number): { research: number; treasury: number; paces: number } {
  if (get === 'research') return { research: researchCost(civ, amount) * Math.min(2, 1 + 0.5 * Math.max(0, c.lead)), treasury: 0, paces: 0 };
  if (get === 'materials') {
    const years = Math.max(1, Math.min(6, amount / Math.max(1, 0.03 * civ.derived.gdp)));
    return { research: 0, treasury: 0, paces: years / Math.max(1e-9, eraById(civ.era).paceYears) };
  }
  return { research: 0, treasury: 0, paces: 0 };
}

/**
 * What a demand brings when they accept. Tribute is paid from THEIR economy (2 % of our GDP × their power relative to
 * ours, ≤ 2; × 1.5 under a threat); knowledge only from a civilization ahead of us: at most the gap (5 years of our
 * output per stage, ≤ 10).
 */
export function demandReturn(state: GameState, civ: CivState, c: AlienCivState, demand: AlienDemand, threaten: boolean): { research: number; treasury: number } {
  const lead = techLeadOf(state, c);
  if (demand === 'tribute') {
    const rel = Math.min(2, Math.max(0, c.energyW) / Math.max(1, civ.derived.energySupplyW));
    return { research: 0, treasury: 0.02 * Math.max(0, civ.derived.gdp) * rel * (threaten ? 1.5 : 1) };
  }
  if (demand === 'knowledge') return { research: civ.derived.researchRate * Math.min(10, 5 * Math.max(0, lead)), treasury: 0 };
  return { research: 0, treasury: 0 };
}

/** ¤ paid when the message is sent. */
export function sendingCost(cmd: GalaxyCommand): number {
  return cmd.type === 'alien.trade' && cmd.give !== 'research' ? Math.max(0, cmd.amount) : 0;
}

/** Research points drawn from the active project when the message is sent (scientific results given away). */
export function sendingResearch(civ: CivState, cmd: GalaxyCommand): number {
  return cmd.type === 'alien.trade' && cmd.give === 'research' ? researchCost(civ, cmd.amount) : 0;
}

/** Every reason the command cannot be sent now (empty = feasible). */
export function actionBlocks(state: GameState, civ: CivState, c: AlienCivState | undefined, cmd: GalaxyCommand): string[] {
  const reasons: string[] = [];
  if (cmd.type === 'colony.charter') return reasons;
  if (!c) { reasons.push('Unknown civilization.'); return reasons; }
  const rel = state.galaxy.relations[c.id] ?? null;
  if (!isAlive(c)) { reasons.push('They are gone: nobody is left to answer.'); return reasons; }
  if (!rel) {
    if (cmd.type !== 'alien.message') reasons.push('No diplomatic contact yet: send a greeting first.');
    else if (state.life.decoded[c.id] === undefined && !state.space.contacted[c.id]) reasons.push('Their language is unknown: decode their signals (targeted listening with SETI) or reach them with a probe first.');
    return reasons;
  }
  if (rel.closedAge !== null && cmd.type !== 'alien.message') reasons.push('Contact is closed: send a greeting to reopen it.');
  const pending = (kind: DiplomaticMessageKind, f?: (m: DiplomaticMessage) => boolean) =>
    rel.messages.some((m) => m.from === 'player' && m.kind === kind && awaitingReply(rel, m) && (!f || f(m)));
  switch (cmd.type) {
    case 'alien.message':
      if (pending('greeting')) reasons.push('A greeting is already on its way.');
      break;
    case 'alien.propose': {
      const def = findTreaty(cmd.treaty);
      if (!def) { reasons.push(`Unknown treaty "${cmd.treaty}".`); break; }
      if (rel.treaties.some((t) => t.id === def.id)) reasons.push(`${def.name} is already in force.`);
      const missing = def.requires.filter((r) => !rel.treaties.some((t) => t.id === r));
      if (missing.length) reasons.push(`Needs ${missing.map((r) => findTreaty(r)?.name ?? r).join(' and ')} first.`);
      const min = TREATY_MIN_STAGE[def.id];
      if (min !== undefined && !stageReachedOf(state, civ, min)) reasons.push(`${def.name} needs space stage ${min} (galactic expansion).`);
      if (pending('proposal', (m) => m.payload.treaty === def.id)) reasons.push('This proposal is already on its way.');
      break;
    }
    case 'alien.revoke':
      if (!findTreaty(cmd.treaty)) reasons.push(`Unknown treaty "${cmd.treaty}".`);
      else if (!rel.treaties.some((t) => t.id === cmd.treaty)) reasons.push('That treaty is not in force.');
      else if (TREATY_DEFS.some((d) => d.requires.includes(cmd.treaty) && rel.treaties.some((t) => t.id === d.id))) reasons.push('Revoke the treaties that depend on it first.');
      break;
    case 'alien.exchange':
      if (!['science', 'culture', 'star-maps'].includes(cmd.kind)) reasons.push(`Unknown exchange "${cmd.kind}".`);
      else if (pending('exchange', (m) => m.payload.exchange === cmd.kind)) reasons.push('This exchange is already on its way.');
      break;
    case 'alien.trade': {
      const goods: TradeGood[] = ['research', 'treasury', 'materials'];
      if (!goods.includes(cmd.give) || !goods.includes(cmd.get)) reasons.push('Unknown goods.');
      if (cmd.give === cmd.get) reasons.push('Offer something other than what you ask for.');
      else if (!TRADE_GETS.includes(cmd.get)) reasons.push('They hold none of our currency: ask for science or materials.');
      if (!(cmd.amount > 0) || !Number.isFinite(cmd.amount)) reasons.push('The amount must be positive.');
      else if (cmd.give !== 'research' && cmd.amount > civ.treasury) reasons.push(`Costs ${formatMoney(cmd.amount)}; the treasury holds ${formatMoney(civ.treasury)}.`);
      else if (cmd.amount > 0.2 * Math.max(0, civ.derived.gdp)) reasons.push(`At most a fifth of a year's GDP (${formatMoney(0.2 * Math.max(0, civ.derived.gdp))}) per offer.`);
      else if (cmd.give === 'research') {
        const need = researchCost(civ, cmd.amount);
        const active = civ.research.activeId;
        const have = active ? civ.research.progress[active] ?? 0 : 0;
        if (!active) reasons.push('No research project is under way to draw the results from.');
        else if (need > have) reasons.push(`Needs ${formatPoints(need)} research points from the current project; it holds ${formatPoints(have)}.`);
      }
      if (pending('trade')) reasons.push('A trade offer is already on its way.');
      break;
    }
    case 'alien.demand':
      if (!['tribute', 'withdraw', 'knowledge'].includes(cmd.demand)) reasons.push(`Unknown demand "${cmd.demand}".`);
      else if (cmd.demand === 'withdraw' && !(state.galaxy.territories[c.id]?.systems.length)) reasons.push('They hold no systems beyond their home to withdraw from.');
      else if (cmd.demand === 'knowledge' && techLeadOf(state, c) <= 0) reasons.push('They know nothing we do not: they are not ahead of us.');
      if (pending('demand')) reasons.push('A demand is already on its way.');
      break;
    case 'alien.close':
      if (rel.closedAge !== null) reasons.push('Contact is already closed.');
      break;
  }
  return reasons;
}

/** A player message whose outcome is still open: travelling, being considered, or answered with the answer on its way. */
function awaitingReply(rel: AlienRelationState, m: DiplomaticMessage): boolean {
  if (m.status === 'in-transit' || m.status === 'delivered') return true;
  if (m.status !== 'answered') return false;
  for (const r of rel.messages) if (r.replyTo === m.id && r.status === 'in-transit') return true;
  return false;
}

const formatPoints = (x: number): string => formatNumber(Math.round(x), 'long');

/* ------------------------------------------------------------------ sending (commands) */

const KIND_OF: Record<string, DiplomaticMessageKind> = {
  'alien.message': 'greeting', 'alien.propose': 'proposal', 'alien.revoke': 'revoke', 'alien.exchange': 'exchange',
  'alien.trade': 'trade', 'alien.demand': 'demand', 'alien.close': 'close',
};

export function messageText(state: GameState, cmd: GalaxyCommand): string {
  switch (cmd.type) {
    case 'alien.message': return 'A greeting: who we are, where we live, that we come in peace.';
    case 'alien.propose': return `A proposal: ${findTreaty(cmd.treaty)?.name ?? cmd.treaty}.`;
    case 'alien.revoke': return `We withdraw from the ${findTreaty(cmd.treaty)?.name.toLowerCase() ?? cmd.treaty}.`;
    case 'alien.exchange': return cmd.kind === 'science' ? 'An offer to exchange scientific knowledge.' : cmd.kind === 'culture' ? 'An offer to share our art, history and thought.' : 'An offer to exchange star maps.';
    case 'alien.trade': return `A trade offer: ${GOODS[cmd.give]} worth ${formatMoney(cmd.amount)} for ${GOODS[cmd.get]}.`;
    case 'alien.demand': return `A demand: ${DEMANDS[cmd.demand]}${cmd.threaten ? ' — or face the consequences' : ''}.`;
    case 'alien.close': return 'We will not transmit to you again.';
    default: return '';
  }
}
export const GOODS: Record<TradeGood, string> = { research: 'scientific results', treasury: 'precious goods', materials: 'industrial materials and designs' };
export const DEMANDS: Record<AlienDemand, string> = { tribute: 'pay tribute', withdraw: 'withdraw from the systems near us', knowledge: 'share your science' };

/** Sends a player message (the command checked `actionBlocks`). Returns it. */
export function send(state: GameState, civ: CivState, c: AlienCivState, cmd: GalaxyCommand): DiplomaticMessage {
  let rel = state.galaxy.relations[c.id];
  if (!rel) rel = createRelation(state, c, 'signal', state.age);
  const d = alienDistance(state, c);
  const payload: DiplomaticMessage['payload'] = {};
  if (cmd.type === 'alien.propose' || cmd.type === 'alien.revoke') payload.treaty = cmd.treaty;
  if (cmd.type === 'alien.exchange') payload.exchange = cmd.kind;
  const points = sendingResearch(civ, cmd);
  if (cmd.type === 'alien.trade') payload.trade = { give: cmd.give, get: cmd.get, amount: cmd.amount, ...(points > 0 ? { points } : {}) };
  if (cmd.type === 'alien.demand') { payload.demand = cmd.demand; payload.threaten = cmd.threaten; }
  const m: DiplomaticMessage = {
    id: state.galaxy.nextMessageId++, from: 'player', kind: KIND_OF[cmd.type], payload, sentAge: state.age, arriveAge: state.age + d,
    status: 'in-transit', replyTo: null, response: null, text: messageText(state, cmd),
  };
  civ.treasury -= sendingCost(cmd);
  if (points > 0 && civ.research.activeId) {
    const id = civ.research.activeId;
    civ.research.progress[id] = Math.max(0, (civ.research.progress[id] ?? 0) - points);
  }
  if (cmd.type === 'alien.message') rel.closedAge = null;
  if (cmd.type === 'alien.close') rel.closedAge = state.age;
  if (cmd.type === 'alien.revoke') rel.treaties = rel.treaties.filter((t) => t.id !== cmd.treaty);
  pushMessage(rel, m);
  return m;
}

function pushMessage(rel: AlienRelationState, m: DiplomaticMessage): void {
  rel.messages.push(m);
  if (rel.messages.length > MAX_MESSAGES) {
    // Drop the oldest settled ones first; messages still travelling are always kept.
    let drop = rel.messages.length - MAX_MESSAGES;
    rel.messages = rel.messages.filter((x) => !(drop > 0 && x.status !== 'in-transit' && drop-- > 0));
  }
}

/** Earliest age the answer to a message can arrive (round trip + their deliberation). */
export function replyEta(state: GameState, c: AlienCivState, m: DiplomaticMessage): Years {
  return m.arriveAge + deliberationYears(temperamentOf(state, c)) + alienDistance(state, c);
}

/* ------------------------------------------------------------------ the step */

/** Steps one relation over `dt` years ending at `age`. Returns true when the player's treaty effects changed. */
export function stepRelation(state: GameState, civ: CivState, c: AlienCivState, rel: AlienRelationState, age: Years, dt: number, out: GameEvent[]): boolean {
  let changed = false;
  // Relaxations (closed forms over dt). While contact is closed, attitude is frozen.
  if (rel.closedAge === null) rel.attitude += (attitudeTarget(state, c, rel) - rel.attitude) * (1 - Math.exp(-dt / ATTITUDE_TAU));
  rel.tension += (tensionTarget(state, c) - rel.tension) * (1 - Math.exp(-dt / (rel.closedAge === null ? TENSION_TAU : TENSION_TAU_CLOSED)));
  if (rel.treaties.length) rel.trust += (1 - rel.trust) * (1 - Math.exp(-0.01 * rel.treaties.length * dt));
  if (rel.resentment) rel.resentment = rel.resentment < 1e-3 ? 0 : rel.resentment * Math.exp(-dt / RESENTMENT_TAU);
  // Deliveries, in order of arrival.
  for (const m of rel.messages.slice()) {
    if (m.status === 'in-transit' && m.arriveAge <= age + 1e-9) {
      m.status = 'delivered';
      if (m.from === 'player') receivedByThem(state, c, rel, m);
      else changed = receivedByUs(state, civ, c, rel, m, age, out) || changed;
    } else if (m.from === 'player' && m.status === 'delivered' && m.replyTo === null && age > replyEta(state, c, m) + 1) {
      // Delivered, no answer within the round trip: they ignored it.
      m.status = 'expired';
    }
  }
  if (!isAlive(c)) {
    if (rel.treaties.length) { rel.treaties = []; changed = true; }
    return changed;
  }
  initiative(state, c, rel, age, dt);
  return changed;
}

/** Our message reaches them: their feelings change now; they decide; the reply leaves after their deliberation. */
function receivedByThem(state: GameState, c: AlienCivState, rel: AlienRelationState, m: DiplomaticMessage): void {
  const t = temperamentOf(state, c);
  if (!isAlive(c)) { m.status = 'expired'; return; }
  switch (m.kind) {
    case 'revoke': rel.trust = Math.max(0, rel.trust - 0.3); rel.attitude = Math.max(-1, rel.attitude - 0.15); return;
    case 'close': rel.attitude = Math.max(-1, rel.attitude - 0.05); return;
    case 'greeting': {
      // Each greeting warms them less than the one before.
      const g = rel.greetings ?? 0;
      rel.greetings = g + 1;
      rel.attitude = Math.min(1, rel.attitude + 0.05 * (1 - rel.attitude) / (1 + g));
      break;
    }
    case 'exchange': rel.attitude = Math.min(1, rel.attitude + 0.03 / (1 + (rel.exchanges[m.payload.exchange!] ?? 0))); break;
    case 'demand':
      rel.attitude = Math.max(-1, rel.attitude - (m.payload.threaten ? 0.25 : 0.1));
      rel.resentment = (rel.resentment ?? 0) + (m.payload.threaten ? 0.4 : 0.25);
      break;
    default: break;
  }
  const cmd = commandOf(state, c, m);
  // One draw: below the ignore share they ignore it (hostile, not a demand); above it they accept with the read chance.
  const ign = cmd ? ignoreChance(rel, cmd.type) : 0;
  const p = cmd ? acceptIfRead(state, c, rel, cmd) ?? 1 : 1;
  const u = nextFloat(state.galaxy.rng);
  if (u < ign) { m.response = 'ignored'; return; }
  const accepted = (u - ign) / (1 - ign) < p;
  let response: DiplomaticMessage['response'] = accepted ? 'accepted' : 'rejected';
  let text = '';
  const who = designation(state, c);
  switch (m.kind) {
    case 'greeting':
      text = accepted ? `The ${who} answers our greeting: they describe their world and ask about ours.` : `The ${who} acknowledges our greeting, curtly.`;
      if (!accepted) response = 'rejected';
      break;
    case 'proposal':
      text = accepted ? `The ${who} accepts the ${findTreaty(m.payload.treaty!)?.name.toLowerCase()}.` : `The ${who} declines the ${findTreaty(m.payload.treaty!)?.name.toLowerCase()}.`;
      if (accepted) rel.trust = Math.min(1, rel.trust + 0.05);
      break;
    case 'exchange':
      text = accepted ? `The ${who} accepts the exchange and sends what it offered in return.` : `The ${who} declines the exchange.`;
      if (accepted) {
        rel.trust = Math.min(1, rel.trust + 0.04);
        // What they learn from us: if we are ahead, their own progress.
        const lead = techLeadOf(state, c);
        if (m.payload.exchange === 'science' && lead < 0) c.progress = Math.min(0.99, c.progress + Math.min(0.3, 0.1 * -lead));
      }
      break;
    case 'trade':
      text = accepted ? `The ${who} accepts the trade.` : `The ${who} refuses the trade and returns the goods.`;
      if (accepted) {
        if (rel.trust < TRADE_TRUST_CAP) rel.trust = Math.min(TRADE_TRUST_CAP, rel.trust + 0.03);
        if (m.payload.trade!.give === 'research' && techLeadOf(state, c) < 0) c.progress = Math.min(0.99, c.progress + 0.05);
      }
      break;
    case 'demand': {
      const threat = !!m.payload.threaten;
      if (accepted) {
        text = `The ${who} gives in to our demand to ${DEMANDS[m.payload.demand!]}.`;
        rel.attitude = Math.max(-1, rel.attitude - 0.2);
        rel.trust = Math.max(0, rel.trust - 0.05);
        if (m.payload.demand === 'withdraw') {
          const terr = state.galaxy.territories[c.id];
          const civ = playerOf(state);
          if (terr && civ) withdrawFrom(state, terr, [...playerBases(state, civ.id), ...playerColonySystems(state).keys()], 15);
        }
      } else {
        text = `The ${who} rejects our demand${threat ? ' and our threat' : ''}.`;
        rel.tension = clamp01(rel.tension + (threat ? 0.35 : 0.15));
        rel.trust = Math.max(0, rel.trust - (threat ? 0.2 : 0.1));
        if (threat && techLeadOf(state, c) > 0.5 && t.aggression > 0.5) { rel.tension = 1; text += ' They answer with a warning of their own.'; }
        else if ((rel.resentment ?? 0) > 0.8) text += ' Their patience with us is wearing thin.';
      }
      break;
    }
    default: break;
  }
  const sentAge = m.arriveAge + deliberationYears(t);
  const reply: DiplomaticMessage = {
    id: state.galaxy.nextMessageId++, from: 'alien', kind: 'reply', payload: { ...m.payload }, sentAge, arriveAge: sentAge + alienDistance(state, c),
    status: 'in-transit', replyTo: m.id, response, text,
  };
  m.status = 'answered';
  pushMessage(rel, reply);
}

/** The command a stored player message stands for (to evaluate the acceptance rule on it). */
function commandOf(state: GameState, c: AlienCivState, m: DiplomaticMessage): GalaxyCommand | null {
  const base = { civId: state.player.civId ?? '', alienCivId: c.id };
  switch (m.kind) {
    case 'greeting': return { type: 'alien.message', ...base };
    case 'proposal': return { type: 'alien.propose', ...base, treaty: m.payload.treaty! };
    case 'exchange': return { type: 'alien.exchange', ...base, kind: m.payload.exchange! };
    case 'trade': return { type: 'alien.trade', ...base, ...m.payload.trade! };
    case 'demand': return { type: 'alien.demand', ...base, demand: m.payload.demand!, threaten: !!m.payload.threaten };
    default: return null;
  }
}

/** Their message reaches us: consequences for the player now, and one event. Returns true when treaty effects changed. */
function receivedByUs(state: GameState, civ: CivState, c: AlienCivState, rel: AlienRelationState, m: DiplomaticMessage, age: Years, out: GameEvent[]): boolean {
  const who = designation(state, c);
  const consequences: string[] = [];
  let changed = false;
  const lead = techLeadOf(state, c);
  const original = m.replyTo !== null ? rel.messages.find((x) => x.id === m.replyTo) : undefined;
  const accepted = m.response === 'accepted';
  if (m.kind === 'reply' && original) {
    switch (original.kind) {
      case 'proposal': {
        const def = findTreaty(original.payload.treaty!);
        if (accepted && def && isAlive(c) && !rel.treaties.some((x) => x.id === def.id)) {
          rel.treaties.push({ id: def.id, signedAge: age });
          changed = true;
          consequences.push(`${def.name} in force`, ...effectTexts(def.effects), `Border tension × ${def.tensionFactor}`);
        }
        break;
      }
      case 'exchange': {
        if (!accepted) break;
        const kind = original.payload.exchange as ExchangeKind;
        const n = rel.exchanges[kind] ?? 0;
        rel.exchanges[kind] = n + 1;
        if (kind === 'science') {
          const years = scienceYears(lead, n);
          const points = civ.derived.researchRate * years;
          if (points > 0) stepResearch(state, civ, points, out);
          consequences.push(`Research worth ${fmtYears(years)} of our own output`);
        } else if (kind === 'culture') {
          const shock = nextFloat(state.galaxy.rng) < shockChance(state, c);
          const spec = startCondition(state, civ, shock ? 'cultural-shock' : 'cultural-exchange', undefined, age);
          consequences.push(`${spec.name}: ${effectTexts(spec.effects).join(', ')}`);
        } else {
          const n2 = shareStarMaps(state, c, age);
          consequences.push(`${n2} star systems around theirs are now surveyed`);
        }
        break;
      }
      case 'trade': {
        const tr = original.payload.trade!;
        if (!accepted) {
          if (tr.give !== 'research') { civ.treasury += tr.amount; consequences.push(`${formatMoney(tr.amount)} returned`); }
          else if (tr.points && tr.points > 0) { stepResearch(state, civ, tr.points, out); consequences.push(`${formatPoints(tr.points)} research points returned to our projects`); }
          break;
        }
        const r = tradeReturn(civ, { lead }, tr.get, tr.amount);
        if (r.research > 0) { stepResearch(state, civ, r.research, out); consequences.push(`${formatNumber(r.research, 'long')} research points`); }
        if (r.treasury > 0) { civ.treasury += r.treasury; consequences.push(`${formatMoney(r.treasury)} for the treasury`); }
        if (r.paces > 0) { const spec = startCondition(state, civ, 'alien-materials', r.paces, age); consequences.push(`${spec.name}: ${effectTexts(spec.effects).join(', ')}`); }
        break;
      }
      case 'demand': {
        if (!accepted) { consequences.push('Tension rises; their trust in us falls'); break; }
        const r = demandReturn(state, civ, c, original.payload.demand!, !!original.payload.threaten);
        if (r.research > 0) { stepResearch(state, civ, r.research, out); consequences.push(`${formatNumber(r.research, 'long')} research points`); }
        if (r.treasury > 0) { civ.treasury += r.treasury; consequences.push(`${formatMoney(r.treasury)} tribute`); }
        if (original.payload.demand === 'withdraw') consequences.push('Their frontier pulls back from our systems');
        consequences.push('They resent it: attitude and trust fall');
        break;
      }
      default: break;
    }
  } else if (m.kind === 'initiative') {
    const offer = m.payload.exchange === 'science';
    if (offer) {
      // Counts as an exchange: unasked gifts converge like the exchanges themselves.
      const n = rel.exchanges.science ?? 0;
      rel.exchanges.science = n + 1;
      const years = scienceYears(lead, n) * 0.5;
      const points = civ.derived.researchRate * years;
      if (points > 0) stepResearch(state, civ, points, out);
      consequences.push(`Research worth ${fmtYears(years)} of our own output`);
    }
    if (m.payload.threaten) {
      rel.tension = clamp01(rel.tension + 0.1);
      const spec = startCondition(state, civ, 'alien-threat', undefined, age);
      consequences.push('Tension with them rises', `${spec.name}: ${effectTexts(spec.effects).join(', ')}`);
    }
  }
  const delay = alienDistance(state, c);
  emit(state, out, {
    kind: 'galaxy', severity: m.kind === 'reply' && original && (original.kind === 'proposal' || original.kind === 'demand') ? 'major' : 'notable', icon: 'diplomacy',
    title: m.kind === 'reply' ? `Answer from the ${who}` : `Message from the ${who}`,
    text: `${m.text} (sent ${fmtYears(age - m.sentAge)} ago; light needs ${fmtYears(delay)} from ${getSystem(state.seed, c.systemId).name}).`,
    consequences, ref: { alienCivId: c.id, messageId: m.id, systemId: c.systemId, ...(original?.payload.treaty ? { treatyId: original.payload.treaty as TreatyId } : {}) },
  });
  return changed;
}

/** Star maps: the systems within 15 ly of theirs (up to 12) become surveyed for us. Returns how many changed. */
function shareStarMaps(state: GameState, c: AlienCivState, age: Years): number {
  const home = offsetOf(state.seed, c.systemId);
  if (!home) return 0;
  const ids = galaxyIds(state.seed);
  let n = 0;
  for (const { index } of systemsWithin(state.seed, home, 15).slice(0, 12)) {
    const id = ids[index];
    if (id === state.player.homeSystemId) continue;
    if (recordKnowledge(state, id, 2, age)) n++;
    for (const b of getSystem(state.seed, id).bodies) raiseKnowledge(state, b.id, 2);
  }
  return n;
}

/** The aliens' own initiative (one draw per tick): friendly ones share, hostile ones under border tension warn. */
function initiative(state: GameState, c: AlienCivState, rel: AlienRelationState, age: Years, dt: number): void {
  if (rel.closedAge !== null) return;
  const t: Temperament = temperamentOf(state, c);
  // Hostile: under border tension, openly hostile, or resentful of our demands — with or without colonies near them.
  const hostile = rel.attitude < -0.3 && (rel.tension > 0.5 || rel.attitude < -0.5 || (rel.resentment ?? 0) > 0.5);
  const friendly = !hostile && rel.attitude > 0.25 && t.curiosity > 0.4;
  if (!friendly && !hostile) return;
  const rate = friendly ? 1 / 80 : 1 / 30;
  if (nextFloat(state.galaxy.rng) >= 1 - Math.exp(-rate * dt)) return;
  const who = designation(state, c);
  const payload: DiplomaticMessage['payload'] = friendly ? { exchange: 'science' } : { threaten: true };
  const text = friendly ? `The ${who} shares a package of scientific results, unasked.`
    : rel.tension > 0.5 ? `The ${who} warns us to keep away from its frontier.` : `The ${who} warns us: our demands and our presence are no longer tolerated.`;
  pushMessage(rel, {
    id: state.galaxy.nextMessageId++, from: 'alien', kind: 'initiative', payload, sentAge: age, arriveAge: age + alienDistance(state, c),
    status: 'in-transit', replyTo: null, response: null, text,
  });
}

/** Their first message to us (their initiative): created delivered-to-be; the relation starts when it arrives. */
export function firstContactMessage(state: GameState, c: AlienCivState, sentAge: Years): DiplomaticMessage {
  return {
    id: state.galaxy.nextMessageId++, from: 'alien', kind: 'initiative', payload: {}, sentAge, arriveAge: sentAge + alienDistance(state, c),
    status: 'delivered', replyTo: null, response: null,
    text: `A deliberate message from the ${designation(state, c)}: they have seen our ships between the stars, and they introduce themselves.`,
  };
}

export { findCondition };
