/** Event log: emission and bounding. */
import type { GameEvent, GameState } from '../types';
import * as balanceData from '../data/balance';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { LOG_MAX_MINOR } = balanceData;

export type EventInit = Omit<GameEvent, 'id' | 'age'>;

export function emit(state: GameState, out: GameEvent[], init: EventInit): GameEvent {
  const event: GameEvent = { id: state.nextEventId++, age: state.age, ...init };
  if (event.consequences && event.consequences.length === 0) delete event.consequences;
  state.log.push(event);
  out.push(event);
  return event;
}

/** Keep every major event plus the most recent LOG_MAX_MINOR others. */
export function boundLog(state: GameState): void {
  const log = state.log;
  let minor = 0;
  for (const e of log) if (e.severity !== 'major') minor++;
  // Trim in batches so the array is not rebuilt on every event.
  if (minor <= LOG_MAX_MINOR + 50) return;
  let drop = minor - LOG_MAX_MINOR;
  state.log = log.filter((e) => e.severity === 'major' || drop-- <= 0);
}
