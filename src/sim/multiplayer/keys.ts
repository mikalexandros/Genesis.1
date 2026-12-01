/** Phase 8: key helpers (no imports, so every multiplayer module can use them). */
import type { CivId } from '../types';

/** Key of `MultiplayerState.relations`: the two civ ids sorted, joined by '|'. */
export function playerPairKey(a: CivId, b: CivId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
