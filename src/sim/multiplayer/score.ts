/**
 * Phase 8: score of a player civilization (from sim stats only), its space stage and the catch-up bonus.
 * Shared by the step (catch-up effects, victory) and the views (leaderboard). Cheap: read at ~1 Hz by the UI.
 */
import type { CivId, CivState, GameState, MultiplayerScoreBreakdown, PlayerSlotState } from '../types';
import { stageAgesOf } from '../space/model';

/** Highest space stage a civilization has reached (0 = none). */
export function spaceStageOf(state: GameState, civ: CivState): number {
  let best = 0;
  for (const k in stageAgesOf(state, civ)) best = Math.max(best, Number(k) || 0);
  return best;
}

/** Active colonies / outposts of a civilization outside its home system. */
export function interstellarColonies(state: GameState, civ: CivState): number {
  const home = civ.homeBodyId.split(':')[0];
  let n = 0;
  for (const s of state.space.settlements) if (s.civId === civ.id && s.status === 'active' && s.kind === 'colony' && s.bodyId.split(':')[0] !== home) n++;
  return n;
}

const ZERO: MultiplayerScoreBreakdown = { population: 0, economy: 0, science: 0, space: 0, energy: 0, colonies: 0, total: 0 };

/**
 * Points: population 10·log10(1+P); economy 10·log10(1+GDP); science 1 per technology; space 5 per space stage;
 * energy 10 per Kardashev level; colonies 5 per active settlement (outposts 2).
 */
export function scoreOf(state: GameState, civId: CivId): MultiplayerScoreBreakdown {
  const civ = state.civs[civId];
  if (!civ) return { ...ZERO };
  const population = 10 * Math.log10(1 + Math.max(0, civ.population));
  const economy = 10 * Math.log10(1 + Math.max(0, civ.derived.gdp));
  const science = civ.research.completed.length;
  const space = 5 * spaceStageOf(state, civ);
  const energy = 10 * Math.max(0, civ.derived.kardashev);
  let colonies = 0;
  for (const s of state.space.settlements) if (s.civId === civId && s.status === 'active') colonies += s.kind === 'colony' ? 5 : 2;
  const total = population + economy + science + space + energy + colonies;
  return { population, economy, science, space, energy, colonies, total };
}

/** Founded slots whose civilization exists (slot order). */
export function foundedSlots(state: GameState): PlayerSlotState[] {
  return state.multiplayer?.slots.filter((s) => s.civId !== null && !!state.civs[s.civId]) ?? [];
}

/**
 * Catch-up bonus of a civilization (0..maxBonus): full at or below `fullBelowShare` of the leader's score, linear to 0
 * at the leader's score; rounded to whole percent so that the modifiers change in steps. 0 when disabled or alone.
 */
export function catchUpOf(state: GameState, civId: CivId, scores?: Map<CivId, number>): number {
  const mp = state.multiplayer;
  if (!mp || !mp.rules.catchUp.enabled) return 0;
  const slots = foundedSlots(state);
  if (slots.length < 2) return 0;
  const total = (id: CivId): number => scores?.get(id) ?? scoreOf(state, id).total;
  let best = 0;
  for (const s of slots) best = Math.max(best, total(s.civId!));
  if (!(best > 0)) return 0;
  const share = total(civId) / best;
  const { maxBonus, fullBelowShare } = mp.rules.catchUp;
  const t = share >= 1 ? 0 : share <= fullBelowShare ? 1 : (1 - share) / Math.max(1e-9, 1 - fullBelowShare);
  return Math.round(Math.max(0, Math.min(1, t)) * maxBonus * 100) / 100;
}
