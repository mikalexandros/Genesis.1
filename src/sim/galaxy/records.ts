/**
 * Per-system records of the galaxy (GalaxyState.systems): knowledge reached by direct means (missions, contact,
 * exchanged star maps), visits, and when a system became accessible. Only systems the player changed are stored.
 */
import type { GalaxyKnowledge, GalaxySystemRecord, GameState, SystemId, Years } from '../types';

export function recordOf(state: GameState, id: SystemId): GalaxySystemRecord {
  let r = state.galaxy.systems[id];
  if (!r) {
    r = { knowledge: 0, visits: 0, firstVisitAge: null, accessibleAge: null };
    state.galaxy.systems[id] = r;
  }
  return r;
}

/** Raises a system's direct knowledge; true when it rose. */
export function recordKnowledge(state: GameState, id: SystemId, level: GalaxyKnowledge, _age: Years): boolean {
  const r = recordOf(state, id);
  if (r.knowledge >= level) return false;
  r.knowledge = level;
  return true;
}

/** A player mission arrived in a system (any type). */
export function recordVisit(state: GameState, id: SystemId, level: GalaxyKnowledge, age: Years): void {
  const r = recordOf(state, id);
  r.visits++;
  if (r.firstVisitAge === null) r.firstVisitAge = age;
  if (r.knowledge < level) r.knowledge = level;
}
