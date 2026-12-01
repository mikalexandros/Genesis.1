/**
 * Phase 8: views from a player's perspective. Existing views read `state.player`; `viewerState` returns the same state
 * with `player` replaced by the viewer's slot (home system / body), so they answer for any player civilization.
 * Every other property reads AND writes through to the real state (it is a Proxy), so it never goes stale. Cached per
 * (state, civ) so that identity-keyed caches keep working. Never serialize or hash the result.
 */
import type { CivId, GameState } from '../types';

const cache = new WeakMap<GameState, Map<CivId, GameState>>();

export function viewerState(state: GameState, civId: CivId): GameState {
  if (state.player.civId === civId) return state;
  const civ = state.civs[civId];
  if (!civ) return state;
  let byCiv = cache.get(state);
  if (!byCiv) cache.set(state, (byCiv = new Map()));
  let view = byCiv.get(civId);
  if (!view) {
    const slot = state.multiplayer?.slots.find((s) => s.civId === civId);
    const player: GameState['player'] = {
      civId, homeSystemId: slot?.homeSystemId ?? state.player.homeSystemId, homeBodyId: slot?.homeBodyId ?? civ.homeBodyId,
    };
    view = new Proxy(state, { get: (t, k) => (k === 'player' ? player : Reflect.get(t, k)) });
    byCiv.set(civId, view);
  }
  return view;
}
