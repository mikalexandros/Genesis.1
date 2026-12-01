/** Command 'life.observe': point the targeted search programme at one nearby system (or stop it). */
import type { CivState, CommandResult, GameState, SystemId, TechId } from '../types';
import { findTech } from '../data/techs';
import { LIFE_TARGET_REACH } from '../data/life';
import { isCompleted } from '../systems/research';
import { NEARBY_SYSTEM_IDS } from '../universe';

/** Technology that makes a targeted search programme possible. */
export const PROGRAMME_TECH: TechId = 'seti';

export function applyLifeObserve(state: GameState, civ: CivState, systemId: SystemId | null): CommandResult {
  if (civ.id !== state.player.civId) return { ok: false, error: 'Only the player civilization runs a search programme.' };
  if (!isCompleted(civ, PROGRAMME_TECH)) return { ok: false, error: `A targeted search needs ${findTech(PROGRAMME_TECH)?.name ?? PROGRAMME_TECH}.` };
  if (systemId === null) {
    state.life.programme = null;
    return { ok: true };
  }
  if (systemId === state.player.homeSystemId || !NEARBY_SYSTEM_IDS.includes(systemId)) return { ok: false, error: `"${systemId}" is not a nearby star system.` };
  if (state.life.programme?.systemId === systemId) return { ok: true };
  state.life.programme = { systemId, since: state.age };
  return { ok: true };
}

/** One sentence for the UI about what the programme does. */
export const PROGRAMME_EFFECT = `Technosignature reach toward the target ×${LIFE_TARGET_REACH}; radio signals from it are decoded over the years.`;
