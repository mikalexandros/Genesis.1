/**
 * Phase 7 galaxy state: creation and stepping on the fixed grid `GalaxyState.nextTickAge` (GALAXY_TICK_YEARS) with its own
 * stream `GalaxyState.rng`, so results do not depend on how `advance` is sliced. One tick:
 *
 *   1. accessibility   systems within the drive tier's range of a base become accessible (one event per batch)
 *   2. contact         relations open on probe contact, when an alien frontier reaches a player colony ('border'), and
 *                      when a civilization's own first message arrives (it noticed our first interstellar launch)
 *   3. diplomacy       every relation: relaxations, deliveries, replies, initiatives (diplomacy.ts), border incidents
 *   4. expansion       alien territories settle the systems due (territory.ts); collapses; frontiers meeting
 *   5. colonies        remote colonies: orders, loyalty, reports, independence (colonies.ts)
 *   6. events          natural large-scale events, state-driven ones, announcements when their light arrives (events.ts)
 *   7. effects         CivExt.galaxy = treaties in force + active events (a discrete change of the modifiers)
 *
 * Cheap by construction: with no relations, colonies or due expansions a tick is a handful of comparisons and one draw.
 */
import * as rngLib from '../../core/rng';
import type { AlienCivState, CivState, EffectDef, GalaxyState, GameEvent, GameState, SystemId, Years } from '../types';
import * as galaxyData from '../data/galaxy';
import { emit } from '../systems/events';
import { getSystem } from '../universe';
import { civDiscovered } from '../life/detect';
import { galaxyIds, offsetOf, systemName, systemsWithin } from './catalog';
import { driveTierOf, playerBases } from './drive';
import { recordOf } from './records';
import * as commonLib from './common';
import * as diplomacyLib from './diplomacy';
import * as territoryLib from './territory';
import * as coloniesLib from './colonies';
import * as eventsLib from './events';

// Bindings read once at load (step path; see advance.ts): under the test runner every access to an imported name is a getter call.
const { seedRng } = rngLib;
const { alienDistance, deliberationYears, fmtLy, isAlive, playerOf, techLeadOf, temperamentOf, baselineAttitude } = commonLib;
const { createRelation, firstContactMessage, stepRelation } = diplomacyLib;
const { advanceTerritory, borderIncident, borderPressure, designation, expanding, newTerritory, playerColonySystems } = territoryLib;
const { stepColonies } = coloniesLib;
const { activeEventEffects, announceDue, checkCollapses, checkContacts, checkEmergence, drawNatural } = eventsLib;
const { GALAXY_TICK_YEARS, findTreaty } = galaxyData;
const EPS = 1e-7;

export function emptyGalaxy(startAge: number): GalaxyState {
  return { systems: {}, relations: {}, nextMessageId: 1, territories: {}, events: [], nextEventId: 1, nextTickAge: startAge, rng: [1, 2, 3, 4] };
}

/** Galaxy state of a new game (or of a v5 save on load) at `state.age`: territories as of now, systems already in range. */
export function createGalaxy(state: GameState): GalaxyState {
  const g = emptyGalaxy(state.age);
  g.rng = seedRng(`${state.seed}|galaxy|${state.scenarioId}`);
  const prev = state.galaxy;
  state.galaxy = g;
  for (const id of Object.keys(state.life.civs).sort()) {
    const c = state.life.civs[id];
    if (expanding(c)) g.territories[id] = newTerritory(state, c, state.age);
  }
  // Frontiers that met before the game began are history, not news.
  checkContacts(state, state.age, true);
  const civ = playerOf(state);
  // Colonies in other systems from before Phase 7 (a v5 save) are governed across the delay from now on.
  for (const s of state.space?.settlements ?? []) {
    if (s.charter !== undefined || s.status !== 'active' || s.bodyId.split(':')[0] === state.player.homeSystemId) continue;
    s.charter = 'directed'; s.loyalty = 0.85; s.pendingOrders = []; s.reports = [];
  }
  if (civ) {
    updateAccess(state, civ, state.age, null);
    // A probe already in contact (a v5 save) opens diplomacy.
    for (const id of Object.keys(state.space?.contacted ?? {}).sort()) {
      const c = state.life.civs[id];
      if (c && isAlive(c)) createRelation(state, c, 'probe', state.space.contacted[id].age);
    }
    updateGalaxyEffects(state, civ);
  }
  if (prev === undefined) delete (state as { galaxy?: GalaxyState }).galaxy;
  else state.galaxy = prev;
  return g;
}

/** Steps the galaxy up to state.age; returns true when the player's modifiers changed (a discrete change). */
export function stepGalaxy(state: GameState, out: GameEvent[]): boolean {
  const g = state.galaxy;
  if (state.age < g.nextTickAge - EPS) return false;
  const civ = playerOf(state);
  let changed = false;
  while (g.nextTickAge <= state.age + EPS) {
    const age = g.nextTickAge;
    changed = tick(state, civ, age, GALAXY_TICK_YEARS, out) || changed;
    g.nextTickAge = age + GALAXY_TICK_YEARS;
  }
  return changed;
}

/** Bases + tier last used for accessibility (per galaxy object; a fresh load simply re-checks once — idempotent). */
const ACCESS_SEEN = new WeakMap<GalaxyState, string>();

function tick(state: GameState, civ: CivState | null, age: Years, dt: number, out: GameEvent[]): boolean {
  const g = state.galaxy;
  let changed = false;
  // Whether the player has a colony in another system (orders, loyalty, border contact); settlements are few.
  let remote = false;
  for (const s of state.space.settlements) if (s.status === 'active' && s.charter !== undefined) { remote = true; break; }
  if (civ) {
    // 1. Accessibility (only when the tier or the bases change).
    updateAccess(state, civ, age, out);
    // 2. Contact.
    let contacts = remote || g.beaconAge !== undefined;
    if (!contacts) for (const id in state.space.contacted) if (!g.relations[id]) { contacts = true; break; }
    if (contacts) openContacts(state, civ, age, out, remote);
    // 3. Diplomacy.
    for (const id in g.relations) {
      const c = state.life.civs[id];
      if (!c) continue;
      if (stepRelation(state, civ, c, g.relations[id], age, dt, out)) changed = true;
      if (remote && borderIncident(state, civ, c, age, dt, out)) changed = true;
    }
  }
  // 4. Expansion, collapses, frontiers meeting.
  let territoryChanged = false;
  for (const id in g.territories) {
    const t = g.territories[id];
    if (age < t.nextExpansionAge - EPS) continue;
    const c = state.life.civs[id];
    if (c && advanceTerritory(state, c, t, age, civ ? out : null).length) territoryChanged = true;
  }
  const k = Math.round((age - state.startAge) / GALAXY_TICK_YEARS);
  // A civilization that has just become spacefaring starts its frontier (checked every tenth tick).
  if (k % 10 === 0) {
    for (const id in state.life.civs) {
      const c = state.life.civs[id];
      if (!g.territories[id] && expanding(c)) { g.territories[id] = newTerritory(state, c, age); territoryChanged = true; }
    }
  }
  checkCollapses(state, age);
  if (territoryChanged) checkContacts(state, age);
  // 5. Remote colonies.
  if (civ && remote && stepColonies(state, civ, age, dt, out)) changed = true;
  // Phase 8: the remote colonies of the other player civilizations.
  if (remote && state.multiplayer) {
    for (const slot of state.multiplayer.slots) {
      const other = slot.civId && slot.civId !== civ?.id ? state.civs[slot.civId] : undefined;
      if (other && stepColonies(state, other, age, dt, out)) changed = true;
    }
  }
  // 6. Large-scale events.
  if (civ && drawNatural(state, civ, age, dt, out)) changed = true;
  if (civ && k % 2 === 0) checkEmergence(state, age);
  let pending = false;
  for (const e of g.events) if (!e.applied) { pending = true; break; }
  if (pending && announceDue(state, civ, age, out)) changed = true;
  // 7. Effects (events also end on the grid).
  if (civ && updateGalaxyEffects(state, civ, age)) changed = true;
  return changed;
}

/* ------------------------------------------------------------------ accessibility */

/** Cheap change marker of what accessibility depends on (technologies, settlements). */
const ACCESS_MARK = new WeakMap<GalaxyState, number>();

function updateAccess(state: GameState, civ: CivState, age: Years, out: GameEvent[] | null): void {
  let mark = civ.research.completed.length * 1e6 + state.space.settlements.length * 1e3;
  for (const s of state.space.settlements) if (s.status === 'active' && s.kind === 'colony') mark += 1;
  if (ACCESS_MARK.get(state.galaxy) === mark) return;
  ACCESS_MARK.set(state.galaxy, mark);
  const tier = driveTierOf(civ);
  const bases = tier.rangeLy > 0 ? playerBases(state, civ.id) : [];
  const key = `${tier.id}|${bases.join(',')}`;
  if (ACCESS_SEEN.get(state.galaxy) === key) return;
  ACCESS_SEEN.set(state.galaxy, key);
  if (!bases.length) return;
  const ids = galaxyIds(state.seed);
  const added: SystemId[] = [];
  for (const b of bases) {
    const center = offsetOf(state.seed, b);
    if (!center) continue;
    for (const { index } of systemsWithin(state.seed, center, tier.rangeLy)) {
      const id = ids[index];
      if (id === state.player.homeSystemId) continue;
      const r = state.galaxy.systems[id];
      if (r && r.accessibleAge !== null) continue;
      recordOf(state, id).accessibleAge = age;
      added.push(id);
    }
  }
  if (!out || !added.length) return;
  const names = added.slice(0, 4).map((id) => systemName(state.seed, id));
  emit(state, out, {
    kind: 'galaxy', severity: 'major', icon: 'galaxy',
    title: added.length === 1 ? `${names[0]} becomes accessible` : `${added.length} star systems become accessible`,
    text: `With the ${tier.name.toLowerCase()} (${Math.round(tier.speedC * 100)} % of light speed) ships can be sent up to ${fmtLy(tier.rangeLy)} from ${bases.length === 1 ? 'home' : `our ${bases.length} bases`}.`,
    consequences: [`Now within reach: ${names.join(', ')}${added.length > names.length ? ` and ${added.length - names.length} more` : ''}`, 'Survey and colony ships can be sent there'],
    ref: { civId: civ.id, systemId: added[0] },
  });
}

/* ------------------------------------------------------------------ contact */

/** Radius within which civilizations may notice the drive flare of our first interstellar launch, ly. */
export const NOTICE_LY = 80;

/** When a civilization's own first message reaches us (null: it will not write first). */
export function theirFirstMessageAge(state: GameState, c: AlienCivState): Years | null {
  const b = state.galaxy.beaconAge;
  if (b === undefined || !isAlive(c) || c.stage === 'intelligent' || c.stage === 'early-civ' || c.stage === 'industrial') return null;
  const d = alienDistance(state, c);
  if (d > NOTICE_LY) return null;
  const t = temperamentOf(state, c);
  if (t.curiosity < 0.35 || baselineAttitude(t, techLeadOf(state, c)) < -0.2) return null;
  return b + 2 * d + 5 + 10 * deliberationYears(t);
}

function openContacts(state: GameState, civ: CivState, age: Years, out: GameEvent[], remote: boolean): void {
  const g = state.galaxy;
  // Probe contact (Phase 6 'contacted').
  for (const id in state.space.contacted) {
    if (g.relations[id]) continue;
    const c = state.life.civs[id];
    if (c && isAlive(c)) createRelation(state, c, 'probe', age);
  }
  // Their initiative, once our first interstellar launch has been noticed.
  if (g.beaconAge !== undefined) {
    for (const id in state.life.civs) {
      if (g.relations[id]) continue;
      const c = state.life.civs[id];
      const at = theirFirstMessageAge(state, c);
      if (at === null || at > age + EPS) continue;
      const rel = createRelation(state, c, 'their-initiative', age);
      const m = firstContactMessage(state, c, at - alienDistance(state, c));
      rel.messages.push(m);
      if (!civDiscovered(state, c.id)) {
        state.life.discoveries.push({
          id: state.life.nextDiscoveryId++, category: 'technosignature', kind: 'beacon', bodyId: c.homeBodyId, systemId: c.systemId,
          civId: c.id, speciesId: c.speciesId, age, emittedAge: m.sentAge, techId: null,
        });
      }
      emit(state, out, {
        kind: 'galaxy', severity: 'major', icon: 'diplomacy', title: `The ${designation(state, c)} contacts us`,
        text: `${m.text} It left ${getSystem(state.seed, c.systemId).name} ${Math.round(age - m.sentAge)} years ago.`,
        consequences: ['Diplomatic contact is open: messages, treaties and exchanges are possible', techLeadOf(state, c) > 1 ? 'They are far more advanced than we are' : 'Their level is close to ours'],
        ref: { alienCivId: c.id, messageId: m.id, systemId: c.systemId, speciesId: c.speciesId },
      });
    }
  }
  // An alien frontier reaches one of our colonies.
  if (!remote) return;
  const colonies = playerColonySystems(state);
  if (!colonies.size) return;
  for (const id in g.territories) {
    if (g.relations[id]) continue;
    const c = state.life.civs[id];
    if (!c || !isAlive(c)) continue;
    const { pressure, systemId } = borderPressure(state, c, colonies);
    if (pressure <= 0) continue;
    createRelation(state, c, 'border', age);
    const s = colonies.get(systemId!)?.[0];
    emit(state, out, {
      kind: 'galaxy', severity: 'major', icon: 'diplomacy', title: `Our colonists meet the ${designation(state, c)}`,
      text: `The frontier of the ${designation(state, c)} reaches ${s?.name ?? 'one of our colonies'}. Contact is made at the border, not by choice.`,
      consequences: ['Diplomatic contact is open', `Border tension starts high; treaties lower it`],
      ref: { alienCivId: c.id, systemId: systemId!, ...(s ? { settlementId: s.id } : {}) },
    });
  }
}

/* ------------------------------------------------------------------ effects */

function hasTreaties(state: GameState): boolean {
  for (const id in state.galaxy.relations) if (state.galaxy.relations[id].treaties.length) return true;
  return false;
}

/** Treaties in force + active large-scale events, merged per (stat, op). */
export function galaxyEffectsOf(state: GameState, age = state.age): EffectDef[] {
  const list: EffectDef[] = [];
  for (const id in state.galaxy.relations) for (const t of state.galaxy.relations[id].treaties) list.push(...(findTreaty(t.id)?.effects ?? []));
  for (const e of activeEventEffects(state, age)) list.push(e as EffectDef);
  const out: EffectDef[] = [];
  for (const e of list) {
    const m = out.find((x) => x.stat === e.stat && x.op === e.op);
    if (!m) out.push({ stat: e.stat, op: e.op, value: e.value });
    else m.value = e.op === 'add' ? m.value + e.value : (1 + m.value) * (1 + e.value) - 1;
  }
  return out.filter((e) => Math.abs(e.value) > 1e-9);
}

/** Writes CivExt.galaxy when it changed. Returns whether it was replaced. */
export function updateGalaxyEffects(state: GameState, civ: CivState, age: Years = state.age): boolean {
  // Fast path: no treaty and no event with lasting effects (the usual case).
  if (!civ.ext.galaxy && !state.galaxy.events.some((e) => e.effectUntil !== null) && !hasTreaties(state)) return false;
  const next = galaxyEffectsOf(state, age);
  const cur = civ.ext.galaxy;
  if (!next.length) {
    if (!cur) return false;
    delete civ.ext.galaxy;
    return true;
  }
  if (cur && cur.length === next.length && cur.every((e, i) => e.stat === next[i].stat && e.op === next[i].op && Math.abs(e.value - next[i].value) < 1e-12)) return false;
  civ.ext.galaxy = next;
  return true;
}
