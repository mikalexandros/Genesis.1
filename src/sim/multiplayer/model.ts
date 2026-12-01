/**
 * Phase 8: multiplayer state — creation, slots, founding of player civilizations, and the step (own one-year grid, own
 * random stream): proposal expiry, tension / trust, abstract wars between players, effects (treaties, war weariness,
 * catch-up → CivExt.multiplayer), victory. See types.ts "multiplayer".
 */
import { nextFloat, seedRng } from '../../core/rng';
import { KM_PER_AU } from '../../core/orbits';
import { calendarYear, formatMoney, formatPercent } from '../../core/format';
import type {
  BodyDescriptor, CivId, CivState, EffectDef, GameEvent, GameState, MultiplayerRules, MultiplayerState, PlayerRelationState, PlayerSlotId,
  PlayerSlotState, PlayerTreatyId, Years,
} from '../types';
import { MP_MAX_SLOTS, MP_TICK_YEARS, findPlayerTreaty, findVictoryCondition, slotIdOf } from '../data/multiplayer';
import { SCENARIO_SETUPS } from '../data/scenarios';
import { defaultPolicies } from '../data/policies';
import { eraById } from '../data/eras';
import { add, mul } from '../data/stats';
import { blankDerived, startingLevels } from '../game';
import { invalidateStats } from '../stats/modifiers';
import { evaluate, refreshDerived } from '../systems/conditions';
import { blankExt } from '../systems/ext';
import { emit } from '../systems/events';
import { getSystem, NEARBY_SYSTEM_IDS } from '../universe';
import { isGiant } from '../planetary/model';
import { lifeBodies } from '../life/registry';
import { raiseKnowledge } from '../space/model';
import { catchUpOf, foundedSlots, interstellarColonies, scoreOf, spaceStageOf } from './score';
import { ensureRelation, hasTreaty, nameOf } from './rules';
import { playerPairKey } from './keys';

export { playerPairKey };

/** Slot p1 = the Earth civilization of `createGame` (state.player.civId); the others are unclaimed and not founded yet. */
export function createMultiplayer(state: GameState, rules: MultiplayerRules): MultiplayerState {
  const slots: PlayerSlotState[] = [];
  const n = Math.max(1, Math.min(MP_MAX_SLOTS, Math.floor(rules.maxPlayers)));
  for (let i = 0; i < n; i++) {
    const host = i === 0 ? state.player.civId : null;
    slots.push({
      id: slotIdOf(i), civId: host, playerName: null, controller: 'ai', claimedAge: null,
      foundedAge: host ? state.startAge : null, lastHumanAge: null,
      homeSystemId: host ? state.player.homeSystemId : null, homeBodyId: host ? state.player.homeBodyId : null,
    });
  }
  return {
    rules: structuredClone(rules), slots, relations: {}, proposals: [], nextProposalId: 1, victory: null,
    nextTickAge: state.age, rng: seedRng(`${state.seed}|${state.scenarioId}|multiplayer`),
  };
}

export const findSlot = (state: GameState, id: PlayerSlotId): PlayerSlotState | undefined =>
  state.multiplayer?.slots.find((s) => s.id === id);
export const slotOfCiv = (state: GameState, civId: CivId): PlayerSlotState | undefined =>
  state.multiplayer?.slots.find((s) => s.civId === civId);

/* ------------------------------------------------------------------ founding */

/**
 * How Earth-like a world is from its descriptor (ground truth, independent of what is known; lower = better), or null
 * when nobody could live there: giants, extreme temperatures or gravity, too little or too much starlight.
 */
function homeworldCost(b: BodyDescriptor, luminositySolar: number): number | null {
  if (b.kind !== 'planet' || isGiant(b)) return null;
  const t = b.surface.meanTempC;
  if (t < -90 || t > 90 || b.gravityG > 2.5 || b.gravityG < 0.2) return null;
  // Starlight (Earth = 1): a civilization of billions needs a sunlit world, not a greenhouse far out in the dark.
  const au = b.orbit.semiMajorAxisKm / KM_PER_AU;
  const light = au > 0 ? luminositySolar / (au * au) : 0;
  if (!(light >= 0.15 && light <= 6)) return null;
  const p = b.atmosphere?.pressureBar ?? 0;
  return Math.abs(t - 15) / 10 + Math.abs(b.gravityG - 1) * 3 + (p < 0.05 ? 3 : Math.abs(Math.log10(p)) * 1.5)
    + Math.abs(b.surface.waterCoverage - 0.6) * 2 + Math.min(3, b.surface.radiationMSvYr / 100) + Math.abs(Math.log2(light)) * 2;
}

/**
 * The home world of a new player civilization: the most Earth-like planet of the nearby systems that has no native
 * life, lies in a system without an alien civilization, another player's home or anyone's settlement. Deterministic.
 */
export function chooseHomeworld(state: GameState): BodyDescriptor | null {
  const used = new Set<string>();
  for (const s of state.multiplayer?.slots ?? []) if (s.homeSystemId) used.add(s.homeSystemId);
  used.add(state.player.homeSystemId);
  for (const c of Object.values(state.life.civs)) used.add(c.systemId);
  for (const s of state.space.settlements) if (s.status === 'active') used.add(s.bodyId.split(':')[0]);
  const life = new Set(lifeBodies(state.seed));
  let best: BodyDescriptor | null = null;
  let bestCost = Infinity;
  for (const sysId of NEARBY_SYSTEM_IDS) {
    if (used.has(sysId)) continue;
    const sys = getSystem(state.seed, sysId);
    for (const b of sys.bodies) {
      if (life.has(b.id)) continue;
      const c = homeworldCost(b, sys.star.luminositySolar);
      if (c === null) continue;
      if (c < bestCost || (c === bestCost && best && b.id < best.id)) { best = b; bestCost = c; }
    }
  }
  return best;
}

/** The weakest founded player civilization (lowest era, then fewest technologies): late joiners start at its level. */
function weakestCiv(state: GameState): CivState | null {
  let best: CivState | null = null;
  for (const s of foundedSlots(state)) {
    const c = state.civs[s.civId!];
    if (!best) { best = c; continue; }
    const a = eraById(c.era).index, b = eraById(best.era).index;
    if (a < b || (a === b && c.research.completed.length < best.research.completed.length)) best = c;
  }
  return best;
}

/**
 * Found the civilization of a slot: a distinct, Earth-like world of a nearby system (see `chooseHomeworld`), at the
 * era of the weakest active player civilization (its technologies; population at most the scenario's). Returns the
 * new civ id or why it cannot be founded.
 */
export function foundPlayerCiv(state: GameState, slotId: PlayerSlotId, civName?: string): { civId: CivId } | { error: string } {
  const slot = findSlot(state, slotId);
  if (!slot) return { error: `Unknown slot "${slotId}".` };
  if (slot.civId) return { civId: slot.civId };
  const setup = SCENARIO_SETUPS[state.scenarioId];
  const model = weakestCiv(state);
  if (!setup || !model) return { error: 'No civilization to take the era from.' };
  const world = chooseHomeworld(state);
  if (!world) return { error: 'There is no free habitable world left nearby.' };
  const sys = getSystem(state.seed, world.id.split(':')[0]);
  const id = `civ:${slot.id}`;
  if (state.civs[id]) return { error: `Civilization "${id}" already exists.` };
  const civ: CivState = {
    id,
    name: civName?.trim() || `${world.name} Union`,
    speciesId: model.speciesId,
    homeBodyId: world.id,
    foundedAge: state.age,
    era: model.era,
    population: Math.min(setup.population, model.population),
    treasury: 0,
    upgrades: {},
    research: { completed: [...model.research.completed], activeId: null, progress: {}, queue: [] },
    indices: { health: 0.3, education: 0.1, stability: 0.5, qualityOfLife: 0.3 },
    policies: defaultPolicies(),
    society: { urbanisation: 0.05, unrest: 0 },
    resources: { foodReserve: 0, fossilDepletion: setup.environment.resourceDepletion, mineralDepletion: setup.environment.resourceDepletion },
    environment: { ...setup.environment },
    ext: blankExt(),
    derived: blankDerived(),
  };
  civ.upgrades = startingLevels(civ, setup);
  invalidateStats(civ);
  for (let i = 0; i < 80; i++) {
    const c = evaluate(civ);
    const t = c.targets;
    civ.indices = { health: t.health, education: t.education, stability: t.stability, qualityOfLife: t.qualityOfLife };
    civ.society = { urbanisation: t.urbanisation, unrest: t.unrest };
    civ.resources.foodReserve = c.reserveFlow >= 0 ? c.reserveCapacity : 0;
  }
  refreshDerived(civ);
  civ.treasury = setup.treasuryShare * civ.derived.gdp;
  refreshDerived(civ);
  state.civs[id] = civ;
  slot.civId = id;
  slot.foundedAge = state.age;
  slot.homeSystemId = sys.id;
  slot.homeBodyId = world.id;
  // Shared knowledge: everyone now knows the new home world well and its system by sight.
  raiseKnowledge(state, world.id, 3);
  for (const b of sys.bodies) if ((state.bodies[b.id]?.knowledge ?? 0) < 1) raiseKnowledge(state, b.id, 1);
  for (const other of foundedSlots(state)) if (other.civId !== id) ensureRelation(state, id, other.civId!);
  return { civId: id };
}

/* ------------------------------------------------------------------ the step */

/** Tension each mode drifts toward without treaties (per year, toward the target at TENSION_RATE). */
const TENSION_BASE: Record<MultiplayerRules['mode'], number> = { shared: 0.2, competitive: 0.3, cooperative: 0.05, persistent: 0.2 };
const TENSION_RATE = 0.1;
const TRUST_PER_TREATY = 0.01;
const TRUST_DECAY = 0.002;
/** War: score drift per year (strength balance) and noise; costs per year; length of an armistice; reparations. */
export const WAR = { drift: 0.1, noise: 0.04, populationLoss: 0.001, treasuryLoss: 0.01, maxYears: 30, reparations: 0.3 } as const;
/** War weariness while at war (doubles over 20 years). */
const WEARINESS: readonly EffectDef[] = [mul('productivity', -0.04), add('stability', -0.02)];
/** Resolved proposals kept (newest). */
export const KEEP_RESOLVED = 40;

/** Military / economic weight of a civilization in an abstract war. */
export function strengthOf(civ: CivState): number {
  return Math.max(0, civ.derived.gdp) * (0.5 + civ.indices.stability);
}

/** Strength of one side including the support of its allies (half their strength). */
function sideStrength(state: GameState, civId: CivId, enemy: CivId): number {
  let s = strengthOf(state.civs[civId]);
  for (const slot of foundedSlots(state)) {
    const ally = slot.civId!;
    if (ally === civId || ally === enemy) continue;
    if (hasTreaty(state.multiplayer!.relations[playerPairKey(civId, ally)] ?? null, 'alliance')) s += 0.5 * strengthOf(state.civs[ally]);
  }
  return s;
}

/** Ends a war: `winner` null = armistice / peace. Reparations from the loser when there is a winner. */
export function endWar(state: GameState, rel: PlayerRelationState, winner: CivId | null, how: string, out: GameEvent[]): void {
  const war = rel.war;
  if (!war) return;
  rel.war = null;
  rel.tension = winner ? 0.5 : 0.4;
  rel.trust = Math.min(rel.trust, 0.1);
  const consequences: string[] = [];
  if (winner) {
    const loser = winner === rel.a ? rel.b : rel.a;
    const lc = state.civs[loser], wc = state.civs[winner];
    const pay = Math.max(0, lc.treasury) * WAR.reparations;
    lc.treasury -= pay;
    wc.treasury += pay;
    consequences.push(`${lc.name} pays ${formatMoney(pay)} in reparations to ${wc.name}`);
  }
  emit(state, out, {
    kind: 'society', severity: 'major', icon: 'diplomacy', title: `War between ${nameOf(state, rel.a)} and ${nameOf(state, rel.b)} ends`,
    text: `${how} after ${Math.max(1, Math.round(state.age - war.since))} years of war.`, consequences,
    ref: { civId: rel.a, otherCivId: rel.b },
  });
}

/** CivExt.multiplayer of a civilization now: treaties in force, war weariness, catch-up. Merged per (stat, op). */
export function multiplayerEffectsOf(state: GameState, civId: CivId, scores?: Map<CivId, number>): EffectDef[] {
  const mp = state.multiplayer;
  if (!mp) return [];
  const list: EffectDef[] = [];
  for (const key in mp.relations) {
    const r = mp.relations[key];
    if (r.a !== civId && r.b !== civId) continue;
    for (const t of r.treaties) list.push(...(findPlayerTreaty(t.id)?.effects ?? []));
    if (r.war) {
      const k = 1 + Math.min(1, (state.age - r.war.since) / 20);
      for (const e of WEARINESS) list.push({ ...e, value: e.value * k });
    }
  }
  const bonus = catchUpOf(state, civId, scores);
  if (bonus > 0) list.push(mul('research', bonus), mul('treasury', bonus));
  const out: EffectDef[] = [];
  for (const e of list) {
    const m = out.find((x) => x.stat === e.stat && x.op === e.op);
    if (!m) out.push({ stat: e.stat, op: e.op, value: e.value });
    else m.value = e.op === 'add' ? m.value + e.value : (1 + m.value) * (1 + e.value) - 1;
  }
  for (const e of out) e.value = Math.max(-1, Math.min(1, Math.round(e.value * 1e6) / 1e6));
  return out.filter((e) => Math.abs(e.value) > 1e-9);
}

const sameEffects = (a: readonly EffectDef[] | undefined, b: readonly EffectDef[]): boolean =>
  (a?.length ?? 0) === b.length && b.every((e, i) => a![i].stat === e.stat && a![i].op === e.op && a![i].value === e.value);

/** Writes CivExt.multiplayer for every founded player civ; true when any changed. */
export function updateMultiplayerEffects(state: GameState): boolean {
  const slots = foundedSlots(state);
  const scores = new Map<CivId, number>();
  for (const s of slots) scores.set(s.civId!, scoreOf(state, s.civId!).total);
  let changed = false;
  for (const s of slots) {
    const civ = state.civs[s.civId!];
    const next = multiplayerEffectsOf(state, civ.id, scores);
    if (sameEffects(civ.ext.multiplayer, next)) continue;
    if (next.length) civ.ext.multiplayer = next;
    else delete civ.ext.multiplayer;
    changed = true;
  }
  return changed;
}

/**
 * The multiplayer step on its own fixed grid (MP_TICK_YEARS) with its own random stream: proposal expiry, tension and
 * trust, wars, effects, victory. Returns true when modifiers changed. Returns at once in singleplayer.
 */
export function stepMultiplayer(state: GameState, out: GameEvent[]): boolean {
  const mp = state.multiplayer;
  if (!mp || state.age < mp.nextTickAge - 1e-9) return false;
  let changed = false;
  while (mp.nextTickAge <= state.age + 1e-9) {
    const age = mp.nextTickAge;
    changed = tick(state, mp, age, out) || changed;
    mp.nextTickAge = age + MP_TICK_YEARS;
  }
  return changed;
}

function tick(state: GameState, mp: MultiplayerState, age: Years, out: GameEvent[]): boolean {
  const dt = MP_TICK_YEARS;
  // 1. Proposals that ran out of time; resolved ones are bounded.
  let resolved = 0;
  for (const p of mp.proposals) {
    if (p.status === 'open' && p.expiresAge <= age + 1e-9) {
      p.status = 'expired';
      p.resolvedAge = age;
    }
    if (p.status !== 'open') resolved++;
  }
  if (resolved > KEEP_RESOLVED) {
    let drop = resolved - KEEP_RESOLVED;
    mp.proposals = mp.proposals.filter((p) => p.status === 'open' || drop-- <= 0);
  }
  // 2. Relations: tension and trust, wars (sorted keys: deterministic order).
  for (const key of Object.keys(mp.relations).sort()) {
    const r = mp.relations[key];
    if (!state.civs[r.a] || !state.civs[r.b]) continue;
    let factor = 1;
    for (const t of r.treaties) factor = Math.min(factor, findPlayerTreaty(t.id)?.tensionFactor ?? 1);
    const target = r.war ? 1 : TENSION_BASE[mp.rules.mode] * factor;
    r.tension = clamp01(target + (r.tension - target) * Math.exp(-TENSION_RATE * dt));
    r.trust = clamp01(r.treaties.length ? r.trust + TRUST_PER_TREATY * r.treaties.length * dt : r.trust + (0.3 - r.trust) * TRUST_DECAY * dt * 10);
    if (r.war) stepWar(state, r, age, dt, out);
  }
  // 3. Effects (treaties, war, catch-up).
  const changed = updateMultiplayerEffects(state);
  // 4. Victory.
  if (!mp.victory && mp.rules.victory.length) checkVictory(state, mp, age, out);
  return changed;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

function stepWar(state: GameState, r: PlayerRelationState, age: Years, dt: number, out: GameEvent[]): void {
  const war = r.war!;
  const mp = state.multiplayer!;
  const att = war.aggressor, def = att === r.a ? r.b : r.a;
  const sa = sideStrength(state, att, def), sd = sideStrength(state, def, att);
  const balance = sa + sd > 0 ? (sa - sd) / (sa + sd) : 0;
  war.score = Math.max(-1, Math.min(1, war.score + (WAR.drift * balance + WAR.noise * (nextFloat(mp.rng) - 0.5) * 2) * dt));
  for (const id of [att, def]) {
    const c = state.civs[id];
    c.population *= 1 - WAR.populationLoss * dt;
    c.treasury = Math.max(0, c.treasury * (1 - WAR.treasuryLoss * dt));
  }
  if (war.score >= 1) endWar(state, r, att, `${nameOf(state, def)} capitulates`, out);
  else if (war.score <= -1) endWar(state, r, def, `${nameOf(state, att)}'s offensive collapses`, out);
  else if (age - war.since >= WAR.maxYears - 1e-9) endWar(state, r, null, 'Exhausted, both sides agree to an armistice', out);
}

/** Progress of every founded civ toward a victory condition (value and 0..1 fraction). */
export function victoryProgress(state: GameState, id: string, target: number): { civId: CivId; value: number; fraction: number }[] {
  const year = calendarYear(state.age);
  const startYear = calendarYear(state.startAge);
  return foundedSlots(state).map((s) => {
    const civ = state.civs[s.civId!];
    let value: number, fraction: number;
    switch (id) {
      case 'score-at-year':
        value = year;
        fraction = target > startYear ? clamp01((year - startYear) / (target - startYear)) : 1;
        break;
      case 'first-interstellar-colony':
        value = interstellarColonies(state, civ);
        fraction = clamp01(value / Math.max(1, target));
        break;
      case 'kardashev':
        value = civ.derived.kardashev;
        fraction = clamp01(value / Math.max(1e-9, target));
        break;
      default: // cooperative-goals: the space stage of every civilization
        value = spaceStageOf(state, civ);
        fraction = clamp01(value / Math.max(1, target));
    }
    return { civId: civ.id, value, fraction };
  });
}

function checkVictory(state: GameState, mp: MultiplayerState, age: Years, out: GameEvent[]): void {
  for (const v of mp.rules.victory) {
    const def = findVictoryCondition(v.id);
    if (!def) continue;
    let winner: CivId | null | undefined; // undefined = not decided
    if (v.id === 'score-at-year') {
      if (calendarYear(age) >= v.target) {
        let best = -Infinity;
        for (const s of foundedSlots(state)) {
          const sc = scoreOf(state, s.civId!).total;
          if (sc > best) { best = sc; winner = s.civId!; }
        }
      }
    } else if (v.id === 'cooperative-goals') {
      const p = victoryProgress(state, v.id, v.target);
      if (p.length && p.every((x) => x.value >= v.target)) winner = null;
    } else {
      const p = victoryProgress(state, v.id, v.target).filter((x) => x.value >= v.target).sort((a, b) => b.value - a.value || (a.civId < b.civId ? -1 : 1));
      if (p.length) winner = p[0].civId;
    }
    if (winner === undefined) continue;
    mp.victory = { conditionId: v.id, age, winner };
    emit(state, out, {
      kind: 'society', severity: 'major', icon: 'star', title: winner ? `${nameOf(state, winner)} wins: ${def.name}` : `Victory for everyone: ${def.name}`,
      text: winner ? `${def.description} ${nameOf(state, winner)} reached it first.` : def.description,
      consequences: foundedSlots(state).map((s) => `${nameOf(state, s.civId!)}: score ${Math.round(scoreOf(state, s.civId!).total)}`),
      ref: winner ? { civId: winner } : {},
    });
    return;
  }
}

/** Treaty effects text for events (consequences). */
export function treatyConsequences(id: PlayerTreatyId): string[] {
  const def = findPlayerTreaty(id);
  if (!def) return [];
  return [def.description, `Tension grows at ${formatPercent(def.tensionFactor)} of the usual rate`];
}
