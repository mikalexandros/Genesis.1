/**
 * Phase 6 space state: creation and stepping (missions, infrastructure, settlements, anomalies, stages,
 * first contact). Runs on the fixed grid `SpaceState.nextTickAge` with its own random stream; every due
 * date is an age (never a tick count), so results do not depend on how `advance` is sliced.
 *
 * Effects on the civilization go through the modifier pipeline: `CivExt.space` (written here only) holds
 * the effects of the active infrastructure and settlements, their upkeep and their income.
 */
import * as rngLib from '../../core/rng';
import { formatCalendar, formatMoney, formatNumber } from '../../core/format';
import type {
  AnomalyDescriptor, BodyId, CivExt, CivState, EffectDef, GameEvent, GameState, KnowledgeLevel, LifeDiscovery, MissionFailure,
  MissionOutcome, MissionState, MissionTypeDef, ResourceKind, SettlementKind, SettlementState, SpaceState, SpaceStageDef, TechId,
} from '../types';
import * as spaceData from '../data/space';
import { findTech, TECHS } from '../data/techs';
import { effectTexts } from '../stats/effects';
import * as modifiers from '../stats/modifiers';
import { emit } from '../systems/events';
import { isAvailable, stepResearch } from '../systems/research';
import { getBody, getSystem, NEARBY_SYSTEM_IDS } from '../universe';
import { bumpKnowledgeRevision, knowledgeLevel } from '../planetary/knowledge';
import { isGiant } from '../planetary/model';
import { fullHistory } from '../life/history';
import { bioStageIndex } from '../life/biosphere';
import { greensLand } from '../life/prehistory';
import { isDiscovered } from '../life/detect';
import { anomaliesOfSystem, REWARD_TECHS } from './anomalies';
import * as planLib from './plan';
import * as settlementsLib from './settlements';
import type { SettlementModel } from './settlements';
import { recordVisit } from '../galaxy/records';

// Bindings of dependency-free modules, read once at load (see advance.ts).
const { nextFloat, seedRng } = rngLib;
const { civStats } = modifiers;
const { activeUnits, hasTech, investigableAt, operationsYearsOf, settlementOn } = planLib;
const { RESOURCE_NAMES, sendHomeExcess, settlementModel, stepSettlement } = settlementsLib;
const {
  ANOMALY_DEFS, ASCENT_YEARS, INFRASTRUCTURE_DEFS, MAX_FINISHED_MISSIONS, SPACE_STAGES, SPACE_TICK_YEARS, TECH_OUTPOST_POP, findInfrastructure, findMissionType,
} = spaceData;

const EPS = 1e-7;
/** Settlements step every this many ticks. */
const SETTLEMENT_TICKS = 2;
const SETTLEMENT_TECHS = TECHS.filter((t) => t.settlement);

export function emptySpace(startAge: number): SpaceState {
  return {
    missions: [], nextMissionId: 1, infrastructure: [], nextInfrastructureId: 1, settlements: [], nextSettlementId: 1,
    anomalies: {}, prospected: {}, contacted: {}, stageAges: {}, experience: {}, nextTickAge: startAge, rng: [1, 2, 3, 4],
  };
}

/** Lifetime mission counters rebuilt from stored missions (saves written before SpaceState.experience). */
export function experienceOfMissions(missions: readonly MissionState[]): SpaceState['experience'] {
  const out: SpaceState['experience'] = {};
  for (const m of missions) {
    const launchedOk = m.status !== 'planned' && !(m.status === 'failed' && m.failure?.phase === 'launch');
    if (!launchedOk && m.status !== 'completed') continue;
    const e = (out[m.type] ??= { launched: 0, completed: 0 });
    if (launchedOk) e.launched++;
    if (m.status === 'completed') e.completed++;
  }
  return out;
}

function countExperience(space: SpaceState, m: MissionState, what: 'launched' | 'completed'): void {
  const e = (space.experience[m.type] ??= { launched: 0, completed: 0 });
  e[what]++;
}

/**
 * A scenario that starts past the matching space stages already has their orbital infrastructure (one unit of each kind its
 * technologies allow, mid-life): created at game creation / migration only, never later.
 */
function seedInfrastructure(state: GameState, civ: CivState): void {
  if (!hasTech(civ, 'lunar-base')) return;
  for (const def of INFRASTRUCTURE_DEFS) {
    if (!def.requires.every((t) => hasTech(civ, t))) continue;
    const age = def.lifetimeYears === null ? state.age : state.age - def.lifetimeYears * 0.25;
    state.space.infrastructure.push({
      id: state.space.nextInfrastructureId++, defId: def.id, civId: civ.id, bodyId: civ.homeBodyId, builtAge: age, missionId: 0,
      retiresAge: def.lifetimeYears === null ? null : age + def.lifetimeYears,
    });
  }
}

function playerOf(state: GameState): CivState | null {
  return (state.player.civId && state.civs[state.player.civId]) || null;
}

/** Phase 8: the founded player civilizations other than the home one (slot order). */
function otherPlayerCivs(state: GameState): CivState[] {
  const out: CivState[] = [];
  for (const s of state.multiplayer?.slots ?? []) {
    const c = s.civId && s.civId !== state.player.civId ? state.civs[s.civId] : undefined;
    if (c) out.push(c);
  }
  return out;
}

/** Whether `m` is run by `civ` (in singleplayer every mission is the player's). */
const runsMission = (state: GameState, civ: CivState, m: MissionState): boolean => !state.multiplayer || m.civId === civ.id;

/**
 * The space state of a new game, a scenario start or a migrated v4 save: outposts implied by researched
 * settlement technologies, the stages the technologies already imply, anomalies observation already shows.
 */
export function createSpace(state: GameState): SpaceState {
  const space = emptySpace(state.age);
  space.rng = seedRng(`${state.seed}|space|${state.scenarioId}`);
  state.space = space;
  const civ = playerOf(state);
  if (civ) {
    foundTechOutposts(state, civ, state.age, null);
    seedInfrastructure(state, civ);
    for (const def of SPACE_STAGES) if (def.techIds.every((t) => hasTech(civ, t))) space.stageAges[String(def.stage)] = state.age;
    noticeByObservation(state, state.age, null);
    updateSpaceEffects(state, civ);
  }
  SEEN.set(space, civ ? civ.research.completed.length : 0);
  return space;
}

/* ------------------------------------------------------------------ the step */

/** Techs counted at the last tick (per space object; a fresh load simply re-checks once). */
const SEEN = new WeakMap<SpaceState, number>();
/** The same for the other player civilizations of a multiplayer game (Phase 8), per civ id. */
const SEEN_OTHER = new WeakMap<SpaceState, Map<string, number>>();
const seenOther = (space: SpaceState, civId: string): number | undefined => SEEN_OTHER.get(space)?.get(civId);
function setSeenOther(space: SpaceState, civId: string, techs: number): void {
  let m = SEEN_OTHER.get(space);
  if (!m) SEEN_OTHER.set(space, (m = new Map()));
  m.set(civId, techs);
}

/** Runs every due tick. Returns true when the civilization's space effects changed (a discrete change of modifiers). */
export function stepSpace(state: GameState, out: GameEvent[]): boolean {
  const space = state.space;
  if (state.age < space.nextTickAge - EPS) return false;
  const civ = playerOf(state);
  // Phase 8: every founded player civilization runs its own space programme (missions, outposts, stages).
  const others = state.multiplayer ? otherPlayerCivs(state) : null;
  let changed = false;
  while (space.nextTickAge <= state.age + EPS) {
    const age = space.nextTickAge;
    if (civ) changed = tick(state, civ, age, out) || changed;
    if (others) for (const o of others) changed = tick(state, o, age, out) || changed;
    space.nextTickAge = age + SPACE_TICK_YEARS;
    // Nothing running: ticks would only re-check what depends on the technologies, which the next one does.
    if (isIdle(space)) {
      const n = Math.floor((state.age - space.nextTickAge) / SPACE_TICK_YEARS);
      if (n > 0) space.nextTickAge += n * SPACE_TICK_YEARS;
    }
  }
  return changed;
}

function isIdle(space: SpaceState): boolean {
  if (space.infrastructure.length) return false;
  for (const s of space.settlements) if (s.status === 'active') return false;
  for (const m of space.missions) if (m.status !== 'completed' && m.status !== 'failed') return false;
  return true;
}

function tick(state: GameState, civ: CivState, age: number, out: GameEvent[]): boolean {
  const space = state.space;
  const techs = civ.research.completed.length;
  // `structural` must depend on the state only (never on these caches), so that a loaded game continues exactly like an
  // uninterrupted one: the checks below are idempotent, and a new technology's effect on the settlements' efficiency
  // is picked up at the next settlement tick.
  let structural = false;
  const home = isHomeCiv(state, civ);
  if (home ? SEEN.get(space) !== techs : seenOther(space, civ.id) !== techs) {
    if (home) SEEN.set(space, techs);
    else setSeenOther(space, civ.id, techs);
    structural = foundTechOutposts(state, civ, age, out);
    checkStages(state, civ, age, out);
    if (home) noticeByObservation(state, age, out);
  }
  for (const m of space.missions) {
    if (m.status === 'completed' || m.status === 'failed' || !runsMission(state, civ, m)) continue;
    if (advanceMission(state, civ, m, age, out)) structural = true;
  }
  const own = (u: SpaceState['infrastructure'][number]): boolean => !state.multiplayer || u.civId === civ.id;
  if (space.infrastructure.length && space.infrastructure.some((u) => own(u) && u.retiresAge !== null && u.retiresAge <= age + EPS)) {
    const before = space.infrastructure.length;
    const keep = space.infrastructure.filter((u) => !own(u) || u.retiresAge === null || u.retiresAge > age + EPS);
    if (keep.length !== before) {
      for (const u of space.infrastructure) if (!keep.includes(u)) {
        const def = findInfrastructure(u.defId);
        emit(state, out, {
          kind: 'space', severity: 'info', icon: def?.icon ?? 'satellite', title: `${def?.name ?? u.defId} retired`,
          text: `A unit reached the end of its ${def?.lifetimeYears ?? 0}-year service life and was de-orbited. Its effects end.`,
          ref: { civId: civ.id },
        });
      }
      space.infrastructure = keep;
      structural = true;
    }
  }
  // Settlements move on every second tick (a one-year grid counted from the start of the game): slow quantities.
  const settleTick = Math.round((age - state.startAge) / SPACE_TICK_YEARS) % SETTLEMENT_TICKS === 0;
  if (!settleTick && !structural) {
    trimMissions(space);
    return false;
  }
  // The models of this tick's settlements (as they were at its start) also give their effects below.
  const models = new Map<SettlementState, SettlementModel>();
  if (settleTick) {
    for (const s of space.settlements) {
      if (s.status !== 'active' || s.civId !== civ.id) continue;
      const m = stepSettlement(state, civ, s, age, SPACE_TICK_YEARS * SETTLEMENT_TICKS, out);
      if (s.status === 'active') models.set(s, m);
    }
  }
  trimMissions(space);
  // Compared with a tolerance only (never forced), so a loaded game continues exactly as an uninterrupted one.
  return updateSpaceEffects(state, civ, false, settleTick ? models : undefined);
}

function trimMissions(space: SpaceState): void {
  let finished = 0;
  for (const m of space.missions) if (m.status === 'completed' || m.status === 'failed') finished++;
  if (finished <= MAX_FINISHED_MISSIONS) return;
  let drop = finished - MAX_FINISHED_MISSIONS;
  space.missions = space.missions.filter((m) => !((m.status === 'completed' || m.status === 'failed') && drop-- > 0));
}

/* ------------------------------------------------------------------ effects on the civilization */

/** Sums the space effects into one entry per (stat, op). */
function merge(list: EffectDef[]): EffectDef[] {
  const out: EffectDef[] = [];
  for (const e of list) {
    let m: EffectDef | undefined;
    for (const x of out) if (x.stat === e.stat && x.op === e.op) { m = x; break; }
    if (!m) out.push({ stat: e.stat, op: e.op, value: e.value });
    else m.value = e.op === 'add' ? m.value + e.value : (1 + m.value) * (1 + e.value) - 1;
  }
  return out.filter((e) => Math.abs(e.value) > 1e-9);
}

export function spaceEffectsOf(state: GameState, civ: CivState, models?: Map<SettlementState, SettlementModel>): NonNullable<CivExt['space']> {
  const list: EffectDef[] = [];
  let upkeep = 0, upkeepShare = 0, income = 0;
  for (const def of INFRASTRUCTURE_DEFS) {
    const n = activeUnits(state, civ.id, def.id);
    if (!n) continue;
    upkeep += n * def.upkeep;
    for (const e of def.effects) list.push(e.op === 'add' ? { ...e, value: e.value * n } : { ...e, value: Math.pow(Math.max(0, 1 + e.value), n) - 1 });
  }
  for (const s of state.space.settlements) {
    if (s.status !== 'active' || s.civId !== civ.id) continue;
    const m = models?.get(s) ?? settlementModel(state, civ, s);
    list.push(...m.effects);
    upkeepShare += m.upkeepShare;
    income += m.income;
  }
  return upkeepShare > 0 ? { effects: merge(list), upkeep, upkeepShare, income } : { effects: merge(list), upkeep, income };
}

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-12);

/** Writes CivExt.space when it changed noticeably (2 %) or `force`. Returns whether it was replaced. */
export function updateSpaceEffects(state: GameState, civ: CivState, force = false, models?: Map<SettlementState, SettlementModel>): boolean {
  const next = spaceEffectsOf(state, civ, models);
  const empty = next.effects.length === 0 && next.upkeep === 0 && !next.upkeepShare && next.income === 0;
  const cur = civ.ext.space;
  if (empty) {
    if (!cur) return false;
    delete civ.ext.space;
    return true;
  }
  if (cur && !force && cur.effects.length === next.effects.length
    && cur.effects.every((e, i) => e.stat === next.effects[i].stat && e.op === next.effects[i].op && near(e.value, next.effects[i].value, 0.02))
    && near(cur.upkeep, next.upkeep, 0.02) && near(cur.upkeepShare ?? 0, next.upkeepShare ?? 0, 0.02) && near(cur.income, next.income, 0.02)) return false;
  if (cur && force && JSON.stringify(cur) === JSON.stringify(next)) return false;
  civ.ext.space = next;
  return true;
}

/* ------------------------------------------------------------------ stages */

const NO_STAGES: Readonly<Record<string, number>> = Object.freeze({});

/**
 * Whether `civ` is the home civilization (Earth; slot p1 in multiplayer). Not read from `state.player`, which a
 * viewer's perspective (sim.viewerState) replaces.
 */
export const isHomeCiv = (state: GameState, civ: CivState): boolean =>
  state.multiplayer ? state.multiplayer.slots[0]?.civId === civ.id : civ.id === state.player.civId;

/**
 * The space stages a civilization has reached, by age: the shared record (`SpaceState.stageAges`) for the home
 * civilization; Phase 8 — another player civilization keeps its own record on its slot. Read-only.
 */
export function stageAgesOf(state: GameState, civ: CivState): Readonly<Record<string, number>> {
  if (!state.multiplayer || isHomeCiv(state, civ)) return state.space.stageAges;
  return state.multiplayer.slots.find((s) => s.civId === civ.id)?.stageAges ?? NO_STAGES;
}

/** The writable record of `stageAgesOf` (created on the slot when needed). */
function stageRecordOf(state: GameState, civ: CivState): Record<string, number> {
  if (!state.multiplayer || isHomeCiv(state, civ)) return state.space.stageAges;
  const slot = state.multiplayer.slots.find((s) => s.civId === civ.id);
  return slot ? (slot.stageAges ??= {}) : state.space.stageAges;
}

export function stageReached(state: GameState, civ: CivState, def: SpaceStageDef): boolean {
  if (stageAgesOf(state, civ)[String(def.stage)] !== undefined) return true;
  if (!def.techIds.every((t) => hasTech(civ, t))) return false;
  // Galactic expansion: a colony founded in another star system (whatever became of it).
  if (def.stage === 10) return state.space.settlements.some((s) => s.civId === civ.id && s.kind === 'colony' && s.bodyId.split(':')[0] !== civ.homeBodyId.split(':')[0]);
  if (!def.missionTypes) return true;
  // The mission experience record is the home civilization's (Phase 8: other player civs count their own missions).
  return (isHomeCiv(state, civ) && def.missionTypes.some((t) => (state.space.experience[t]?.completed ?? 0) > 0))
    || state.space.missions.some((m) => m.civId === civ.id && m.status === 'completed' && def.missionTypes!.includes(m.type));
}

function checkStages(state: GameState, civ: CivState, age: number, out: GameEvent[] | null): void {
  const record = stageRecordOf(state, civ);
  for (const def of SPACE_STAGES) {
    const key = String(def.stage);
    if (record[key] !== undefined || !stageReached(state, civ, def)) continue;
    record[key] = age;
    if (!out) continue;
    const types = spaceData.MISSION_TYPES.filter((t) => t.stage === def.stage).map((t) => t.name);
    const infra = INFRASTRUCTURE_DEFS.filter((d) => findMissionType(d.builtBy)?.stage === def.stage).map((d) => d.name);
    emit(state, out, {
      kind: 'space', severity: 'major', icon: 'rocket', title: `Space age, stage ${def.stage}: ${def.name}`, text: def.description,
      consequences: [...(types.length ? [`New missions: ${types.join(', ')}`] : []), ...(infra.length ? [`New infrastructure: ${infra.join(', ')}`] : [])],
      ref: { civId: civ.id },
    });
  }
}

/* ------------------------------------------------------------------ settlements: founding */

export function foundSettlement(
  state: GameState, civ: CivState, bodyId: BodyId, kind: SettlementKind, origin: SettlementState['origin'], population: number, age: number, name?: string,
): SettlementState {
  const space = state.space;
  const body = getBody(state.seed, bodyId);
  const s: SettlementState = {
    id: space.nextSettlementId++, civId: civ.id, bodyId, kind, name: name ?? `${body.name} ${kind === 'outpost' ? 'Outpost' : 'Colony'}`,
    foundedAge: age, origin, population, selfSufficiency: 0.05, supply: 'normal', status: 'active', endAge: null, incidents: [],
  };
  // Phase 7: a settlement in another star system is governed across the light delay (charter, loyalty, delayed orders).
  if (bodyId.split(':')[0] !== civ.homeBodyId.split(':')[0]) { s.charter = 'directed'; s.loyalty = 0.85; s.pendingOrders = []; s.reports = []; }
  space.settlements.push(s);
  raiseKnowledge(state, bodyId, 3);
  return s;
}

/**
 * The body a settlement technology's outpost is founded on: its own (a Sol body) for a civilization of the Sol system;
 * Phase 8 — for a player civilization of another system the local counterpart: for a moon of the home world, the
 * largest moon of its home world (else the nearest solid planet); for a planet, the nearest other solid planet.
 */
function techOutpostBody(state: GameState, civ: CivState, solBodyId: BodyId): BodyId | null {
  const homeSys = civ.homeBodyId.split(':')[0];
  if (homeSys === solBodyId.split(':')[0]) return solBodyId;
  const sys = getSystem(state.seed, homeSys);
  const home = sys.bodies.find((b) => b.id === civ.homeBodyId);
  if (!home) return null;
  const taken = (id: BodyId) => id === civ.homeBodyId || state.space.settlements.some((s) => s.civId === civ.id && s.bodyId === id && s.origin.techId);
  const solid = (b: (typeof sys.bodies)[number]) => !isGiant(b) && !taken(b.id);
  const wantsMoon = getBody(state.seed, solBodyId).kind === 'moon';
  if (wantsMoon) {
    const moons = sys.bodies.filter((b) => b.parentId === home.id && solid(b)).sort((a, b) => b.radiusKm - a.radiusKm || (a.id < b.id ? -1 : 1));
    if (moons.length) return moons[0].id;
  }
  const a0 = home.orbit.semiMajorAxisKm;
  const planets = sys.bodies.filter((b) => b.kind === 'planet' && solid(b))
    .sort((a, b) => Math.abs(a.orbit.semiMajorAxisKm - a0) - Math.abs(b.orbit.semiMajorAxisKm - a0) || (a.id < b.id ? -1 : 1));
  return planets[0]?.id ?? null;
}

/** Founds the outposts implied by researched settlement technologies (once each; abandoning one is permanent). */
function foundTechOutposts(state: GameState, civ: CivState, age: number, out: GameEvent[] | null): boolean {
  let any = false;
  for (const t of SETTLEMENT_TECHS) {
    if (!hasTech(civ, t.id) || state.space.settlements.some((s) => s.civId === civ.id && s.origin.techId === t.id)) continue;
    const bodyId = techOutpostBody(state, civ, t.settlement!);
    if (!bodyId) continue;
    const s = foundSettlement(state, civ, bodyId, 'outpost', { techId: t.id }, TECH_OUTPOST_POP, age, t.name);
    // The technology's promise includes working the local resources: the body counts as assayed.
    if (state.space.prospected[s.bodyId] === undefined) state.space.prospected[s.bodyId] = age;
    // It makes its own water, air and fuel (the technology's promise): self-sufficiency starts at its target.
    s.selfSufficiency = settlementModel(state, civ, s).selfSufficiencyTarget;
    any = true;
    if (out) {
      const m = settlementModel(state, civ, s);
      emit(state, out, {
        kind: 'space', severity: 'notable', icon: 'home', title: `${s.name} founded`,
        text: `${t.name} puts a permanent crew of ${TECH_OUTPOST_POP} on ${getBody(state.seed, s.bodyId).name}. It needs supplies from home.`,
        consequences: [...effectTexts(m.effects), `Upkeep ${formatMoney(m.upkeep)} per year`, `Efficiency ${Math.round(m.efficiency * 100)} % (suitability with your adaptations)`],
        ref: { civId: civ.id, settlementId: s.id, bodyId: s.bodyId, techId: t.id },
      });
    }
  }
  return any;
}

/* ------------------------------------------------------------------ knowledge, anomalies, life */

export function raiseKnowledge(state: GameState, bodyId: BodyId, level: KnowledgeLevel): { from: KnowledgeLevel; to: KnowledgeLevel } | null {
  const from = knowledgeLevel(state, bodyId);
  const stored = (state.bodies[bodyId]?.knowledge ?? 0) as KnowledgeLevel;
  if (stored < level) { state.bodies[bodyId] = { knowledge: level }; bumpKnowledgeRevision(state); }
  const to = knowledgeLevel(state, bodyId);
  return to > from ? { from, to } : null;
}

const noticeLevelOf = (a: AnomalyDescriptor): number => ANOMALY_DEFS.find((d) => d.kind === a.kind)?.noticeLevel ?? 3;

function anomalyLevel(state: GameState, a: AnomalyDescriptor): number {
  if (a.bodyId) return knowledgeLevel(state, a.bodyId);
  let best = 0;
  for (const b of getSystem(state.seed, a.systemId).bodies) best = Math.max(best, knowledgeLevel(state, b.id));
  return best;
}

function discoverAnomaly(state: GameState, a: AnomalyDescriptor, age: number, missionId: number | null, out: GameEvent[] | null, civId: string): void {
  state.space.anomalies[a.id] = { id: a.id, discoveredAge: age, discoveredBy: missionId === null ? 'observation' : 'mission', missionId, investigatedAge: null, investigatedBy: null };
  if (!out) return;
  const def = ANOMALY_DEFS.find((d) => d.kind === a.kind)!;
  emit(state, out, {
    kind: 'space', severity: 'notable', icon: def.icon, title: `Anomaly: ${a.title}`, text: a.hint,
    consequences: [`Can be investigated by: ${def.investigateBy.map((t) => findMissionType(t)?.name ?? t).join(', ')}`],
    ref: { civId, anomalyId: a.id, systemId: a.systemId, ...(a.bodyId ? { bodyId: a.bodyId } : {}) },
  });
}

/** Observation reach at the last check (per space object): anomalies need a new look only when it grows. */
const REACH = new WeakMap<SpaceState, string>();

/** Other systems: anomalies become visible as observation reaches their notice level. The home system needs visits. */
function noticeByObservation(state: GameState, age: number, out: GameEvent[] | null): void {
  const civId = state.player.civId ?? '';
  const civ = playerOf(state);
  if (civ) {
    const st = civStats(civ);
    const key = `${st.observeDetectLy}|${st.observeSurveyLy}|${st.observeExploreLy}`;
    if (REACH.get(state.space) === key) return;
    REACH.set(state.space, key);
  }
  for (const sysId of NEARBY_SYSTEM_IDS) {
    if (sysId === state.player.homeSystemId) continue;
    for (const a of anomaliesOfSystem(state.seed, sysId)) {
      if (state.space.anomalies[a.id] || anomalyLevel(state, a) < noticeLevelOf(a)) continue;
      discoverAnomaly(state, a, age, null, out, civId);
    }
  }
}

/** In-situ life detection: what lives on the body now (no light delay). Returns the discovery ids made or confirmed. */
function searchLife(state: GameState, bodyId: BodyId, age: number, missionName: string, out: GameEvent[]): number[] {
  const f = fullHistory(state.seed, bodyId);
  const k = bioStageIndex(f, age);
  if (k === 0 || !f.basis) return [];
  const kinds: LifeDiscovery['kind'][] = ['disequilibrium'];
  if (k >= 4 && greensLand(f.basis)) kinds.push('red-edge');
  const ids: number[] = [];
  const civ = state.life.civs[`alien:${bodyId}`] ?? null;
  for (const kind of kinds) {
    const known = state.life.discoveries.find((d) => d.bodyId === bodyId && d.kind === kind);
    if (known) { ids.push(known.id); continue; }
    if (isDiscovered(state, bodyId, kind)) continue;
    const rec: LifeDiscovery = {
      id: state.life.nextDiscoveryId++, category: 'biosignature', kind, bodyId, systemId: bodyId.split(':')[0],
      civId: civ?.id ?? null, speciesId: civ?.speciesId ?? null, age, emittedAge: age, techId: null,
    };
    state.life.discoveries.push(rec);
    ids.push(rec.id);
    const body = getBody(state.seed, bodyId);
    emit(state, out, {
      kind: 'discovery', severity: 'major', icon: kind === 'red-edge' ? 'leaf' : 'flask',
      title: kind === 'red-edge' ? `Living vegetation on ${body.name}` : `Life found on ${body.name}`,
      text: `The ${missionName} found ${k >= 3 ? 'complex organisms' : 'microbes'} on ${body.name} — seen in place, as it is now.`,
      ref: { bodyId, discoveryId: rec.id },
    });
  }
  return ids;
}

/* ------------------------------------------------------------------ missions */

const PHASE_WEIGHT = { launch: 0.4, transit: 0.2, arrival: 0.25, operations: 0.15 } as const;
const CREW_LOSS = { launch: 0.5, transit: 1, arrival: 0.7, operations: 0.3 } as const;
const CAUSES: Record<MissionFailure['phase'], string[]> = {
  launch: ['Upper-stage engine failure', 'Guidance failure during ascent', 'Booster structural failure', 'Fairing failed to separate'],
  transit: ['Lost contact during the cruise', 'Propellant leak in flight', 'Radiation storm damaged the electronics', 'Micrometeoroid impact'],
  arrival: ['Orbit insertion burn failed', 'Crashed during the descent', 'Heat shield failure on entry', 'Landing gear collapsed on rough ground'],
  operations: ['Power system failed', 'Instruments froze', 'Dust and radiation wore the systems out', 'Software fault ended the mission'],
};

function phaseFails(state: GameState, m: MissionState, def: MissionTypeDef, phase: MissionFailure['phase']): boolean {
  const ops = operationsYearsOf(def, m.arriveAge - m.launchAge) > 0;
  const total = PHASE_WEIGHT.launch + PHASE_WEIGHT.transit + PHASE_WEIGHT.arrival + (ops ? PHASE_WEIGHT.operations : 0);
  const p = 1 - m.successChance;
  const pPhase = 1 - Math.pow(1 - p, PHASE_WEIGHT[phase] / total);
  return nextFloat(state.space.rng) < pPhase;
}

function fail(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, phase: MissionFailure['phase'], age: number, out: GameEvent[]): void {
  const rng = state.space.rng;
  const causes = CAUSES[phase];
  const cause = causes[Math.floor(nextFloat(rng) * causes.length) % causes.length];
  const people = m.crew + m.payload.settlers;
  const lost = people > 0 && nextFloat(rng) < CREW_LOSS[phase] ? people : 0;
  // Settlers who survive an abort come home.
  if (!lost && m.payload.settlers > 0) civ.population += m.payload.settlers;
  m.status = 'failed';
  m.endAge = age;
  m.failure = { phase, cause, crewLost: lost };
  emit(state, out, {
    kind: 'space', severity: lost ? 'major' : 'notable', icon: 'disaster', title: `${def.name} to ${nameOf(state, m)} failed`,
    text: `${cause} (${phase}).${lost ? ` ${lost} ${lost === 1 ? 'person was' : 'people were'} lost.` : people > 0 ? ' Everyone on board survived.' : ''}`,
    consequences: [`Its success chance was ${Math.round(m.successChance * 100)} %`, `Cost lost: ${formatMoney(m.costPaid)}`],
    ref: { civId: civ.id, missionId: m.id, systemId: m.target.systemId, ...(m.target.bodyId ? { bodyId: m.target.bodyId } : {}) },
  });
}

export function nameOf(state: GameState, m: MissionState): string {
  const sys = getSystem(state.seed, m.target.systemId);
  return m.target.bodyId ? sys.bodies.find((b) => b.id === m.target.bodyId)?.name ?? m.target.bodyId : sys.name;
}

function emptyOutcome(): MissionOutcome {
  return { knowledge: [], resources: [], lifeDiscoveryIds: [], anomaliesFound: [], anomaliesInvestigated: [], settlementId: null, infrastructureIds: [], contactedCivId: null, text: [] };
}

const missionRef = (civ: CivState, m: MissionState): GameEvent['ref'] =>
  ({ civId: civ.id, missionId: m.id, systemId: m.target.systemId, ...(m.target.bodyId ? { bodyId: m.target.bodyId } : {}) });

/** Launch event: the first launch of a mission type is a major event (the stored missions of that type tell). */
function launched(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, out: GameEvent[]): void {
  const first = (state.space.experience[m.type]?.launched ?? 0) === 0;
  // Phase 7: the first craft sent to another star is a drive flare nearby civilizations may notice.
  if (state.galaxy && state.galaxy.beaconAge === undefined && m.target.systemId !== civ.homeBodyId.split(':')[0]) state.galaxy.beaconAge = m.launchAge;
  countExperience(state.space, m, 'launched');
  const years = m.arriveAge - m.launchAge;
  emit(state, out, {
    kind: 'space', severity: first ? 'major' : 'notable', icon: def.icon,
    title: first ? `First ${def.name.toLowerCase()} launched` : `${def.name} launched toward ${nameOf(state, m)}`,
    text: `${def.name} lifts off toward ${nameOf(state, m)}${years > 0.05 ? `; arrival in ${formatYears(years)}` : ''}.`,
    ...(first ? { consequences: [`Success chance ${Math.round(m.successChance * 100)} %`, `Cost ${formatMoney(m.costPaid)}`] } : {}),
    ref: missionRef(civ, m),
  });
}

/** Arrival event for missions that then operate at the target (the others report on completion). */
function arrivedEvent(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, out: GameEvent[]): void {
  emit(state, out, {
    kind: 'space', severity: 'notable', icon: def.icon, title: `${def.name} arrived at ${nameOf(state, m)}`,
    text: m.outcome!.text.length ? m.outcome!.text.join(' ') : `Operations at ${nameOf(state, m)} begin.`,
    ref: missionRef(civ, m),
  });
}

function formatYears(y: number): string {
  if (y < 1 / 12) return `${Math.max(1, Math.round(y * 365.25))} days`;
  if (y < 2) return `${Math.round(y * 12)} months`;
  return `${Math.round(y)} years`;
}

/** Advances one mission through every phase due by `age`. Returns true when the civ's space effects changed structurally. */
function advanceMission(state: GameState, civ: CivState, m: MissionState, age: number, out: GameEvent[]): boolean {
  const def = findMissionType(m.type);
  if (!def) { m.status = 'failed'; m.endAge = age; m.failure = { phase: 'launch', cause: 'Unknown mission type', crewLost: 0 }; return false; }
  let structural = false;
  for (let guard = 0; guard < 6; guard++) {
    switch (m.status) {
      case 'planned':
        if (age < m.launchAge - EPS) return structural;
        if (phaseFails(state, m, def, 'launch')) { fail(state, civ, m, def, 'launch', m.launchAge, out); return structural; }
        m.status = 'launched';
        launched(state, civ, m, def, out);
        break;
      case 'launched':
        if (age < Math.min(m.arriveAge, m.launchAge + ASCENT_YEARS) - EPS) return structural;
        m.status = 'in-transit';
        break;
      case 'in-transit':
        if (age < m.arriveAge - EPS) return structural;
        if (phaseFails(state, m, def, 'transit')) { fail(state, civ, m, def, 'transit', m.arriveAge, out); return structural; }
        if (phaseFails(state, m, def, 'arrival')) { fail(state, civ, m, def, 'arrival', m.arriveAge, out); return structural; }
        m.status = 'arrived';
        m.outcome = emptyOutcome();
        structural = arrive(state, civ, m, def, m.arriveAge, out) || structural;
        if (operationsYearsOf(def, m.arriveAge - m.launchAge) > 0) arrivedEvent(state, civ, m, def, out);
        break;
      case 'arrived': {
        const ops = operationsYearsOf(def, m.arriveAge - m.launchAge);
        if (age < m.arriveAge + ops - EPS) return structural;
        if (ops > 0 && phaseFails(state, m, def, 'operations')) {
          // The arrival results stand; what operations would have added is lost.
          fail(state, civ, m, def, 'operations', m.arriveAge + ops, out);
          return structural;
        }
        complete(state, civ, m, def, m.arriveAge + ops, out);
        return structural;
      }
      default:
        return structural;
    }
  }
  return structural;
}

/** Bodies the mission examines (a whole system for a system target). */
function bodiesOf(state: GameState, m: MissionState): BodyId[] {
  return m.target.bodyId ? [m.target.bodyId] : getSystem(state.seed, m.target.systemId).bodies.map((b) => b.id);
}

function scanKnowledge(state: GameState, m: MissionState, def: MissionTypeDef): void {
  if (def.knowledgeTo === null) return;
  for (const id of bodiesOf(state, m)) {
    const r = raiseKnowledge(state, id, def.knowledgeTo);
    if (r) m.outcome!.knowledge.push({ bodyId: id, ...r });
  }
  const k = m.outcome!.knowledge;
  if (k.length === 1) m.outcome!.text.push(`${getBody(state.seed, k[0].bodyId).name} is now ${k[0].to === 3 ? 'explored' : 'surveyed'}.`);
  else if (k.length > 1) m.outcome!.text.push(`${k.length} worlds of ${nameOf(state, m)} are now ${def.knowledgeTo === 3 ? 'explored' : 'surveyed'}.`);
}

function prospect(state: GameState, m: MissionState, age: number): void {
  const id = m.target.bodyId;
  if (!id) return;
  const body = getBody(state.seed, id);
  if (isGiant(body)) return;
  const res = (Object.entries(body.resources) as [ResourceKind, number][]).filter(([, v]) => v >= 0.1).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  if (state.space.prospected[id] === undefined) state.space.prospected[id] = age;
  m.outcome!.resources = res;
  m.outcome!.text.push(res.length ? `Assayed on ${body.name}: ${res.map((k) => RESOURCE_NAMES[k].toLowerCase()).join(', ')}.` : `No workable deposits on ${body.name}.`);
}

function scanAnomalies(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, age: number, out: GameEvent[]): void {
  if (def.knowledgeTo === null && !def.investigates) return;
  const deep = m.target.systemId !== civ.homeBodyId.split(':')[0] || (m.target.bodyId !== null && getBody(state.seed, m.target.bodyId).parentId !== civ.homeBodyId && m.target.bodyId !== civ.homeBodyId);
  for (const a of anomaliesOfSystem(state.seed, m.target.systemId)) {
    if (state.space.anomalies[a.id]) continue;
    // A body's anomalies are found by missions to it; system-level ones by any deep mission into the system.
    if (a.bodyId ? !(m.target.bodyId === null || m.target.bodyId === a.bodyId) : !deep) continue;
    if (anomalyLevel(state, a) < noticeLevelOf(a)) continue;
    discoverAnomaly(state, a, age, m.id, out, civ.id);
    m.outcome!.anomaliesFound.push(a.id);
    m.outcome!.text.push(`Found an anomaly: ${a.title}.`);
  }
}

/** The reward of an investigated anomaly (applied once). Returns its sentences. */
export function applyReward(state: GameState, civ: CivState, a: AnomalyDescriptor, out: GameEvent[]): string[] {
  const r = a.reward;
  const text: string[] = [];
  if (r.tech) {
    const tech = findTech(r.tech.techId);
    if (tech && !hasTech(civ, tech.id)) {
      const have = civ.research.progress[tech.id] ?? 0;
      civ.research.progress[tech.id] = Math.min(tech.cost * 0.99, have + r.tech.share * tech.cost);
      text.push(`${Math.round(r.tech.share * 100)} % of ${tech.name} learned from it.`);
    } else {
      const next = TECHS.find((t) => !hasTech(civ, t.id) && isAvailable(civ, t));
      const points = r.tech.share * (next?.cost ?? 0);
      if (points > 0) {
        stepResearch(state, civ, points, out);
        text.push(`Research worth ${Math.round(r.tech.share * 100)} % of ${next!.name} gained (${tech?.name ?? 'its subject'} is already known).`);
      }
    }
  }
  if (r.research) { stepResearch(state, civ, r.research, out); text.push(`${formatNumber(r.research, 'long')} research points gained.`); }
  if (r.treasury) { civ.treasury += r.treasury; text.push(`${formatMoney(r.treasury)} added to the treasury.`); }
  for (const k of r.knowledge ?? []) {
    raiseKnowledge(state, k.bodyId, k.level);
    text.push(`${getBody(state.seed, k.bodyId).name} is now ${k.level === 3 ? 'explored' : k.level === 2 ? 'surveyed' : 'detected'}.`);
  }
  if (r.deposit) text.push(`A deposit of ${RESOURCE_NAMES[r.deposit.resource].toLowerCase()} (richness ${Math.round(r.deposit.richness * 100)} %) for settlements on ${a.bodyId ? getBody(state.seed, a.bodyId).name : 'it'}.`);
  return text;
}

export function rewardTexts(state: GameState, a: AnomalyDescriptor): string[] {
  const r = a.reward;
  const t: string[] = [];
  if (r.tech) t.push(`Progress on ${findTech(r.tech.techId)?.name ?? r.tech.techId}: ${Math.round(r.tech.share * 100)} % of its cost`);
  if (r.research) t.push(`${formatNumber(r.research, 'long')} research points`);
  if (r.treasury) t.push(`${formatMoney(r.treasury)} for the treasury`);
  for (const k of r.knowledge ?? []) t.push(`${getBody(state.seed, k.bodyId).name} explored`);
  if (r.deposit) t.push(`Deposit: ${RESOURCE_NAMES[r.deposit.resource].toLowerCase()}, richness ${Math.round(r.deposit.richness * 100)} %`);
  return t;
}

function investigate(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, age: number, out: GameEvent[]): void {
  for (const id of investigableAt(state, def, m.target)) {
    const a = anomaliesOfSystem(state.seed, m.target.systemId).find((x) => x.id === id)!;
    const st = state.space.anomalies[id];
    st.investigatedAge = age;
    st.investigatedBy = m.id;
    const text = applyReward(state, civ, a, out);
    m.outcome!.anomaliesInvestigated.push(id);
    m.outcome!.text.push(`Investigated ${a.title}.`, ...text);
    emit(state, out, {
      kind: 'space', severity: 'major', icon: ANOMALY_DEFS.find((d) => d.kind === a.kind)?.icon ?? 'eye', title: `Anomaly explained: ${a.title}`,
      text: a.explanation, consequences: text,
      ref: { civId: civ.id, anomalyId: id, missionId: m.id, systemId: a.systemId, ...(a.bodyId ? { bodyId: a.bodyId } : {}) },
    });
  }
}

/** First contact: a probe reaches a living civilization's world (present state; see AlienCivView.contact). */
function contact(state: GameState, civ: CivState, m: MissionState, age: number, out: GameEvent[]): void {
  for (const alien of Object.values(state.life.civs)) {
    if (alien.systemId !== m.target.systemId || state.space.contacted[alien.id]) continue;
    if (alien.population <= 0 || alien.stage === 'extinct' || alien.stage === 'abandoned') continue;
    if (m.target.bodyId && alien.homeBodyId !== m.target.bodyId && !alien.settledBodyIds.includes(m.target.bodyId)) continue;
    state.space.contacted[alien.id] = { age, missionId: m.id };
    if (!state.life.discoveries.some((d) => d.civId === alien.id)) {
      state.life.discoveries.push({
        id: state.life.nextDiscoveryId++, category: 'technosignature', kind: 'settlements', bodyId: alien.homeBodyId, systemId: alien.systemId,
        civId: alien.id, speciesId: alien.speciesId, age, emittedAge: age, techId: null,
      });
    }
    for (const b of [alien.homeBodyId, ...alien.settledBodyIds]) raiseKnowledge(state, b, 3);
    m.outcome!.contactedCivId = alien.id;
    const body = getBody(state.seed, alien.homeBodyId);
    // Contact may already exist: in person (a frontier met our colonists) — then the probe is not a first contact — or
    // at a distance (their messages, signals): then the probe is the first contact in person.
    const met = state.galaxy?.relations[alien.id];
    const inPerson = met?.via === 'border';
    const since = met ? ` (${formatCalendar(met.since)})` : '';
    m.outcome!.text.push(inPerson ? `Probe on station at ${body.name}: the civilization seen as it is now.` : `First contact${met ? ' in person' : ''} with the ${body.name} civilization.`);
    emit(state, out, {
      kind: 'space', severity: 'major', icon: 'diplomacy',
      title: inPerson ? `Our probe reaches the ${body.name} civilization` : met ? `First contact in person: the ${body.name} civilization` : `First contact: the ${body.name} civilization`,
      text: inPerson
        ? `Our probe has reached ${body.name}. Our colonists met them at the frontier${since}; now we also see their home world as it is, not as its old light showed it: ${formatNumber(alien.population, 'short')} individuals, ${alien.stage}.`
        : met
          ? `Our probe has reached ${body.name}. Until now we knew them only by their messages${since}; for the first time we see them as they are now: ${formatNumber(alien.population, 'short')} individuals, ${alien.stage}.`
          : `Our probe has reached ${body.name}. For the first time we see another civilization as it is now, not as its old light showed it: ${formatNumber(alien.population, 'short')} individuals, ${alien.stage}.`,
      consequences: ['Everything about the species and its civilization is now known', 'Its present state is reported while the probe stays on station'],
      ref: { civId: civ.id, missionId: m.id, alienCivId: alien.id, speciesId: alien.speciesId, bodyId: alien.homeBodyId, systemId: alien.systemId },
    });
  }
}

function settle(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, age: number, out: GameEvent[]): void {
  const bodyId = m.target.bodyId;
  if (!bodyId || !def.founds) return;
  const there = settlementOn(state, civ.id, bodyId);
  let s: SettlementState;
  // A settlement technology whose outpost was lost or abandoned: an outpost ship that lands on its body restores it.
  const tech = SETTLEMENT_TECHS.find((t) => t.settlement === bodyId && hasTech(civ, t.id)
    && !state.space.settlements.some((x) => x.civId === civ.id && x.status === 'active' && x.origin.techId === t.id));
  if (there) {
    s = there;
    s.population += m.payload.settlers;
    if (tech && !s.origin.techId) { s.origin = { techId: tech.id, missionId: m.id }; m.outcome!.text.push(`${s.name} works as ${tech.name} again.`); }
    if (def.founds === 'colony' && s.kind === 'outpost') {
      s.kind = 'colony';
      s.name = `${getBody(state.seed, bodyId).name} Colony`;
      m.outcome!.text.push(`${s.name}: the outpost becomes a colony.`);
    } else m.outcome!.text.push(`${m.payload.settlers} settlers join ${s.name}.`);
  } else {
    const origin: SettlementState['origin'] = tech ? { techId: tech.id, missionId: m.id } : { missionId: m.id };
    s = foundSettlement(state, civ, bodyId, def.founds, origin, m.payload.settlers, age, tech && def.founds === 'outpost' ? tech.name : undefined);
    m.outcome!.text.push(`${s.name} founded with ${m.payload.settlers} people.`);
    if (tech) m.outcome!.text.push(`It restores what ${tech.name} provides.`);
  }
  m.outcome!.settlementId = s.id;
  const model = settlementModel(state, civ, s);
  const back = sendHomeExcess(state, civ, s, model.capacity, age, null, '');
  if (back > 0) m.outcome!.text.push(`${s.name} has room for ${Math.round(model.capacity).toLocaleString('en-US')} people: ${back.toLocaleString('en-US')} settlers fly home.`);
  emit(state, out, {
    kind: 'space', severity: 'major', icon: 'home', title: there ? `${s.name} reinforced` : `${s.name} founded`,
    text: `${m.payload.settlers.toLocaleString('en-US')} people land on ${getBody(state.seed, bodyId).name}. They will live in ${model.habitat.replace('-', ' ')}.`,
    consequences: [`Capacity ${Math.round(model.capacity).toLocaleString('en-US')} people`, `Upkeep ${formatMoney(model.upkeep)} per year`, `Efficiency ${Math.round(model.efficiency * 100)} %`],
    ref: { civId: civ.id, missionId: m.id, settlementId: s.id, bodyId },
  });
}

function deploy(state: GameState, civ: CivState, m: MissionState, age: number): boolean {
  const id = m.payload.infrastructure;
  const def = id ? findInfrastructure(id) : undefined;
  if (!def) return false;
  const u = {
    id: state.space.nextInfrastructureId++, defId: def.id, civId: civ.id, bodyId: civ.homeBodyId, builtAge: age, missionId: m.id,
    retiresAge: def.lifetimeYears === null ? null : age + def.lifetimeYears,
  };
  state.space.infrastructure.push(u);
  m.outcome!.infrastructureIds.push(u.id);
  m.outcome!.text.push(`${def.name} in service: ${effectTexts(def.effects).join(', ')}.`);
  return true;
}

function arrive(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, age: number, out: GameEvent[]): boolean {
  // Phase 7: a visit to another star system (its galaxy record: explored once a mission has been there).
  if (state.galaxy && m.target.systemId !== civ.homeBodyId.split(':')[0]) recordVisit(state, m.target.systemId, def.knowledgeTo === 3 || def.founds ? 3 : 2, age);
  if (def.id !== 'sample-return') {
    scanKnowledge(state, m, def);
    if (def.prospects) prospect(state, m, age);
    if (def.prospects || def.id === 'probe-lander' || def.id === 'interstellar-probe') {
      for (const b of bodiesOf(state, m)) {
        if (isGiant(getBody(state.seed, b)) && def.id !== 'interstellar-probe') continue;
        m.outcome!.lifeDiscoveryIds.push(...searchLife(state, b, age, def.name.toLowerCase(), out));
      }
    }
  }
  scanAnomalies(state, civ, m, def, age, out);
  if (def.contacts) contact(state, civ, m, age, out);
  settle(state, civ, m, def, age, out);
  const structural = deploy(state, civ, m, age) || !!def.founds;
  return structural;
}

function complete(state: GameState, civ: CivState, m: MissionState, def: MissionTypeDef, age: number, out: GameEvent[]): void {
  if (def.id === 'sample-return') {
    scanKnowledge(state, m, def);
    prospect(state, m, age);
    if (m.target.bodyId) m.outcome!.lifeDiscoveryIds.push(...searchLife(state, m.target.bodyId, age, 'sample-return mission', out));
  }
  if (def.id === 'sounding-rocket') {
    const points = civ.derived.researchRate * 0.02;
    if (points > 0) { stepResearch(state, civ, points, out); m.outcome!.text.push(`Upper-atmosphere data: research worth a week of the whole civilization's output.`); }
    m.outcome!.text.push('Engineers learn from the flight: later missions are safer.');
  }
  investigate(state, civ, m, def, age, out);
  m.status = 'completed';
  countExperience(state.space, m, 'completed');
  m.endAge = age;
  if (!m.outcome!.text.length) m.outcome!.text.push('Mission accomplished.');
  emit(state, out, {
    kind: 'space', severity: 'notable', icon: def.icon,
    title: `${def.name} to ${nameOf(state, m)} completed`, text: m.outcome!.text.join(' '),
    ref: { civId: civ.id, missionId: m.id, systemId: m.target.systemId, ...(m.target.bodyId ? { bodyId: m.target.bodyId } : {}) },
  });
  checkStages(state, civ, age, out);
}

/** Anomaly reward technologies (exported for tests). */
export const ANOMALY_REWARD_TECHS: Readonly<Record<string, readonly TechId[]>> = REWARD_TECHS;
